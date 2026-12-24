import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { AGENTS, CHAT_MODES, IMAGE_COUNT, IMAGE_LIMIT, IMAGE_TYPES, type AgentId, type ChatAnswer, type ChatImage, type ChatOptions, type Elsewhere } from '@shared/chat'
import { baseTheme, isPanelTheme, STORY_DOCS, THEMES, type BuildlogApi, type ProjectSummary, type SessionSummary, type Settings, type StoryDocKind, type StoryExport, type StoryOptions, type SyncStatus, type Theme } from '@shared/types'
import { mergeLimits, type ProviderLimits } from '@shared/usage'
import { claudeConnection } from './ai/claude-cli'
import { AiJobs } from './ai/jobs'
import { AntigravityAgent } from './chat/antigravity'
import { CHAT_FLAGS, ClaudeAgent } from './chat/claude'
import { CodexAgent } from './chat/codex'
import { ChatManager, type ChatPlace } from './chat/manager'
import { withChats } from './chat/pending'
import { connectProvider, providerModels, providerStatus, validEffort, validModel } from './chat/providers'
import { sessionCwd } from './chat/where'
import { cleanName, PROJECTS, Store } from './db'
import { exportName, toJson, toMarkdown } from './export'
import { LimitReader } from './limits'
import { cleanEnv } from './process'
import { forgetNews, projectNews, syncProjectNews } from './project-news'
import { projectTimeline } from './project-timeline'
import { answerWith, chooseFile, chooseFolder, dataDir, onQuit, onRefreshLimits, openWindow, reveal, send, setLook, showLimits, startSync, type Look } from './shell'
import { storyFileName, storyJson, storyMarkdown } from './story/export'
import { StoryJobs } from './story/pipeline'
import { findOpenSessions, findRoots } from './sync/discover'
import type { WorkerRequest } from './sync/worker'
import { t3Summary } from './t3-usage'

let store: Store
let post: (message: WorkerRequest) => void = () => {}
let ai: AiJobs
let stories: StoryJobs
const antigravity = new AntigravityAgent()
let chats: ChatManager
let limits: LimitReader
/** Folders you picked for a new session. Claude is only started in these and in known projects. */
const chosen = new Set<string>()
let status: SyncStatus = { phase: 'starting', mode: 'polling', pollSeconds: 3, roots: [], lastScanAt: null, progress: null, errors: [] }
const waiting = new Map<number, () => void>()
const syncing = new Set<string>()
let requestId = 0

const scan = (force: string[] = []) => new Promise<void>((done) => {
  const request = ++requestId
  waiting.set(request, done)
  post({ type: 'scan', force, id: request })
})

function startWorker(): void {
  const settings = store.settings()
  post = startSync((message) => {
    if (message.type === 'status') send('syncStatus', (status = message.status))
    else if (message.type === 'changed') send('changed', message.sessionIds)
    else if (message.type === 'scanned') {
      waiting.get(message.id)?.()
      waiting.delete(message.id)
    } else if (message.type === 'failed') {
      post = () => {}
      status = { ...status, phase: 'idle', progress: null, errors: [`Syncing stopped: ${message.message}`] }
      send('syncStatus', status)
      for (const done of waiting.values()) done()
      waiting.clear()
      setTimeout(startWorker, 5_000)
    }
  })
  post({ type: 'start', database: store.path, options: { extraRoots: settings.extraRoots, autoSync: settings.autoSync, shellConfigDir } })
}

const roots = () => (status.roots.length ? status.roots : findRoots())
let open: { at: number; sessions: ReturnType<typeof findOpenSessions> } = { at: 0, sessions: new Map() }
/** The sessions Claude Code is working on right now. Not looked up again for a moment. */
function liveSessions(): Set<string> {
  if (Date.now() - open.at > 1_500) open = { at: Date.now(), sessions: findOpenSessions(roots()) }
  return new Set([...open.sessions].flatMap(([id, { busy }]) => (busy ? [id] : [])))
}

/** Every project, with sessions just started in the chat that Claude Code has not saved yet. */
const allProjects = (busy: ReadonlySet<string> = new Set()) => withChats(store.projects(liveSessions(), busy), chats.starting())

const gone = (what: string) => new Error(`That ${what} is not in Buildlog any more.`)

function session(id: string): SessionSummary {
  // A session started in the chat may not be saved yet, so then the whole list is needed.
  const found = store.session(id, liveSessions()) ?? (chats.has(id) ? allProjects().flatMap((p) => p.sessions).find((s) => s.id === id) : null)
  if (!found) throw gone('session')
  return found
}

const enabled = () => store.settings().enabledProviders
const visible = (p: ProjectSummary, agents = enabled()): ProjectSummary => (agents ? { ...p, sessions: p.sessions.filter((s) => agents.includes(s.agent)) } : p)

function project(id: string): ProjectSummary {
  const unread = chats.starting().filter((c) => c.projectId === id && !store.session(c.sessionId))
  const found = withChats(store.projects(liveSessions(), undefined, id), unread).find((p) => p.id === id)
  if (!found) throw gone('project')
  return visible(found)
}
/** For stories, which also look at what other projects did here. */
function withAll(id: string | undefined): [ProjectSummary, ProjectSummary[]] {
  const agents = enabled() ?? []
  const all = allProjects().map((p) => visible(p, agents))
  const found = all.find((p) => p.id === id)
  if (!found) throw gone('project')
  return [found, all]
}
const projectOf = (storyId: string) => withAll(store.storyRow(storyId)?.project)

function docKind(kind: StoryDocKind): StoryDocKind {
  if (!STORY_DOCS.includes(kind)) throw new Error('Unknown document')
  return kind
}
const storyOptions = (options: StoryOptions): StoryOptions => ({ ...options, context: options.context.slice(0, 20_000) })

function named(name: string): string {
  const clean = cleanName(name)
  if (!clean) throw new Error('Type a name first.')
  return clean
}

const isFolder = (path: string) => existsSync(path) && statSync(path).isDirectory()
/** Agents are only started in folders you picked and in known projects. */
const isKnown = (folder: string) => chosen.has(folder) || allProjects().some((p) => p.path === folder)

/** Each agent starts with what you last picked for it. */
function rememberOptions(agent: AgentId, options: ChatOptions): void {
  store.saveSettings(agent === 'claude' ? { chat: options } : { providerOptions: { ...store.settings().providerOptions, [agent]: options } })
}

/** Asks where to save, then writes. Tests point BUILDLOG_EXPORT_DIR at a folder instead. */
async function saveAs(title: string, name: string, content: () => string): Promise<string | null> {
  const path = process.env.BUILDLOG_EXPORT_DIR ? join(process.env.BUILDLOG_EXPORT_DIR, name) : await chooseFile({ title, name, type: name.endsWith('.json') ? 'json' : 'md' })
  if (!path) return null
  writeFileSync(path, content(), 'utf8')
  return path
}

type Answered = Exclude<keyof BuildlogApi, `on${string}` | 'platform' | 'prefs' | 'savePlanNow'>
type Handlers = { [K in Answered]: (...args: Parameters<BuildlogApi[K]>) => ReturnType<BuildlogApi[K]> | Awaited<ReturnType<BuildlogApi[K]>> }

const PLAN_LIMIT = 8_000_000

/** Answers `window.buildlog`, call for call. An argument the page leaves out arrives as null. */
const handlers: Handlers = {
  listProjects: () => allProjects(syncing),
  arrange: (id, ids) => store.arrange(id === null ? PROJECTS : project(id).id, ids),
  renameSession(id, name) {
    store.rename('session', session(id).id, named(name))
    send('changed', [])
  },
  renameProject(id, name) {
    store.rename('project', project(id).id, named(name))
    send('changed', [])
  },
  deleteSession(id) {
    const target = session(id).id
    chats.forget(target)
    store.deleteSession(target)
    send('changed', [])
  },
  deleteProject(id) {
    const target = project(id).id
    // Some may not have been read from their transcripts yet. They must not come back with the next sync.
    const own = chats.starting().filter((chat) => chat.projectId === target).map((chat) => chat.sessionId)
    for (const id of own) chats.forget(id)
    store.deleteProject(target, own)
    forgetNews(target)
    send('changed', [])
    send('planChanged', { projectId: target, removed: true })
  },
  restoreDeleted() {
    store.restoreDeleted()
    return scan()
  },
  listEntries: (id) => store.entries(id, session(id).syncState === 'live'),
  getEntry: (id, entry) => store.entry(id, entry),
  getT3Usage: () => t3Summary(join(homedir(), '.t3', 'userdata')),
  getUsage: () => store.usage(),
  getSessionTokens: (id) => store.sessionTokens(id),
  getProviderLimits() {
    limits.refresh(false, enabled() ?? [])
    return store.providerLimits()
  },
  search: (query) => store.search(query),
  searchSession: (id, query) => store.searchSession(id, query),
  getSyncStatus: () => status,
  async syncNow(id) {
    const ids = id ? [id] : []
    for (const one of ids) syncing.add(one)
    send('changed', ids)
    await scan(ids)
    for (const one of ids) syncing.delete(one)
    open.at = 0
    send('changed', ids)
  },
  getSettings: () => store.settings(),
  savePrefs(prefs) {
    store.savePrefs(Object.fromEntries(Object.entries(prefs).filter(([key, value]) => key.length < 100 && value.length < 1_000).slice(0, 100)))
    setLook(look(store.settings().theme))
  },
  updateSettings(patch) {
    const clean: Partial<Settings> = {}
    const take = <K extends keyof Settings>(key: K, fits: (value: NonNullable<Settings[K]>) => boolean) => {
      if (patch[key] != null && fits(patch[key])) clean[key] = patch[key]
    }
    if (patch.enabledProviders) clean.enabledProviders = AGENTS.filter((id) => patch.enabledProviders!.includes(id))
    take('theme', (theme) => THEMES.includes(theme))
    take('startPage', (page) => page === 'plans' || page === 'sessions')
    take('summary', () => true)
    take('autoSync', () => true)
    take('extraRoots', () => true)
    const next = store.saveSettings(clean)
    if (clean.enabledProviders) {
      updateMenuLimits()
      limits.refresh(true, clean.enabledProviders)
    }
    if (clean.theme) setLook(look(clean.theme))
    if (clean.autoSync !== undefined || clean.extraRoots) post({ type: 'configure', options: { autoSync: next.autoSync, extraRoots: next.extraRoots } })
    return next
  },
  async addRoot() {
    const folder = await chooseFolder({ title: 'Choose a Claude Code data folder', message: 'Choose the folder that contains “projects”.', hidden: true })
    return folder ? handlers.updateSettings({ extraRoots: [...new Set([...store.settings().extraRoots, folder])] }) : null
  },
  getDataInfo: () => ({ ...store.info(), databaseBytes: statSync(store.path).size }),
  revealData: () => reveal(store.path),
  revealTranscript: (id) => reveal(session(id).sourcePath),
  getClaudeStatus: async (refresh) => (await claudeConnection(refresh === true)).status,
  getDoc: (id) => store.doc(id),
  estimateAi: (id) => ai.estimate(session(id)),
  generateDoc: (id, jobId) => void ai.document(session(id), jobId),
  listQuestions: (id) => store.questions(id),
  ask(id, question, jobId) {
    if (!question.trim()) throw new Error('Type a question first.')
    void ai.ask(session(id), question.trim().slice(0, 8_000), jobId)
  },
  cancelAi: (jobId) => ai.cancel(jobId),
  exportSession(id, format) {
    const s = session(id)
    const json = format === 'json'
    return saveAs('Export session', exportName(s, json ? 'json' : 'md'), () => (json ? toJson(store, s) : toMarkdown(store, s)))
  },

  listChats: () => chats.list(),
  providerStatus,
  async connectProvider(agent) {
    const status = await connectProvider(agent)
    if (status.state === 'ready') limits.refresh(true, enabled() ?? [])
    return status
  },
  async providerModels(agent) {
    const models = await providerModels(agent)
    store.saveSettings({ providerModelsCache: { ...store.settings().providerModelsCache, [agent]: models } })
    return models
  },
  async startChat(path, prompt, images, options, agent) {
    agent ??= 'claude'
    if (!AGENTS.includes(agent)) throw new Error('Unknown provider')
    const folder = resolve(path)
    if (!isKnown(folder) && store.plan(folder) === null) throw new Error('Choose the folder first.')
    if (!isFolder(folder)) throw new Error(`The folder ${folder} is not there any more.`)
    const text = chatText(prompt)
    const attachments = chatImages(images, agent)
    const clean = chatOptions(options)
    if (agent !== 'claude') rememberOptions(agent, clean)
    const native = agent === 'antigravity' ? await antigravity.prepare(folder) : undefined
    const id = chats.create({ cwd: folder, projectId: folder }, text, attachments, clean, agent, native)
    send('changed', [id])
    return id
  },
  async sendChat(id, prompt, images, options) {
    const s = session(id)
    const place = chats.has(s.id) ? undefined : placeFor(s)
    if (elsewhere(s.id) === 'busy') throw new Error('Another app is working in this session. Wait until it is done there.')
    await chats.send(s.id, chatText(prompt), chatImages(images, s.agent), chatOptions(options), place, s.agent)
  },
  answerChat: (id, block, answer) => chats.answer(id, block, chatAnswer(answer)),
  stopChat: (id) => chats.stop(id),
  setChatOptions(id, options) {
    const clean = chatOptions(options)
    rememberOptions(id === null ? 'claude' : session(id).agent, clean)
    if (id !== null) chats.setOptions(id, clean)
  },
  chatElsewhere: (id) => elsewhere(id),
  async chooseFolder() {
    const folder = await chooseFolder({ title: 'Choose a project folder', message: 'Claude will work in this folder and can change the files in it.', create: true })
    if (folder) chosen.add(resolve(folder))
    return folder && resolve(folder)
  },

  projectTimeline: (id) => projectTimeline(store, project(id)),
  searchProject: (id, query) => store.searchProject(id, query),
  getWhatsNew: (id, limit) => projectNews(store, project(id), limit ?? undefined),
  syncWhatsNew: (id, limit) => syncProjectNews(store, project(id), limit ?? undefined),
  getPlan: (id) => store.plan(id),
  getPlans: () => store.plans(),
  savePlan(id, doc, expected) {
    if (!id || doc?.type !== 'doc' || !Array.isArray(doc.content)) throw new Error('That is not a plan.')
    if (JSON.stringify(doc).length > PLAN_LIMIT) throw new Error('This plan is too long to save. Remove some of it.')
    send('planChanged', { projectId: id, doc, updatedAt: store.savePlan(id, doc, expected) })
  },
  createDraftPlan(name) {
    const { projectId, doc, updatedAt, ...rest } = store.createDraftPlan(`draft:${randomUUID()}`, name)
    send('planChanged', { projectId, doc, updatedAt })
    return { projectId, doc, updatedAt, ...rest }
  },
  renamePlanProject(id, name) {
    store.rename('project', id, named(name))
    const doc = store.plan(id)
    if (doc) send('planChanged', { projectId: id, doc, updatedAt: Date.now() })
    send('changed', [])
  },
  deleteDraftPlan(id) {
    if (!id.startsWith('draft:')) throw new Error('Only unmapped draft plans can be deleted here.')
    store.deleteDraftPlan(id)
    send('planChanged', { projectId: id, removed: true })
  },
  mapPlanProject(draftId, path) {
    const folder = resolve(path)
    if (!isFolder(folder)) throw new Error('Choose an existing project folder.')
    if (!isKnown(folder)) throw new Error('Choose the folder using the folder picker first.')
    chosen.add(folder)
    const mapped = store.mapPlanProject(draftId, folder)
    send('planChanged', { projectId: draftId, removed: true })
    send('planChanged', { projectId: mapped.projectId, doc: mapped.doc, updatedAt: mapped.updatedAt })
    send('changed', [])
    return mapped
  },

  storySetup: (id) => stories.setup(...withAll(id)),
  estimateStory: (_id, options) => stories.estimate(allProjects().flatMap((p) => p.sessions).filter((s) => options.sessionIds.includes(s.id)), storyOptions(options)),
  generateStory: (id, options, jobId) => void stories.generate(...withAll(id), storyOptions(options), jobId),
  getStory: (id, storyId) => stories.story(...withAll(id), storyId ?? undefined),
  getStorySources: (id, refs) => stories.sources(id, refs),
  saveStorySection: (id, kind, index, before, after) => stories.saveSection(id, docKind(kind), index, before, after),
  undoStoryDoc: (id, kind) => void store.undoStoryDoc(id, docKind(kind)),
  rewriteStorySection: (id, kind, index, instruction, jobId) => void stories.rewriteSection(...projectOf(id), id, docKind(kind), index, instruction.slice(0, 8_000), jobId),
  writeInterviewNotes: (id, jobId) => void stories.writeInterview(...projectOf(id), id, jobId),
  dismissStoryCheck: (id, checkId) => stories.dismissCheck(id, checkId),
  deleteStory: (id) => store.deleteStory(id),
  exportStory(id, options: StoryExport) {
    const [owner, all] = projectOf(id)
    const story = stories.story(owner, all, id)
    if (!story) throw gone('story')
    if (options.doc !== 'all') docKind(options.doc)
    return saveAs('Export story', storyFileName(owner.name, options), () => (options.format === 'json' ? storyJson(store, story, owner.name) : storyMarkdown(store, story, options)))
  },
}

/* ------------------------------------------------------------------ chat */

const chatOptions = ({ mode, model, effort }: ChatOptions): ChatOptions => ({
  mode: CHAT_MODES.includes(mode) ? mode : 'auto', model: validModel(model) ? model : 'opus', ...(validEffort(effort) && { effort }),
})
function chatText(text: string): string {
  const clean = text.trim()
  if (!clean) throw new Error('Type a message first.')
  if (clean.length > 400_000) throw new Error('This message is too long to send.')
  return clean
}
function chatImages(images: ChatImage[], agent: AgentId): ChatImage[] {
  if (agent !== 'claude' && images.length) throw new Error('Images can only be sent to Claude.')
  if (images.length > IMAGE_COUNT) throw new Error(`Attach up to ${IMAGE_COUNT} images at a time.`)
  return images.map(({ name, mediaType, data }) => {
    if (!IMAGE_TYPES.includes(mediaType) || !/^[A-Za-z0-9+/]+=*$/.test(data)) throw new Error('One of the images could not be read.')
    if (data.length * 0.75 > IMAGE_LIMIT) throw new Error(`${name} is larger than 5 MB.`)
    return { name: name.slice(0, 200), mediaType, data }
  })
}
/** Anything that is not clearly a yes is a no. */
function chatAnswer(answer: ChatAnswer): ChatAnswer {
  if (answer.kind === 'allow') return { kind: 'allow', remember: answer.remember === true }
  if (answer.kind === 'answers') return { kind: 'answers', answers: Object.fromEntries(Object.entries(answer.answers).map(([q, a]) => [q, a.slice(0, 8_000)])) }
  if (answer.kind === 'plan') return { kind: 'plan', approve: answer.approve === true, mode: CHAT_MODES.find((mode) => mode === answer.mode), feedback: answer.feedback?.slice(0, 8_000) }
  return { kind: 'deny' }
}

/** Which other app, if any, has the session open. Buildlog's own Claude processes do not count. */
function elsewhere(id: string): Elsewhere {
  const found = findOpenSessions(roots()).get(id)
  return !found || chats.pids().has(found.pid) ? null : found.busy ? 'busy' : 'idle'
}

/** Where Claude has to start to continue a saved session. */
function placeFor(s: SessionSummary): ChatPlace {
  if (s.id.startsWith('codex:') || (s.agent === 'antigravity' && s.sourcePath.includes('/antigravity-cli/'))) {
    if (!s.projectId.startsWith('/') || !existsSync(s.projectId)) throw new Error('The project folder is unavailable.')
    return { cwd: s.projectId, projectId: s.projectId }
  }
  if (s.agent !== 'claude') throw new Error('Continue this conversation in its original app.')
  if (!s.sourcePath || s.syncState === 'archived' || !existsSync(s.sourcePath)) throw new Error('Claude Code no longer has this session, so it cannot be continued.')
  const cwd = sessionCwd(s.sourcePath)
  if (!cwd) throw new Error('Buildlog could not tell which folder this session ran in.')
  if (!existsSync(cwd)) throw new Error(`The folder this session ran in, ${cwd}, is not there any more.`)
  // A session kept in another Claude Code data folder is continued from that folder.
  const root = dirname(dirname(dirname(s.sourcePath)))
  const own = resolve(process.env.CLAUDE_CONFIG_DIR?.split(',')[0]?.trim() || shellConfigDir || join(homedir(), '.claude'))
  return { cwd, projectId: s.projectId, ...(resolve(root) !== own && { env: { CLAUDE_CONFIG_DIR: root } }) }
}

async function claudeForChat(): Promise<{ path: string; env: NodeJS.ProcessEnv }> {
  const { status, flags } = await claudeConnection()
  if (status.state !== 'ready' || !status.path) throw new Error(status.message)
  if (!CHAT_FLAGS.every((flag) => flags.has(flag))) throw new Error(`Claude Code ${status.version} is too old for the chat. Update it with "claude update", then try again.`)
  return { path: status.path, env: cleanEnv(status.path) }
}
let shellConfigDir: string | null = null

/** Seen for a moment while the page loads, so each matches its theme's background. */
const WINDOW_COLORS: Partial<Record<Theme, string>> = { 'extra-dark': '#000000', daylight: '#a4ecba', tiles: '#26272a' }
/** Panels sit 10 px in from the window's edge, and the close button moves in with them. */
const look = (theme: Theme): Look => ({
  theme, base: baseTheme(theme), light: WINDOW_COLORS[theme] ?? '#ffffff', dark: WINDOW_COLORS[theme] ?? '#161719',
  lights: isPanelTheme(theme) ? { x: 26, y: 28 } : { x: 16, y: 18 }, prefs: store.prefs(),
})

function updateMenuLimits() {
  const known = store.providerLimits()
  showLimits(Object.fromEntries((enabled() ?? []).map((id) => [id, known[id]])))
}

function learnLimits(next: ProviderLimits): void {
  store.saveProviderLimits(next)
  send('providerLimits', next)
  updateMenuLimits()
}

/** The menu bar shows the limits while the window is closed too, so they are asked for every few minutes. */
const LIMITS_EVERY = 5 * 60_000
function keepLimitsFresh(alive: () => boolean): void {
  updateMenuLimits()
  onRefreshLimits(() => limits.refresh(true, enabled() ?? []))
  const tick = () => {
    if (!alive()) return
    limits.refresh(false, enabled() ?? [])
    setTimeout(tick, LIMITS_EVERY)
  }
  tick()
}

async function start(): Promise<void> {
  const data = dataDir()
  mkdirSync(data, { recursive: true })
  store = new Store(join(data, 'buildlog.db'))
  // An empty folder, so no project's settings are in view.
  const idle = join(data, 'claude-workdir')
  ai = new AiJobs(store, idle, (event) => send('aiEvent', event))
  mkdirSync(idle, { recursive: true })
  let running = true
  limits = new LimitReader(idle, (next) => running && learnLimits(next))
  stories = new StoryJobs(store, ai, () => roots().filter((r) => r.exists).map((r) => r.path))
  chats = new ChatManager({ antigravity, chatgpt: new CodexAgent(store), claude: new ClaudeAgent(claudeForChat) }, (event) => {
    send('chatEvent', event)
    if (event.type === 'chat' || event.type === 'status') send('changed', [event.type === 'chat' ? event.chat.sessionId : event.sessionId])
  }, {
    models: (models) => void (models.length && store.saveSettings({ chatModels: models })),
    limits: (limits) => learnLimits({ claude: mergeLimits(store.limits(), limits) }),
    window: (model, size) => store.saveWindow(model, size),
    stored: (id, since) => store.hasReply(id, since),
  })
  answerWith(handlers)
  // Quitting ends Claude's work mid-way, so the window asks first when there is any.
  onQuit(() => chats.busy(), () => {
    chats.closeAll()
    ai.cancelAll()
    post({ type: 'stop' })
    running = false
    store.close()
  })
  openWindow(look(store.settings().theme))
  keepLimitsFresh(() => running)
  startWorker()
  // Ask Claude Code itself where it keeps its data, in case CLAUDE_CONFIG_DIR is only set in the shell.
  const { configDir } = await claudeConnection()
  shellConfigDir = configDir
  if (configDir) post({ type: 'configure', options: { shellConfigDir: configDir } })
}

void start()
