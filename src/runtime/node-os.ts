import { info } from './host'
export const homedir = (): string => info.env.HOME || info.home
export const tmpdir = (): string => (info.env.TMPDIR || info.tmp).replace(/(?<=.)\/$/, '')
