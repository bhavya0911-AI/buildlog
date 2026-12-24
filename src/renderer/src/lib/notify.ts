import { toast } from '@/components/ui/toast'
import { errorText } from '@shared/error'

export { errorText }

export const done = (title: string, description?: string) => toast.add({ title, description, type: 'success' })
export const failed = (title: string, error: unknown) => toast.add({ title, description: errorText(error), type: 'error' })

/** Says that something was done, with a button that takes it back. */
export function undoable(title: string, undo: () => void, onClose?: () => void): string {
  const id = toast.add({ title, type: 'success', onClose, actionProps: { children: 'Undo', onClick: () => { toast.close(id); undo() } } })
  return id
}

/** Runs something and says so when it fails. True when it worked. */
export async function attempt(title: string, run: () => unknown): Promise<boolean> {
  try {
    await run()
    return true
  } catch (error) {
    failed(title, error)
    return false
  }
}
