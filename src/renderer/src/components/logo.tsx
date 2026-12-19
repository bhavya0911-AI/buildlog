import logo from '@/assets/logo.png'
import { cn } from '@/lib/utils'

/** The app icon, cropped closer so the character still reads at this size. */
export function Logo({ className }: { className?: string }) {
  return <img src={logo} alt="" draggable={false} className={cn('size-6 shrink-0', className)} />
}
