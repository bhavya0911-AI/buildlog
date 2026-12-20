import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell } from 'electron'
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import { baseTheme, isPanelTheme, STORY_DOCS, THEMES, type AiEvent, type ProjectSummary, type SessionSummary, type Settings, type StoryDocKind, type StoryExport, type StoryOptions, type SyncStatus, type Theme } from '@shared/types'
import type { PlanDoc } from '@shared/plan'
import { AiJobs } from './ai/jobs'
import { claudeConnection, cleanEnv } from './ai/claude-cli'
import { CHAT_FLAGS, ClaudeAgent } from './chat/claude'
import { ChatManager, type ChatPlace } from './chat/manager'
import { withChats } from './chat/pending'
import { sessionCwd } from './chat/where'
import { CHAT_MODES, IMAGE_COUNT, IMAGE_LIMIT, IMAGE_TYPES, type ChatAnswer, type ChatImage, type ChatOptions } from '@shared/chat'
import { t3Summary } from './t3-usage'
import { projectTimeline } from './project-timeline'
import { whatsNew } from './whats-new'
import { PROJECTS, Store } from './db'
import { exportName, toJson, toMarkdown } from './export'
import { storyFileName, storyJson, storyMarkdown } from './story/export'
import { StoryJobs } from './story/pipeline'
import { findLiveSessions, findOpenSessions, findRoots } from './sync/discover'
import type { WorkerRequest } from './sync/worker'

// Tests and screenshots can point the app at a throwaway data folder.
if (process.env.BUILDLOG_DATA_DIR) app.setPath('userData', process.env.BUILDLOG_DATA_DIR)

let win: BrowserWindow | null = null
let store: Store
let worker: Worker
let ai: AiJobs
let stories: StoryJobs
let chats: ChatManager
let quitting = false
/** Folders you picked for a new session. Claude is only started in these and in known projects. */
const chosen = new Set<string>()
let status: SyncStatus = { phase: 'starting', mode: 'polling', pollSeconds: 3, roots: [], lastScanAt: null, progress: null, errors: [] }
const waiting = new Map<number, () => void>()
const syncing = new Set<string>()
let requestId = 0

const send = (channel: string, payload: unknown) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}
const post = (message: WorkerRequest) => worker.postMessage(message)
const scan = (force: string[] = []) => new Promise<void>((done) => {
  const request = ++requestId
  waiting.set(request, done)
  post({ type: 'scan', force, id: request })
})

function startWorker(): void {
  const settings = store.settings()
  worker = new Worker(join(import.meta.dirname, 'sync-worker.js'), {
    workerData: { database: store.path, options: { extraRoots: settings.extraRoots, autoSync: settings.autoSync } },
  })
  worker.on('message', (message) => {
    if (message.type === 'status') send('sync-status', (status = message.status))
    else if (message.type === 'changed') send('changed', message.sessionIds)
    else if (message.type === 'scanned') {
      waiting.get(message.id)?.()
      waiting.delete(message.id)
    }
  })
  worker.on('error', (error: Error) => {
    status = { ...status, phase: 'idle', progress: null, errors: [`Syncing stopped: ${error.message}`] }
    send('sync-status', status)
    for (const done of waiting.values()) done()
    waiting.clear()
    setTimeout(startWorker, 5_000)
  })
}

let live: { at: number; ids: Set<string> } = { at: 0, ids: new Set() }
function liveSessions(): Set<string> {
  if (Date.now() - live.at > 1_500) live = { at: Date.now(), ids: findLiveSessions(status.roots.length ? status.roots : findRoots()) }
  return live.ids
}

const roots = () => (status.roots.length ? status.roots : findRoots())
/** Every project, with sessions just started in the chat that Claude Code has not saved yet. */
const allProjects = (busy: ReadonlySet<string> = new Set()) => withChats(store.projects(liveSessions(), busy), chats.starting())

function session(id: unknown): SessionSummary {
  const found = typeof id === 'string' ? allProjects().flatMap((p) => p.sessions).find((s) => s.id === id) : null
  if (!found) throw new Error('That session is not in Buildlog any more.')
  return found
}

function project(id: unknown): [ProjectSummary, ProjectSummary[]] {
  const all = allProjects()
  const found = all.find((p) => p.id === id)
  if (!found) throw new Error('That project is not in Buildlog any more.')
  return [found, all]
}
const projectOf = (storyId: unknown) => project(store.storyRow(String(storyId))?.project)

const docKind = (kind: unknown): StoryDocKind => {
  if (!STORY_DOCS.includes(kind as StoryDocKind)) throw new Error('Unknown document')
  return kind as StoryDocKind
}
const storyOptions = (options: StoryOptions): StoryOptions => ({
  sessionIds: Array.isArray(options?.sessionIds) ? options.sessionIds.filter((s) => typeof s === 'string') : [],
  context: String(options?.context ?? '').slice(0, 20_000), includeInterview: options?.includeInterview === true, readAgain: options?.readAgain === true,
})

const PLAN_LIMIT = 8_000_000
function savePlan(id: unknown, doc: PlanDoc): void {
  if (typeof id !== 'string' || !id || doc?.type !== 'doc' || !Array.isArray(doc.content)) throw new Error('That is not a plan.')
  if (JSON.stringify(doc).length > PLAN_LIMIT) throw new Error('This plan is too long to save. Remove some of it.')
  store.savePlan(id, doc)
}

/** Asks where to save, then writes. Tests point BUILDLOG_EXPORT_DIR at a folder instead. */
async function saveAs(title: string, name: string, content: () => string): Promise<string | null> {
  const json = name.endsWith('.json')
  const { filePath, canceled } = process.env.BUILDLOG_EXPORT_DIR
    ? { filePath: join(process.env.BUILDLOG_EXPORT_DIR, name), canceled: false }
    : await dialog.showSaveDialog(win!, { title, defaultPath: join(app.getPath('documents'), name), filters: [json ? { name: 'JSON', extensions: ['json'] } : { name: 'Markdown', extensions: ['md'] }] })
  if (canceled || !filePath) return null
  writeFileSync(filePath, content(), 'utf8')
  return filePath
}

function registerIpc(): void {
  const handle = (channel: string, run: (...args: any[]) => unknown) =>
    ipcMain.handle(channel, (event, ...args) => {
      if (event.senderFrame !== win?.webContents.mainFrame) throw new Error('Not allowed')
      return run(...args)
    })

  handle('projects', () => allProjects(syncing))
  handle('arrange', (id, ids) => {
    if (!Array.isArray(ids) || !ids.every((one) => typeof one === 'string')) throw new Error('That is not an order.')
    store.arrange(id === null ? PROJECTS : project(id)[0].id, ids)
  })
  handle('rename-session', (id, name) => {
    const clean = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, 120) : ''
    if (!clean) throw new Error('Type a name first.')
    store.rename('session', session(id).id, clean)
    send('changed', [])
  })
  handle('rename-project', (id, name) => {
    const clean = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, 120) : ''
    if (!clean) throw new Error('Type a name first.')
    store.rename('project', project(id)[0].id, clean)
    send('changed', [])
  })
  handle('delete-session', (id) => {
    store.deleteSession(session(id).id)
    send('changed', [])
  })
  handle('delete-project', (id) => {
    store.deleteProject(project(id)[0].id)
    send('changed', [])
  })
  handle('restore-deleted', async () => {
    store.restoreDeleted()
    await scan()
  })
  handle('entries', (id) => {
    const s = session(id)
    // Not saved yet. A copy already holds everything its original did.
    if (!s.sourcePath) return s.forkedFrom ? store.entries(s.forkedFrom).map((e) => ({ ...e, sessionId: s.id })) : []
    return store.entries(s.id, s.syncState === 'live')
  })
  handle('entry', (id, entry) => {
    const from = chats.forkOf(String(id))
    return store.entry(String(id), String(entry)) ?? (from ? store.entry(from, String(entry)) : null)
  })
  handle('t3-usage', () => t3Summary(join(homedir(), '.t3', 'userdata')))
  handle('usage', () => store.usage())
  handle('plan-limits', () => store.limits())
  handle('search', (query) => store.search(String(query)))
  handle('search-session', (id, query) => store.searchSession(String(id), String(query)))
  handle('sync-status', () => status)
  handle('sync-now', async (id?: string) => {
    const ids = typeof id === 'string' ? [id] : []
    for (const one of ids) syncing.add(one)
    send('changed', ids)
    await scan(ids)
    for (const one of ids) syncing.delete(one)
    live.at = 0
    send('changed', ids)
  })
  handle('settings', () => store.settings())
  handle('update-settings', (patch: Partial<Settings>) => {
    const clean: Partial<Settings> = {}
    if (patch.theme && THEMES.includes(patch.theme)) clean.theme = patch.theme
    if (typeof patch.summary === 'boolean') clean.summary = patch.summary
    if (typeof patch.autoSync === 'boolean') clean.autoSync = patch.autoSync
    if (Array.isArray(patch.extraRoots)) clean.extraRoots = patch.extraRoots.filter((r) => typeof r === 'string')
    const next = store.saveSettings(clean)
    if (clean.theme) applyTheme(clean.theme)
    if (clean.autoSync !== undefined || clean.extraRoots) post({ type: 'configure', options: { autoSync: next.autoSync, extraRoots: next.extraRoots } })
    return next
  })
  handle('add-root', async () => {
    const result = await dialog.showOpenDialog(win!, { title: 'Choose a Claude Code data folder', message: 'Choose the folder that contains “projects”.', properties: ['openDirectory', 'showHiddenFiles'] })
    if (result.canceled || !result.filePaths[0]) return null
    const next = store.saveSettings({ extraRoots: [...new Set([...store.settings().extraRoots, result.filePaths[0]])] })
    post({ type: 'configure', options: { extraRoots: next.extraRoots } })
    return next
  })
  handle('data-info', () => ({ ...store.info(), databaseBytes: statSync(store.path).size }))
  handle('reveal-data', () => shell.showItemInFolder(store.path))
  handle('reveal-transcript', (id) => shell.showItemInFolder(session(id).sourcePath))
  handle('claude-status', async (refresh?: boolean) => (await claudeConnection(refresh === true)).status)
  handle('doc', (id) => store.doc(String(id)))
  handle('estimate', (id) => ai.estimate(session(id)))
  handle('generate-doc', (id, jobId) => void ai.document(session(id), String(jobId)))
  handle('questions', (id) => store.questions(String(id)))
  handle('ask', (id, question, jobId) => {
    const text = String(question).trim()
    if (!text) throw new Error('Type a question first.')
    void ai.ask(session(id), text.slice(0, 8_000), String(jobId))
  })
  handle('clear-questions', (id) => store.clearQuestions(String(id)))
  handle('cancel-ai', (jobId) => ai.cancel(String(jobId)))
  handle('export', (id, format) => {
    const s = session(id)
    const json = format === 'json'
    return saveAs('Export session', exportName(s, json ? 'json' : 'md'), () => (json ? toJson(store, s) : toMarkdown(store, s)))
  })

  handle('chats', () => chats.list())
  handle('start-chat', (path, prompt, images, options) => {
    const folder = typeof path === 'string' ? resolve(path) : ''
    const known = allProjects().some((p) => p.path === folder) || chosen.has(folder)
    if (!known) throw new Error('Choose the folder first.')
    if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new Error(`The folder ${folder} is not there any more.`)
    const id = chats.create({ cwd: folder, projectId: folder }, chatText(prompt), chatImages(images), chatOptions(options))
    send('changed', [id])
    return id
  })
  handle('send-chat', async (id, prompt, images, options) => {
    const s = session(id)
    const place = chats.has(s.id) ? undefined : placeFor(s)
    if (elsewhere(s.id) === 'busy') throw new Error('Another app is working in this session. Wait until it is done there.')
    await chats.send(s.id, chatText(prompt), chatImages(images), chatOptions(options), place)
  })
  handle('answer-chat', (id, block, answer: ChatAnswer) => chats.answer(String(id), String(block), chatAnswer(answer)))
  handle('stop-chat', (id) => chats.stop(String(id)))
  handle('chat-options', (id, options) => {
    const clean = chatOptions(options)
    store.saveSettings({ chat: clean })
    if (typeof id === 'string') chats.setOptions(id, clean)
  })
  handle('chat-elsewhere', (id) => elsewhere(String(id)))
  handle('choose-folder', async () => {
    const result = await dialog.showOpenDialog(win!, { title: 'Choose a project folder', message: 'Claude will work in this folder and can change the files in it.', properties: ['openDirectory', 'createDirectory'] })
    if (result.canceled || !result.filePaths[0]) return null
    chosen.add(resolve(result.filePaths[0]))
    return resolve(result.filePaths[0])
  })

  handle('project-timeline', (id) => projectTimeline(store, project(id)[0]))
  handle('search-project', (id, query) => store.searchProject(String(id), String(query)))
  handle('whats-new', (id) => whatsNew(store, project(id)[0]))
  handle('plan', (id) => store.plan(String(id)))
  handle('save-plan', savePlan)
  // The last words typed before the window closes. The page waits for this one, so they are not lost.
  ipcMain.on('save-plan-now', (event, id, doc) => {
    event.returnValue = false
    if (event.sender !== win?.webContents) return
    try {
      savePlan(id, doc)
      event.returnValue = true
    } catch {
      // The page is closing. There is nobody left to tell.
    }
  })

  handle('story-setup', (id) => stories.setup(...project(id)))
  handle('story-estimate', (id, options) => {
    const clean = storyOptions(options)
    return stories.estimate(project(id)[1].flatMap((p) => p.sessions).filter((s) => clean.sessionIds.includes(s.id)), clean)
  })
  handle('story-generate', (id, options, jobId) => void stories.generate(...project(id), storyOptions(options), String(jobId)))
  handle('story', (id, storyId?: string) => stories.story(...project(id), typeof storyId === 'string' ? storyId : undefined))
  handle('story-sources', (id, refs) => stories.sources(String(id), Array.isArray(refs) ? refs.filter(Number.isInteger) : []))
  handle('story-save-section', (id, kind, index, before, after) => stories.saveSection(String(id), docKind(kind), Number(index), String(before), String(after)))
  handle('story-undo', (id, kind) => void store.undoStoryDoc(String(id), docKind(kind)))
  handle('story-rewrite-section', (id, kind, index, instruction, jobId) => void stories.rewriteSection(...projectOf(id), String(id), docKind(kind), Number(index), String(instruction).slice(0, 8_000), String(jobId)))
  handle('story-interview', (id, jobId) => void stories.writeInterview(...projectOf(id), String(id), String(jobId)))
  handle('story-dismiss-check', (id, checkId) => stories.dismissCheck(String(id), String(checkId)))
  handle('story-delete', (id) => store.deleteStory(String(id)))
  handle('story-export', (id, options: StoryExport) => {
    const [owner, all] = projectOf(id)
    const story = stories.story(owner, all, String(id))
    if (!story) throw new Error('That story is not in Buildlog any more.')
    const clean: StoryExport = { doc: options.doc === 'all' ? 'all' : docKind(options.doc), format: options.format === 'json' ? 'json' : 'markdown', sources: options.sources === true }
    return saveAs('Export story', storyFileName(owner.name, clean), () => (clean.format === 'json' ? storyJson(store, story, owner.name) : storyMarkdown(store, story, clean)))
  })
}

/* ------------------------------------------------------------------ chat */

const chatOptions = (options: any): ChatOptions => ({
  mode: CHAT_MODES.includes(options?.mode) ? options.mode : 'auto',
  model: typeof options?.model === 'string' && /^[A-Za-z0-9.\-[\]]{1,80}$/.test(options.model) ? options.model : 'opus',
})
function chatText(text: unknown): string {
  const clean = String(text ?? '').trim()
  if (!clean) throw new Error('Type a message first.')
  if (clean.length > 400_000) throw new Error('This message is too long to send.')
  return clean
}
function chatImages(images: unknown): ChatImage[] {
  if (!Array.isArray(images)) return []
  if (images.length > IMAGE_COUNT) throw new Error(`Attach up to ${IMAGE_COUNT} images at a time.`)
  return images.map((image) => {
    if (!IMAGE_TYPES.includes(image?.mediaType) || typeof image?.data !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(image.data)) throw new Error('One of the images could not be read.')
    if (image.data.length * 0.75 > IMAGE_LIMIT) throw new Error(`${image.name ?? 'An image'} is larger than 5 MB.`)
    return { name: String(image.name ?? 'Image').slice(0, 200), mediaType: image.mediaType, data: image.data }
  })
}
function chatAnswer(answer: any): ChatAnswer {
  if (answer?.kind === 'allow') return { kind: 'allow', remember: answer.remember === true }
  if (answer?.kind === 'answers' && answer.answers && typeof answer.answers === 'object') return { kind: 'answers', answers: Object.fromEntries(Object.entries(answer.answers).map(([q, a]) => [String(q), String(a).slice(0, 8_000)])) }
  if (answer?.kind === 'plan') return { kind: 'plan', approve: answer.approve === true, mode: CHAT_MODES.includes(answer.mode) ? answer.mode : undefined, feedback: typeof answer.feedback === 'string' ? answer.feedback.slice(0, 8_000) : undefined }
  return { kind: 'deny' }
}

/** Which other app, if any, has the session open. Buildlog's own Claude processes do not count. */
function elsewhere(id: string): 'busy' | 'idle' | null {
  const open = findOpenSessions(roots()).get(id)
  if (!open || chats.pids().has(open.pid)) return null
  return open.busy ? 'busy' : 'idle'
}

/** Where Claude has to start to continue a saved session. */
function placeFor(s: SessionSummary): ChatPlace {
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
const windowColor = (theme: Theme) => WINDOW_COLORS[theme] ?? (nativeTheme.shouldUseDarkColors ? '#161719' : '#ffffff')
/** Panels sit 10 px in from the window's edge, and the close button moves in with them. */
const trafficLights = (theme: Theme) => (isPanelTheme(theme) ? { x: 26, y: 28 } : { x: 16, y: 18 })

function applyTheme(theme: Theme): void {
  nativeTheme.themeSource = baseTheme(theme)
  win?.setBackgroundColor(windowColor(theme))
  if (process.platform === 'darwin') win?.setWindowButtonPosition(trafficLights(theme))
}

function createWindow(): void {
  const mac = process.platform === 'darwin'
  const { theme } = store.settings()
  win = new BrowserWindow({
    width: 1280, height: 840, minWidth: 420, minHeight: 480, show: false, title: 'Buildlog',
    backgroundColor: windowColor(theme),
    ...(mac && { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: trafficLights(theme) }),
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  })
  win.once('ready-to-show', () => win?.show())
  win.on('closed', () => (win = null))
  // Transcripts are untrusted text. Links open in the browser; the window itself never navigates.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.session.setPermissionRequestHandler((_contents, permission, decide) => decide(permission === 'clipboard-sanitized-write'))
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}?theme=${theme}`)
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'), { query: { theme } })
}

if (!process.env.BUILDLOG_DATA_DIR && !app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    win?.restore()
    win?.focus()
  })
  void app.whenReady().then(async () => {
    const data = app.getPath('userData')
    mkdirSync(data, { recursive: true })
    store = new Store(join(data, 'buildlog.db'))
    applyTheme(store.settings().theme)
    ai = new AiJobs(store, join(data, 'claude-workdir'), (event: AiEvent) => send('ai-event', event))
    stories = new StoryJobs(store, ai, () => (status.roots.length ? status.roots : findRoots()).filter((r) => r.exists).map((r) => r.path))
    chats = new ChatManager({ claude: new ClaudeAgent(claudeForChat) }, (event) => {
      send('chat-event', event)
      if (event.type === 'chat' || event.type === 'status') send('changed', [event.type === 'chat' ? event.chat.sessionId : event.sessionId])
    }, {
      models: (models) => void (models.length && store.saveSettings({ chatModels: models })),
      limits: (limits) => {
        store.saveLimits(limits)
        send('plan-limits', limits)
      },
      window: (model, size) => store.saveWindow(model, size),
    })
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
      { role: 'fileMenu' }, { role: 'editMenu' },
      { label: 'View', submenu: [...(app.isPackaged ? [] : [{ role: 'reload' as const }, { role: 'toggleDevTools' as const }, { type: 'separator' as const }]), { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
      { role: 'windowMenu' },
    ]))
    registerIpc()
    startWorker()
    createWindow()
    app.on('activate', () => {
      if (!win) createWindow()
    })
    // Ask Claude Code itself where it keeps its data, in case CLAUDE_CONFIG_DIR is only set in the shell.
    const { configDir } = await claudeConnection()
    shellConfigDir = configDir
    if (configDir) post({ type: 'configure', options: { shellConfigDir: configDir } })
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  app.on('before-quit', (event) => {
    const busy = chats?.busy() ?? 0
    if (busy && !quitting) {
      // Quitting ends Claude's work mid-way, so it is never done by accident.
      event.preventDefault()
      const choice = dialog.showMessageBoxSync({ type: 'warning', buttons: ['Quit and stop Claude', 'Cancel'], defaultId: 1, cancelId: 1, message: busy === 1 ? 'Claude is still working in a session' : `Claude is still working in ${busy} sessions`, detail: 'Quitting stops it. What it has done so far is kept, and you can continue later.' })
      if (choice !== 0) return
      quitting = true
      app.quit()
      return
    }
    chats?.closeAll()
    ai?.cancelAll()
    if (worker) post({ type: 'stop' })
  })
}
