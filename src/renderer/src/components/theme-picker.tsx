import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { THEMES, type Theme } from '@shared/types'

interface Look {
  page: string
  side: string
  main: string
  ink: string
  quiet: string
  bars: string[]
  panels?: boolean
}

const LIGHT: Look = { page: '#fff', side: '#f6f7f8', main: '#fff', ink: '#1d2125', quiet: '#d5d8dc', bars: ['#2c6fc7', '#b0651b', '#2c6fc7', '#8a52c0'] }
const DARK: Look = { page: '#161719', side: '#101113', main: '#161719', ink: '#e8eaed', quiet: '#3a3c40', bars: ['#7fb2f2', '#e3a765', '#7fb2f2', '#c39be8'] }
const LOOKS: Record<Exclude<Theme, 'system'>, Look> = {
  light: LIGHT,
  dark: DARK,
  'extra-dark': { page: '#000', side: '#000', main: '#000', ink: '#e1e2e4', quiet: '#2c2d30', bars: DARK.bars },
  daylight: { page: '#a4ecba', side: '#a4ecba', main: '#fff', ink: '#12211a', quiet: '#cfe0d6', bars: ['#17b26a', '#eca400', '#17b26a', '#31b6cf'], panels: true },
  tiles: { page: '#26272a', side: '#000', main: '#000', ink: '#f4f4f2', quiet: '#3a3a3e', bars: ['#5cb8ff', '#ff8c1a', '#ff3a1a', '#ffd900'], panels: true },
}
/** Matcha was first called Daylight. Its id stays, so people who picked it keep it. */
const NAMES: Record<Theme, string> = { system: 'System', light: 'Light', dark: 'Dark', 'extra-dark': 'Extra dark', daylight: 'Matcha', tiles: 'Tiles' }

/** The window in miniature: the sidebar, a title, the strip and a few requests. */
function Window({ look, theme }: { look: Look; theme: Theme }) {
  const { page, side, main, ink, quiet, bars, panels } = look
  const inset = panels ? 3 : 0
  return (
    <>
      <rect width="96" height="62" fill={page} />
      <rect x={inset} y={inset} width={26 - inset} height={62 - inset * 2} rx={panels ? 5 : 0} fill={side} />
      {side === main && !panels && <path d="M26 0V62" stroke={quiet} strokeWidth="0.75" />}
      {[14, 21, 28].map((y, i) => <rect key={y} x="7" y={y} width={i === 1 ? 10 : 14} height="2.5" rx="1.25" fill={ink} opacity="0.3" />)}
      <rect x={panels ? 28 : 26} y={inset} width={panels ? 65 : 70} height={62 - inset * 2} rx={panels ? 5 : 0} fill={main} />
      <rect x="34" y="9" width="22" height="3" rx="1.5" fill={ink} />
      {theme === 'tiles' ? (
        <>
          <rect x="34" y="17" width="20" height="14" rx="3.5" fill={bars[0]} />
          <rect x="56" y="17" width="13" height="6" rx="2.5" fill={bars[1]} />
          <rect x="56" y="25" width="13" height="6" rx="2.5" fill={ink} />
          <rect x="71" y="17" width="17" height="14" rx="3.5" fill={bars[2]} />
        </>
      ) : (
        bars.concat(bars).map((bar, i) => {
          const height = [12, 7, 14, 9, 5, 11, 8, 13][i]!
          return <rect key={i} x={34 + i * 6.5} y={31 - height} width="4.5" height={height} rx={panels ? 2.25 : 1} fill={bar} />
        })
      )}
      {[38, 45, 52].map((y, i) => <rect key={y} x="34" y={y} width={[46, 34, 40][i]} height="2.5" rx="1.25" fill={i ? quiet : ink} opacity={i ? 1 : 0.55} />)}
    </>
  )
}

export function ThemePicker({ theme, onChange }: { theme: Theme; onChange: (theme: Theme) => void }) {
  return (
    <ToggleGroup spacing={2} value={[theme]} onValueChange={(value) => value[0] && onChange(value[0] as Theme)} aria-label="Appearance" className="grid w-full grid-cols-2 gap-x-2 gap-y-2.5 sm:grid-cols-3">
      {THEMES.map((id) => (
        <ToggleGroupItem key={id} value={id} className="group/theme h-auto min-w-0 flex-col gap-1.5 rounded-lg p-1 text-sm font-normal text-muted-foreground hover:bg-transparent hover:text-foreground aria-pressed:bg-transparent aria-pressed:font-medium aria-pressed:text-foreground">
          <svg aria-hidden viewBox="0 0 96 62" className="size-auto! w-full rounded-md ring-1 ring-foreground/20 group-hover/theme:ring-foreground/40 group-aria-pressed/theme:ring-2 group-aria-pressed/theme:ring-ring group-aria-pressed/theme:ring-offset-2 group-aria-pressed/theme:ring-offset-popover">
            {id === 'system' ? (
              <>
                <Window look={LIGHT} theme="light" />
                <clipPath id="theme-system-dark"><path d="M64 0H96V62H32Z" /></clipPath>
                <g clipPath="url(#theme-system-dark)"><Window look={DARK} theme="dark" /></g>
              </>
            ) : (
              <Window look={LOOKS[id]} theme={id} />
            )}
          </svg>
          {NAMES[id]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
