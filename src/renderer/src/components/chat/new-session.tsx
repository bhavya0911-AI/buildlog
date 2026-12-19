import { useEffect, useState } from 'react'
import { ChevronDownIcon, CircleDashedIcon, FolderIcon, FolderOpenIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/toast'
import { TitleBar } from '@/components/title-bar'
import { Composer } from '@/components/chat/composer'
import { errorText } from '@/hooks/use-ai-job'
import { planPicks } from '@shared/plan'
import type { ChatImage, ChatModel, ChatOptions } from '@shared/chat'
import { NO_PROJECT, type ClaudeStatus, type ProjectSummary } from '@shared/types'

const api = window.buildlog
const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path

interface NewSessionProps {
  projects: ProjectSummary[]
  projectId: string | null
  claude: ClaudeStatus | null
  options: ChatOptions
  models: ChatModel[]
  onOptions: (options: ChatOptions) => void
  onCheckClaude: () => void
  onStarted: (sessionId: string) => void
}

export function NewSession({ projects, projectId, claude, options, models, onOptions, onCheckClaude, onStarted }: NewSessionProps) {
  const real = projects.filter((p) => p.id !== NO_PROJECT)
  const [draft, setDraft] = useState('')
  const [folder, setFolder] = useState(() => real.find((p) => p.id === projectId)?.path ?? real[0]?.path ?? null)
  const [plan, setPlan] = useState<string[]>([])
  const project = real.find((p) => p.path === folder)

  useEffect(() => {
    let stopped = false
    setPlan([])
    if (!project) return
    api.getPlan(project.id).then((doc) => !stopped && setPlan(doc ? planPicks(doc).filter((p) => p.kind === 'item' && p.depth === 0).map((p) => p.title).slice(0, 6) : []), () => {})
    return () => {
      stopped = true
    }
  }, [project?.id])

  const choose = async () => {
    const path = await api.chooseFolder()
    if (path) setFolder(path)
  }
  const start = async (text: string, images: ChatImage[]) => {
    if (!folder) return void choose()
    setDraft('')
    try {
      onStarted(await api.startChat(folder, text, images, options))
    } catch (e) {
      setDraft(text)
      toast.add({ title: 'Claude did not start', description: errorText(e), type: 'error' })
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <TitleBar title="New session" />
      <div className="scroll-area min-h-0 flex-1">
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-5 pt-[16vh] pb-10 md:px-8">
          <h2 className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-2 text-xl font-semibold">
            Build in
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" className="h-9 max-w-full text-lg" aria-label={folder ? `Project: ${folderName(folder)}` : 'Choose a project'} />}><FolderIcon className="text-subtle" /><span className="truncate">{folder ? (project?.name ?? folderName(folder)) : 'Choose a project'}</span><ChevronDownIcon className="size-3.5 text-subtle" /></DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-96 w-80">
                {real.length > 0 && (
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>Your projects</DropdownMenuLabel>
                    {real.map((p) => <DropdownMenuItem key={p.id} onClick={() => setFolder(p.path)}><FolderIcon /><span className="flex min-w-0 flex-col"><span className="truncate">{p.name}</span><span className="truncate text-xs text-muted-foreground">{p.path}</span></span></DropdownMenuItem>)}
                  </DropdownMenuGroup>
                )}
                {real.length > 0 && <DropdownMenuSeparator />}
                <DropdownMenuGroup><DropdownMenuItem onClick={() => void choose()}><FolderOpenIcon />Choose another folder</DropdownMenuItem></DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </h2>
          {claude && claude.state !== 'ready' ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border px-3 py-2.5">
              <div className="min-w-56 flex-1"><p className="text-sm font-medium">Claude Code is not ready</p><p className="text-sm text-muted-foreground">{claude.message}</p></div>
              <Button variant="outline" size="sm" onClick={onCheckClaude}>Check again</Button>
            </div>
          ) : (
            <Composer rows={3} options={options} models={models} onOptions={(next) => { onOptions(next); void api.setChatOptions(null, next) }} running={false} draft={draft} onDraft={setDraft} onStop={() => {}} onSend={(text, images) => void start(text, images)}
              placeholder="Describe what you want to build or fix" note={folder ? <>Claude can change files in {folder}. Uses your Claude plan.</> : 'Choose the folder Claude should work in.'} />
          )}
          {plan.length > 0 && (
            <section className="mt-8">
              <h3 className="mb-1 text-sm font-medium text-muted-foreground">Still open in your plan</h3>
              <ul className="-mx-2.5 flex flex-col items-start">
                {plan.map((item, i) => <li key={`${i}:${item}`} className="max-w-full"><Button variant="ghost" size="sm" className="h-auto max-w-full py-1.5 text-left text-sm font-normal whitespace-normal" onClick={() => setDraft(item)}><CircleDashedIcon className="text-subtle" />{item}</Button></li>)}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
