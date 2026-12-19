import { BugIcon, EllipsisIcon, MessageCircleIcon, PaintbrushIcon, SquarePlusIcon, type LucideIcon } from 'lucide-react'
import type { Label } from '@shared/types'

export interface LabelMeta {
  name: string
  /** One line for people who have not seen the label before. */
  help: string
  icon: LucideIcon
  text: string
  bar: string
}

export const LABEL_META: Record<Label, LabelMeta> = {
  new: { name: 'New', help: 'Things the app can do now', icon: SquarePlusIcon, text: 'text-tone-build', bar: 'bg-tone-build' },
  design: { name: 'Design', help: 'How it looks and moves', icon: PaintbrushIcon, text: 'text-tone-look', bar: 'bg-tone-look' },
  fixed: { name: 'Fixed', help: 'Things that were broken', icon: BugIcon, text: 'text-tone-fix', bar: 'bg-tone-fix' },
  discussion: { name: 'Discussion', help: 'Questions and plans, where nothing changed', icon: MessageCircleIcon, text: 'text-tone-quiet', bar: 'bg-tone-quiet' },
  other: { name: 'Other', help: 'Publishing, installing, setup, notes and tests', icon: EllipsisIcon, text: 'text-tone-ship', bar: 'bg-tone-ship' },
}
