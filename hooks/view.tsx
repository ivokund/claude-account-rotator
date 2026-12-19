import type { Elements, RenderChildren, RenderSurface } from 'claude-code'

import type { Account, Fill, FooterRun, FooterStyle, Glyphs, Highlight, LeaveAt, RotateTo, StartOn, UsageWindow, View } from '../types'
import {
  GLYPHS,
  LEAVE_CHOICES,
  SIGN_IN_WARN_MS,
  availableNow,
  blockedAdvice,
  canConnectChrome,
  canMove,
  DIALOG_README,
  DIALOG_VARIABLE,
  dialogProblem,
  dialogText,
  isChromeSignedOut,
  glyph,
  hasReset,
  isSeatPlan,
  isSpent,
  longBar,
  modelWindow,
  nextReset,
  planText,
  readingAge,
  restartSteps,
  resumeCommand,
  roomColor,
  roomLeft,
  shown,
  stuckText,
  untilText,
  viewScope,
} from './model'

export type Ui = Pick<Elements[RenderSurface], 'Box' | 'Text' | 'Button' | 'Link' | 'Code'>

export type Actions = {
  togglePane: () => void
  rotate: () => void
  signInAll: () => void
  signInOne: (id: string) => void
  cancelSignIn: () => void
  add: () => void
  use: (id: string) => void
  askRemove: (id: string) => void
  remove: (id: string) => void
  setFooter: (change: Partial<FooterStyle>) => void
  setRotateTo: (rotateTo: RotateTo) => void
  setStartOn: (startOn: StartOn) => void
  setLeaveAt: (change: Partial<LeaveAt>) => void
  tryChromeAccount: (id: string) => void
  toggleChromeOthers: () => void
  connectChrome: () => void
  setDemo: (on: boolean) => void
}

const needsSignIn = (view: View) => view.accounts.filter(a => view.health[a.id]?.kind === 'login-needed')

/** Imitated room left per login, [right now, week], for the pane's demo preview: every color shows. */
const DEMO: readonly (readonly [number, number])[] = [[85, 70], [60, 40], [35, 90], [15, 20], [95, 55]]

/** A login's room left right now and in its week, or the demo's; undefined where it has none. */
function rooms(view: View, a: Account, i: number, now: number): readonly [number | undefined, number | undefined] {
  if (view.demo) return DEMO[i % DEMO.length] ?? [undefined, undefined]
  const r = view.readings[a.id]
  // A session on a model with a week of its own (Fable) runs out at whichever week is fuller, and has nothing to serve once either is spent.
  const scope = viewScope(view)
  const week = roomLeft(r?.sevenDay, now)
  const model = roomLeft(modelWindow(r, scope), now)
  return [availableNow(r, now, view.leaveAt, scope), model === undefined ? week : week === undefined ? model : Math.min(week, model)]
}

/** A percent's room color, lighter while the pointer is over the footer. */
const roomRun = (leftPct: number) => ({ color: roomColor(leftPct), lit: roomColor(leftPct, true) })

/**
 * A login's glyph in a footer row, green with all of its room left to red with
 * none. The session row says when a login needs a sign-in; a login without the
 * room (a plan with no weekly limit) leaves its place blank.
 */
function glyphOf(view: View, a: Account, style: Glyphs, row: 0 | 1, room: number | undefined): FooterRun {
  const health = view.health[a.id]?.kind
  if (health === 'login-needed') return row === 0 ? { text: '⚠', color: 'error' } : { text: ' ' }
  if (health === 'logging-in') return row === 0 ? { text: '◌', color: 'warning' } : { text: ' ' }
  if (room === undefined) return { text: row === 0 ? '·' : ' ' }
  return { text: glyph(style, shown(view.footer.fill, room)), ...roomRun(room) }
}

/** The tile's color: the theme's dim gray, the lines' own, which stands apart from the screen and from the shade under the pointer. */
const TILE = 'subtle'
/** The lines' color: the theme's dim gray, so they frame the column without outshining it; its lighter gray under the pointer. */
const LINE = { color: 'subtle', lit: 'inactive' }

/** How a login's glyph shows it is the one in use, as the pane's setting picks. */
function marked(highlight: Highlight, isActive: boolean): Partial<FooterRun> {
  switch (highlight) {
    case 'tile':
      return isActive ? { backgroundColor: TILE } : {}
    case 'dim':
      return isActive ? {} : { dimColor: true }
    case 'lines':
      return {}
  }
}

/** The highlights drawn in the cells either side of a column: every row keeps those cells. */
const IN_GAPS: readonly Highlight[] = ['lines', 'tile']

/** A row's room left for the account in use, or undefined where it has none. */
function activeRoom(view: View, now: number, row: 0 | 1): number | undefined {
  const i = view.accounts.findIndex(a => a.id === view.activeId)
  const active = view.accounts[i]
  return active === undefined ? undefined : rooms(view, active, i, now)[row]
}

/**
 * The cell before column `i`, or after the last one at `i` = the number of
 * accounts: a space between columns, nothing at the ends, unless the highlight
 * draws there. The lines stand mid-cell either side of the marked column, half
 * a cell clear of its glyphs. The tile pads it with half of each of those
 * cells, in half blocks, which most terminals draw to fill their cells; where
 * the terminal draws them from its font, short of the line, they would notch
 * the shade, so there it takes the whole cells.
 */
function edge(view: View, i: number, inGaps: boolean, markId: string | undefined): FooterRun[] {
  if (!inGaps) return i > 0 && i < view.accounts.length ? [{ text: ' ' }] : []
  const active = view.accounts.findIndex(a => a.id === markId)
  if (active === -1 || (i !== active && i - 1 !== active)) return [{ text: ' ' }]
  if (view.footer.active === 'lines') return [{ text: '│', ...LINE }]
  if (view.hasFontBlocks) return [{ text: ' ', backgroundColor: TILE }]
  return [{ text: i === active ? '▐' : '▌', color: TILE }]
}

/**
 * One footer row as runs of text: a glyph per account, a space apart, then the
 * account in use's percent at the right end. The column `markId` names is
 * marked in use: none in the off beat of a switch not yet seen to land. While
 * another row draws glyphs, a row with its own off keeps their columns blank,
 * so its percent lines up under the other's.
 */
function footerRow(
  view: View,
  now: number,
  row: 0 | 1,
  style: Glyphs,
  showPercent: boolean,
  hasColumns: boolean,
  markId: string | undefined,
): FooterRun[] {
  const pct = activeRoom(view, now, row)
  const inGaps = hasColumns && IN_GAPS.includes(view.footer.active)
  const columns = hasColumns
    ? [
        ...view.accounts.flatMap((a, i) => [
          ...edge(view, i, inGaps, markId),
          {
            ...(style === 'none' ? { text: ' ' } : glyphOf(view, a, style, row, rooms(view, a, i, now)[row])),
            ...marked(view.footer.active, a.id === markId),
          },
        ]),
        ...edge(view, view.accounts.length, inGaps, markId),
      ]
    : []
  // A cell of the hover shade left of the glyphs where no highlight keeps one before the first column.
  const lead: FooterRun[] = inGaps ? [] : [{ text: ' ' }]
  if (!showPercent) return [...lead, ...columns]
  const text = `${hasColumns ? (inGaps ? ' ' : '  ') : ''}${(pct === undefined ? '' : `${shown(view.footer.fill, pct)}%`).padStart(4)}`
  return [...lead, ...columns, { text, ...(pct === undefined ? {} : roomRun(pct)) }]
}

/** The shade the footer's glyphs stand on under the pointer: the theme's own behind a message the person sent. */
const HOVER_SHADE = 'userMessageBackground'

const widthOf = (row: readonly FooterRun[]) => row.reduce((n, run) => n + run.text.length, 0)

/**
 * The rows' runs as Text, rows a line apart and padded a cell past the widest,
 * so the hover shade is one even block with room right of the percents, as the
 * cell before the glyphs gives it at the left. Under the pointer a Button is
 * drawn inverted, its colors swapped, so each run's hover is given swapped: its
 * lighter color as the background, the shade as the color. Inverted, that is
 * the glyphs lit on the shade, and the tile's cells on their own color.
 */
function runsText({ Text }: Ui, rows: readonly FooterRun[][]) {
  const width = Math.max(...rows.map(widthOf)) + 1
  return rows.flatMap((row, i) => [
    ...(i > 0 ? ['\n'] : []),
    <Text>
      {[...row, ...(widthOf(row) < width ? [{ text: ' '.repeat(width - widthOf(row)) }] : [])].map(run => (
        <Text
          color={run.color}
          backgroundColor={run.backgroundColor}
          dimColor={run.dimColor}
          hover={{ color: run.backgroundColor ?? HOVER_SHADE, backgroundColor: run.lit ?? run.color ?? 'text', dimColor: false }}
        >
          {run.text}
        </Text>
      ))}
    </Text>,
  ])
}

/** What each footer row counts, said left of it while the pointer is over the footer. */
const ROW_NAMES = ['Session:', 'Weekly:'] as const

/**
 * The footer, right of the prompt: the engine's mode labels, then a row per
 * row picked in the pane (right now, the week), glyphs and percent each on or
 * off, as one control that opens the pane, or closes it while it shows. Under
 * the pointer the glyphs light up on a shade, and each row's name shows at its
 * left. A week row with nothing to show is left out; with both rows off, a
 * word keeps the control. Until a switch is seen to land, the in-use mark
 * blinks: `isMarkLit` is false in its off beats.
 */
export function Footer(ui: Ui, view: View, modes: readonly string[], now: number, act: Actions, isMarkLit = true) {
  const { Box, Text, Button } = ui
  const { session, week, sessionPercent, weekPercent } = view.footer
  const markId = isMarkLit ? view.activeId : undefined
  // A week read before it reset still has a row, its glyphs unknown.
  const hasWeek = view.accounts.some((a, i) => rooms(view, a, i, now)[1] !== undefined || view.readings[a.id]?.sevenDay !== undefined)
  const sessionGlyphs = session !== 'none'
  const weekGlyphs = week !== 'none' && hasWeek
  const hasColumns = sessionGlyphs || weekGlyphs
  const weekShown = weekGlyphs || (weekPercent && activeRoom(view, now, 1) !== undefined)
  const shownRows = [...(sessionGlyphs || sessionPercent ? [0 as const] : []), ...(weekShown ? [1 as const] : [])]
  const rows = shownRows.map(row =>
    row === 0
      ? footerRow(view, now, 0, session, sessionPercent, hasColumns, markId)
      : footerRow(view, now, 1, week, weekPercent, hasColumns, markId),
  )
  return (
    <Box flexDirection="row" columnGap={1}>
      {modes.length > 0 && <Text dimColor>{modes.join(' & ')}</Text>}
      <Box key="accounts-area" flexDirection="row" columnGap={1}>
        {rows.length > 0 && (
          <Box display="none" hover={{ display: 'flex' }} flexDirection="column" alignItems="flex-end">
            {shownRows.map(row => (
              <Text dimColor>{ROW_NAMES[row]}</Text>
            ))}
          </Box>
        )}
        {/* Switching is blocked, or Claude Code would ask first: a press opens the pane, whose first line says why. */}
        {view.isSwitchBlocked ? (
          <Button key="switch-blocked" label="Switching blocked" plain onPress={act.togglePane}>
            <Text color="warning">⚠</Text>
          </Button>
        ) : (
          view.accountDialog !== undefined && (
            <Button key="switch-asks" label={view.accountDialog.isAsked ? 'Switching off: Claude Code asks first' : 'Claude Code may ask before switching'} plain onPress={act.togglePane}>
              <Text color="warning">⚠</Text>
            </Button>
          )
        )}
        {/* A scope of its own: the glyphs light only while the pointer is on them, as the control inverts. */}
        <Box key="accounts-glyphs">
          <Button key="accounts" label="Claude accounts" plain onPress={act.togglePane}>
            {rows.length === 0 ? <Text dimColor>accounts</Text> : runsText(ui, rows)}
          </Button>
        </Box>
      </Box>
    </Box>
  )
}

/** The pane's mark for what is in use or picked: the theme's yellow. */
const ACCENT = 'warning'

/** A setting that is on or off, as a press that flips it. */
function toggle(ui: Ui, key: string, label: string, on: boolean, set: (on: boolean) => void) {
  const { Text, Button } = ui
  return (
    <Button key={key} plain onPress={() => set(!on)}>
      <Text color={on ? ACCENT : undefined} dimColor={!on}>
        {on ? '■' : '□'} {label}
      </Text>
    </Button>
  )
}

/** Settings' names take a column of their own; their presses wrap under each other on a narrow pane. */
const NAME_WIDTH = 9

/** A setting's options as presses, the picked one marked, each keyed `<key>-<value>`; then any words after them. */
function radios<T extends string | number>(ui: Ui, key: string, options: readonly (readonly [T, string])[], picked: T, pick: (value: T) => void, after?: string) {
  const { Box, Text, Button } = ui
  return (
    <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
      {options.map(([value, label]) => (
        <Button key={`${key}-${value}`} plain onPress={() => pick(value)}>
          <Text color={value === picked ? ACCENT : undefined} dimColor={value !== picked}>
            {value === picked ? '●' : '○'} {label}
          </Text>
        </Button>
      ))}
      {after !== undefined && <Text dimColor>{after}</Text>}
    </Box>
  )
}

/** One setting: its name in a column `width` wide, then its options as presses, the picked one marked. */
function choice<T extends string | number>(
  ui: Ui,
  key: string,
  name: string,
  options: readonly (readonly [T, string])[],
  picked: T,
  pick: (value: T) => void,
  { width = NAME_WIDTH, after }: { width?: number; after?: string } = {},
) {
  const { Box, Text } = ui
  return (
    <Box key={key} flexDirection="row">
      <Box width={width} flexShrink={0}>
        <Text dimColor>{name}</Text>
      </Box>
      {radios(ui, key, options, picked, pick, after)}
    </Box>
  )
}

const GLYPH_CHOICES = GLYPHS.map(g => [g, g] as const)
const HIGHLIGHT_CHOICES = [
  ['lines', 'lines'],
  ['tile', 'tile'],
  ['dim', 'dim the rest'],
] as const
const FILL_CHOICES = [
  ['left', 'room left'],
  ['used', 'used'],
] as const satisfies readonly (readonly [Fill, string])[]
const ROTATE_CHOICES = [
  ['reset', 'soonest reset'],
  ['room', 'most room'],
  ['order', 'next in list'],
  ['off', 'disabled'],
] as const satisfies readonly (readonly [RotateTo, string])[]
const LEAVE_PICKS = LEAVE_CHOICES.map(left => [left, `${left}%`] as const)
const PREVIEW_CHOICES = [
  ['real', 'your usage'],
  ['demo', 'demo values'],
] as const

/**
 * A group of the pane in a box of its own, its name set in the top border: the
 * name is painted over the border as the wrapper's last child.
 */
function section(ui: Ui, key: string, title: string, children: RenderChildren) {
  const { Box, Text } = ui
  return (
    <Box key={key} flexDirection="column">
      <Box flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1}>
        {children}
      </Box>
      <Box position="absolute" top={0} left={2}>
        <Text bold> {title} </Text>
      </Box>
    </Box>
  )
}

/** The footer's settings: a style and a percent per row, what glyphs fill with, how the login in use stands out, and a demo preview. */
function FooterSettings(ui: Ui, view: View, act: Actions) {
  const { Box, Text } = ui
  return section(ui, 'display', 'Display', [
    choice(ui, 'footer-session', 'Session', GLYPH_CHOICES, view.footer.session, session => act.setFooter({ session })),
    choice(ui, 'footer-week', 'Week', GLYPH_CHOICES, view.footer.week, week => act.setFooter({ week })),
    <Box key="footer-percent" flexDirection="row">
      <Box width={NAME_WIDTH} flexShrink={0}>
        <Text dimColor>Percent</Text>
      </Box>
      <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
        {toggle(ui, 'footer-percent-session', 'session', view.footer.sessionPercent, on => act.setFooter({ sessionPercent: on }))}
        {toggle(ui, 'footer-percent-week', 'week', view.footer.weekPercent, on => act.setFooter({ weekPercent: on }))}
      </Box>
    </Box>,
    choice(ui, 'footer-fill', 'Show', FILL_CHOICES, view.footer.fill, fill => act.setFooter({ fill })),
    choice(ui, 'footer-active', 'In use', HIGHLIGHT_CHOICES, view.footer.active, active => act.setFooter({ active })),
    choice(ui, 'footer-preview', 'Preview', PREVIEW_CHOICES, view.demo ? 'demo' : 'real', v => act.setDemo(v === 'demo')),
  ])
}

/** The rotation's settings' names, under its two headings: wide enough for "or week has". */
const ROTATION_NAME_WIDTH = 13

/**
 * The rotation's settings: when it leaves an account (the room left of its
 * session and of its week, which a model's own week follows) and where it
 * moves to then; and where a new window starts.
 */
function RotationSettings(ui: Ui, view: View, act: Actions) {
  const { Box, Text } = ui
  const login = view.accounts.find(a => a.slot === '')
  const scope = viewScope(view)
  const named = { width: ROTATION_NAME_WIDTH }
  const startChoices = [
    ['login', `stay on Claude Code's login${login === undefined ? '' : `, account ${login.id}`}`],
    ['fresh', 'move to an account with a fresh session'],
  ] as const satisfies readonly (readonly [StartOn, string])[]
  return section(ui, 'rotation', 'Usage based rotation', [
    <Text key="when">When</Text>,
    <Box key="when-rows" flexDirection="column" marginLeft={2}>
      {choice(ui, 'leave-session', 'session has', LEAVE_PICKS, view.leaveAt.session, session => act.setLeaveAt({ session }), { ...named, after: 'left' })}
      {choice(ui, 'leave-week', 'or week has', LEAVE_PICKS, view.leaveAt.week, week => act.setLeaveAt({ week }), {
        ...named,
        after: scope === undefined ? 'left' : `left, its ${scope} week too`,
      })}
      {choice(ui, 'rotate-to', 'move to', ROTATE_CHOICES, view.rotateTo, act.setRotateTo, named)}
    </Box>,
    <Box key="start-on-head" marginTop={1}>
      <Text>On startup</Text>
    </Box>,
    <Box key="start-on-row" marginLeft={2}>
      {radios(ui, 'start-on', startChoices, view.startOn, act.setStartOn)}
    </Box>,
  ])
}

/** An account as the band names it: its number, and its email once known. */
function named(view: View, id: string): string {
  const email = view.accounts.find(a => a.id === id)?.email
  return email === undefined ? `account ${id}` : `account ${id} (${email})`
}

/**
 * What keeps Claude in Chrome from working in this window, in a sentence: no
 * browser answering where it connected, or no move to the extension's account.
 */
function chromeProblem(view: View): string | undefined {
  const own = view.chromeAccountId
  const link = view.chrome
  if (own === undefined || view.chromeConnecting !== undefined || link?.isPaired) return undefined
  if (isChromeSignedOut(view)) return `Chrome connects only as ${named(view, own)}, which needs a sign-in: press Sign in above the prompt.`
  if (link?.as === own) {
    return `No Chrome extension answers as ${named(view, own)}. Open Chrome and check its Claude extension is signed in with that email; if it is, restart Chrome.`
  }
  if (!canConnectChrome(view)) {
    if (view.isSwitchBlocked) return `This session can't switch to ${named(view, own)}. ${restartSteps(view)}`
    return `The mod doesn't move this window to ${named(view, own)}: Claude Code asks first, as the box at the top says.`
  }
  return undefined
}

/**
 * One account in the Chrome box: who it is, then in use, connecting, or a
 * press: Use for Chrome where a browser answered as it, else Try to connect.
 */
function chromeRow(ui: Ui, view: View, a: Account, act: Actions) {
  const { Box, Text, Button } = ui
  const link = view.chrome
  const isConnecting = view.chromeConnecting === a.id
  // A connection whose account isn't known is no account's.
  const isInUse = !isConnecting && link?.isPaired === true && link.as === a.id
  const canTry = view.chromeConnecting === undefined && (canMove(view) || view.activeId === a.id)
  const isAnswered = view.chromeAccountIds?.includes(a.id) === true
  const end = isConnecting ? (
    <Text color="warning">◌ Connecting Chrome…</Text>
  ) : isInUse ? (
    <Text color={ACCENT}>● in use</Text>
  ) : (
    canTry && (
      <Button key={`chrome-${isAnswered ? 'use' : 'try'}-${a.id}`} onPress={() => act.tryChromeAccount(a.id)}>
        {isAnswered ? 'Use for Chrome' : 'Try to connect'}
      </Button>
    )
  )
  return (
    <Box key={`chrome-row-${a.id}`} flexDirection="row" flexWrap="wrap" columnGap={2}>
      <Box flexDirection="row" flexShrink={1}>
        <Box width={3} flexShrink={0}>
          <Text bold={isInUse} dimColor={!isInUse}>{a.id}</Text>
        </Box>
        <Text bold={isInUse} dimColor={!isInUse}>{a.email ?? `account ${a.id}`}</Text>
      </Box>
      <Box flexDirection="row" flexGrow={1} justifyContent="flex-end">
        {end}
      </Box>
    </Box>
  )
}

/**
 * Claude in Chrome: the accounts a Chrome extension answered as the last time
 * Claude in Chrome connected as them, and the one it is connecting as, the one
 * this window's Chrome is connected as in use, as in Accounts, the others a
 * press away; then what keeps it from working. With none found yet, every
 * account, to pick the extension's; after, the rest on a press, under a line
 * of their own, for a Chrome opened on another account.
 */
function ChromeSettings(ui: Ui, view: View, act: Actions) {
  const { Box, Text, Button } = ui
  if (view.hasChrome === false) return section(ui, 'chrome', 'Chrome', [<Text key="chrome-none" dimColor>Not available in this window.</Text>])
  const found = view.accounts.filter(a => view.chromeAccountIds?.includes(a.id) || a.id === view.chromeConnecting)
  const others = found.length === 0 ? [] : view.accounts.filter(a => !found.includes(a))
  const shownOthers = view.isChromeOthersShown ? others : []
  const listed = found.length === 0 ? view.accounts : [...found, ...shownOthers]
  // A window that can't switch accounts has a press on its own account only: it says why, once.
  const isStuck = !canMove(view) && listed.some(a => a.id !== view.activeId)
  const stuck = view.isSwitchBlocked
    ? `This session can't switch accounts, so Chrome can't move to another one here. ${restartSteps(view)}`
    : "The mod doesn't move this window to another account, as Claude Code asks first, so Chrome can't move either."
  const problem = chromeProblem(view) ?? (isStuck ? stuck : undefined)
  return section(ui, 'chrome', 'Chrome', [
    found.length === 0 ? (
      <Text key="chrome-intro" dimColor>No Chrome extension found yet. Which account is yours signed in to?</Text>
    ) : (
      <Box key="chrome-intro" flexDirection="row" flexWrap="wrap" columnGap={2}>
        <Text dimColor>Active Claude extension accounts from your Chrome windows:</Text>
        {others.length > 0 && (
          <Button key="chrome-others" plain onPress={act.toggleChromeOthers}>
            <Text dimColor>{`${view.isChromeOthersShown ? '▾' : '▸'} Other accounts`}</Text>
          </Button>
        )}
      </Box>
    ),
    ...(found.length === 0 ? view.accounts : found).map(a => chromeRow(ui, view, a, act)),
    ...(shownOthers.length === 0
      ? []
      : [<Text key="chrome-others-intro" dimColor>No Chrome extension is known to answer as these:</Text>, ...shownOthers.map(a => chromeRow(ui, view, a, act))]),
    ...(problem === undefined ? [] : [<Text key="chrome-problem" color="warning">{`⚠ ${problem}`}</Text>]),
  ])
}

/**
 * The band while Connect is under way, or once a browser call found no
 * browser: what keeps Claude in Chrome from working, and Connect where it can help.
 */
function ChromeBand(ui: Ui, view: View, act: Actions) {
  const { Box, Text, Button } = ui
  if (view.chromeConnecting !== undefined) {
    return <Text color="warning">{`◌ Connecting Chrome as ${named(view, view.chromeConnecting)}…`}</Text>
  }
  if (!view.chrome?.hasFailed) return undefined
  const own = view.chromeAccountId
  if (own === undefined) {
    return (
      <Box flexDirection="row" columnGap={2}>
        <Text color="warning">⚠ Claude in Chrome: which account is your Chrome extension signed in to?</Text>
        <Button key="chrome-pick" onPress={act.togglePane}>Pick it</Button>
      </Box>
    )
  }
  return (
    <Box flexDirection="row" columnGap={2}>
      <Text color="warning">{`⚠ ${chromeProblem(view) ?? `Chrome isn't connected as ${named(view, own)}.`}`}</Text>
      {canConnectChrome(view) && !isChromeSignedOut(view) && (
        <Button key="chrome-connect-band" variant="primary" onPress={act.connectChrome}>
          Connect
        </Button>
      )}
    </Box>
  )
}

/** The band above the prompt, drawn only while a login needs the person. */
export function Band(ui: Ui, view: View, now: number, act: Actions) {
  const { Box, Text, Button } = ui
  const signingIn = view.accounts.find(a => view.health[a.id]?.kind === 'logging-in')
  if (signingIn !== undefined) {
    return (
      <Box flexDirection="row" columnGap={2}>
        <Text color="warning">
          ◌ Account {signingIn.id}: in your browser, approve as {signingIn.email ?? 'the account to add'} and pick the
          organization. Wrong account there? Sign out of claude.ai in another tab, then reload the sign-in page.
        </Text>
        <Button key="cancel-sign-in" onPress={act.cancelSignIn}>Cancel</Button>
      </Box>
    )
  }
  const locked = needsSignIn(view)
  if (locked.length > 0) {
    const names = locked.map(a => (a.email ? `${a.id} (${a.email})` : a.id)).join(', ')
    const why = locked.map(a => view.health[a.id]).find(h => h?.kind === 'login-needed')
    return (
      <Box flexDirection="row" columnGap={2}>
        <Text color="error">
          ⚠ Claude account {names} needs a sign-in{why?.kind === 'login-needed' ? ` (${why.why})` : ''}.
        </Text>
        <Button key="sign-in-all" variant="primary" hotkey="s" onPress={act.signInAll}>
          {locked.length > 1 ? 'Sign in all' : 'Sign in'}
        </Button>
      </Box>
    )
  }
  const chrome = ChromeBand(ui, view, act)
  if (chrome !== undefined) return chrome
  const stuck = stuckText(view, now) ?? (view.accountDialog === undefined ? undefined : dialogText(view))
  if (stuck !== undefined) return <Text color="warning">{`⚠ ${stuck}`}</Text>
  const scope = viewScope(view)
  const spent = view.accounts.every(a => isSpent(view.readings[a.id], now, view.leaveAt, scope))
  if (view.accounts.length > 0 && spent) {
    const at = nextReset(view, now)
    // Spent for this session's model alone: other models still have room.
    const isModelOnly = scope !== undefined && view.accounts.some(a => !isSpent(view.readings[a.id], now, view.leaveAt))
    return (
      <Text color="warning">
        Every Claude account is near its {isModelOnly ? `${scope} limit` : 'limit'}{at === undefined ? '' : `; the next frees up ${untilText(at, now)}`}.
      </Text>
    )
  }
  return undefined
}

/** A window's name column at its narrowest: "5h", "week" or a model's own week ("Fable"), and a space. A longer name widens it. */
const WINDOW_NAME_WIDTH = 6

/** A window's bar and percent at their widest ("▰▰▰▰▰▰▰▰▰▰ 100% left"), so the reset times line up. */
const BAR_WIDTH = 20

/**
 * One usage window of a login, filled and colored as the footer draws it, and
 * when it resets: beside it, or under the bar on a narrow pane. A plan that
 * reports no such window (a Team seat's week) says so, as does one that has
 * reset since its reading, which says nothing of what was used since.
 */
function windowRow(ui: Ui, fill: Fill, isActive: boolean, name: string, nameWidth: number, hasReading: boolean, w: UsageWindow | undefined, now: number) {
  const { Box, Text } = ui
  const left = roomLeft(w, now)
  return (
    <Box flexDirection="row" marginLeft={3}>
      <Box width={nameWidth} flexShrink={0}>
        <Text dimColor={!isActive}>{name}</Text>
      </Box>
      <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
        <Box minWidth={BAR_WIDTH}>
          {left === undefined ? (
            <Text dimColor>
              {longBar(undefined)}
              {hasReset(w, now) ? ' reset, not read since' : hasReading ? ' none reported' : ' no reading yet'}
            </Text>
          ) : (
            <Text color={roomColor(left)}>{`${longBar(shown(fill, left))} ${shown(fill, left)}% ${fill === 'left' ? 'left' : 'used'}`}</Text>
          )}
        </Box>
        {w?.resetsAt !== undefined && left !== undefined && left < 100 && <Text dimColor={!isActive}>resets {untilText(w.resetsAt, now)}</Text>}
      </Box>
    </Box>
  )
}

/** The slot at the right end of a login's line: as wide as a button the terminal draws, `[ Use now ]`, so the Removes beside it line up. */
const USE_WIDTH = '[ Use now ]'.length

/**
 * The right end of a login's line: what it needs, then Remove, then rightmost
 * always its use, in a slot of its own: in use, switching until a switch to it
 * is seen to land, Use now, Sign in while it needs one, or signing in.
 */
function lineEnd(ui: Ui, view: View, a: Account, act: Actions) {
  const { Box, Text, Button } = ui
  const health = view.health[a.id]
  const remove =
    a.slot !== '' &&
    health?.kind !== 'logging-in' &&
    (view.removing === a.id ? (
      <Button key={`remove-${a.id}`} onPress={() => act.remove(a.id)}>Press again to remove</Button>
    ) : (
      <Button key={`ask-remove-${a.id}`} dimColor onPress={() => act.askRemove(a.id)}>Remove</Button>
    ))
  const use = (end: RenderChildren) => (
    <Box minWidth={USE_WIDTH} justifyContent="flex-end">
      {end}
    </Box>
  )
  switch (health?.kind) {
    case 'login-needed':
      return [
        <Text color="error">⚠ {health.why}</Text>,
        remove,
        use(<Button key={`sign-in-${a.id}`} variant="primary" onPress={() => act.signInOne(a.id)}>Sign in</Button>),
      ]
    case 'logging-in':
      return [use(<Text color="warning">◌ signing in…</Text>)]
    default:
      return [
        remove,
        use(
          a.id === view.activeId ? (
            view.chromeConnecting === a.id ? (
              <Text color="warning">◌ Connecting Chrome…</Text>
            ) : (
              view.pending !== undefined && view.pending.isDue !== true ? (
                <Text color="warning">◌ switching…</Text>
              ) : (
                <Text color={ACCENT}>● in use</Text>
              )
            )
          ) : (
            // A move while Connect visits would have it ask as another account, and its way back undo the move.
            health?.kind === 'ok' && view.chromeConnecting === undefined && <Button key={`use-${a.id}`} onPress={() => act.use(a.id)}>Use now</Button>
          ),
        ),
      ]
  }
}

/**
 * One login: who it is at the left of its first line, its state and presses
 * at the right (under it, still at the right, on a pane too narrow for both),
 * then its two windows. The login in use is drawn bright, the rest dim.
 */
function accountRows(ui: Ui, view: View, a: Account, now: number, act: Actions) {
  const { Box, Text } = ui
  const health = view.health[a.id]
  const r = view.readings[a.id]
  const isActive = a.id === view.activeId
  const expiry = health?.kind === 'ok' ? health.refreshExpiresAt : undefined
  // Its organization and plan, and whether the Chrome extension is signed in to it.
  const about = [
    ...(a.orgName === undefined ? [] : [a.plan ? `${a.orgName} · ${a.plan}` : a.orgName]),
    ...(view.chromeAccountId === a.id ? ['Chrome'] : []),
  ]
  // A model with a week of its own (Fable): its sessions also move on once it is spent.
  const models = Object.keys(r?.models ?? {}).sort()
  const nameWidth = Math.max(WINDOW_NAME_WIDTH, ...models.map(name => name.length + 1))
  const age = readingAge(r, view.idle?.includes(a.id) === true, now)
  return (
    <Box key={`account-${a.id}`} flexDirection="column" marginBottom={1}>
      <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
        <Box flexDirection="row" flexShrink={1}>
          <Box width={3} flexShrink={0}>
            <Text bold={isActive} dimColor={!isActive}>{a.id}</Text>
          </Box>
          <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
            <Text bold={isActive} dimColor={!isActive}>{a.email ?? (a.slot === '' ? 'your normal account' : 'not signed in yet')}</Text>
            {about.length > 0 && <Text dimColor>{about.join(' · ')}</Text>}
          </Box>
        </Box>
        <Box flexDirection="row" flexGrow={1} flexWrap="wrap" justifyContent="flex-end" columnGap={2}>
          {lineEnd(ui, view, a, act)}
        </Box>
      </Box>
      {windowRow(ui, view.footer.fill, isActive, '5h', nameWidth, r !== undefined, r?.fiveHour, now)}
      {windowRow(ui, view.footer.fill, isActive, 'week', nameWidth, r !== undefined, r?.sevenDay, now)}
      {models.map(name => (
        <Box key={`model-${name}`}>{windowRow(ui, view.footer.fill, isActive, name, nameWidth, true, r?.models?.[name], now)}</Box>
      ))}
      {age !== undefined && (
        <Text key="read-at" dimColor>
          {`   ${age}`}
        </Text>
      )}
      {view.keptId === a.id && isActive && (
        <Text key="kept" dimColor>
          {'   you picked it: this window stays on it until it hits its limit'}
        </Text>
      )}
      {expiry !== undefined && expiry - now < SIGN_IN_WARN_MS && (
        <Text color="warning">   sign-in runs out {untilText(expiry, now)}; signing in again renews it</Text>
      )}
    </Box>
  )
}

/**
 * The pane's first box while Claude Code can ask before this window's
 * conversation goes on as another account, or did: the problem in a sentence,
 * the README's section on why, and what to do: the line to add to the
 * settings file, then a restart. Use now, where Claude Code asked.
 */
function DialogBox(ui: Ui, view: View) {
  const { Box, Text, Link, Code } = ui
  const dialog = view.accountDialog
  if (dialog === undefined || view.isSwitchBlocked === true) return undefined
  const restart = [
    <Text key="dialog-restart">Then restart this window: quit (in a background session, /stop), then run:</Text>,
    <Code key="dialog-resume" source={resumeCommand(view)} language="sh" />,
  ]
  const fix =
    dialog.fix === 'add'
      ? [
          <Text key="dialog-add">{`To fix it, add this line under "env" in ${dialog.settingsFile}:`}</Text>,
          <Code key="dialog-line" source={`"${DIALOG_VARIABLE}": "1"`} language="json" />,
          ...restart,
        ]
      : dialog.fix === 'restart'
        ? [<Text key="dialog-set">{`Your settings have ${DIALOG_VARIABLE} now.`}</Text>, ...restart]
        : []
  return (
    <Box key="account-dialog" flexDirection="column">
      <Box flexDirection="column" borderStyle="round" borderColor="warning" paddingX={1}>
        <Text>{dialogProblem(view)}</Text>
        <Box key="dialog-why" flexDirection="row" flexWrap="wrap" columnGap={1}>
          <Text dimColor>Why, and other ways to set it:</Text>
          <Link href={DIALOG_README} />
        </Box>
        {fix.length > 0 && (
          <Box key="dialog-fix" flexDirection="column" marginTop={1}>
            {fix}
          </Box>
        )}
        {dialog.isAsked === true && (
          <Box key="dialog-use" marginTop={1}>
            <Text dimColor>Use now still moves it: send a message, then pick "Copy to … and continue".</Text>
          </Box>
        )}
      </Box>
      <Box position="absolute" top={0} left={2}>
        <Text bold color="warning"> ⚠ Account switching </Text>
      </Box>
    </Box>
  )
}

/** The pane's first line while Claude Code's security policy refuses every switch. */
function blockedRule(view: View): string {
  return (
    `Can't switch accounts in this session. ${blockedAdvice(view)} Workarounds in the README.`
  )
}

/**
 * Where Claude Code's own login, the one new sessions start on, is a Team or
 * Enterprise seat, as its sign-in says: those sessions can't switch, and what
 * to do about it. Nothing for a personal login.
 */
function SeatLine({ Text }: Ui, view: View) {
  const normal = view.accounts.find(a => a.slot === '')
  if (normal === undefined) return undefined
  const who = view.holders[normal.id]?.who ?? normal
  if (!isSeatPlan(who.plan)) return undefined
  return (
    <Text key="login" color="warning">
      {`Claude Code's login, account ${normal.id}, is ${planText(who.plan ?? '')}: new sessions start on it and can't switch accounts. /login with your personal (Pro or Max) account in a session on it, then restart Claude.`}
    </Text>
  )
}

/**
 * The pane: what keeps this window from switching, if anything, then the
 * rotation's settings, every account, its usage and what can be done with
 * it, Claude in Chrome in a session that has it, and the footer's settings,
 * each group in its box, and the mod's version. While Anthropic rate limits usage
 * checks, the accounts say their readings may be old.
 */
export function Pane(ui: Ui, view: View, now: number, act: Actions) {
  const { Box, Text, Button } = ui
  const paused = view.usagePausedUntil !== undefined && view.usagePausedUntil > now ? view.usagePausedUntil : undefined
  const accounts = [
    ...(paused === undefined
      ? []
      : [
          <Box key="usage-paused" marginBottom={1}>
            <Text dimColor>{`Anthropic is rate limiting usage checks, so these may be a few minutes old. Checks resume ${untilText(paused, now)}.`}</Text>
          </Box>,
        ]),
    ...view.accounts.map(a => accountRows(ui, view, a, now, act)),
    <Box key="add-row" flexDirection="row" columnGap={2}>
      <Button key="add" onPress={act.add}>+ Add an account</Button>
      {view.accounts.length > 1 && view.chromeConnecting === undefined && <Button key="rotate" onPress={act.rotate}>Rotate now</Button>}
      {needsSignIn(view).length > 1 && <Button key="pane-sign-in-all" variant="primary" onPress={act.signInAll}>Sign in all</Button>}
    </Box>,
  ]
  return (
    <Box flexDirection="column" rowGap={1}>
      {DialogBox(ui, view)}
      {view.isSwitchBlocked === true && <Text color="warning">{blockedRule(view)}</Text>}
      {SeatLine(ui, view)}
      {RotationSettings(ui, view, act)}
      {section(ui, 'accounts', 'Accounts', accounts)}
      {(view.hasChrome === true || view.chromeAccountId !== undefined || (view.chromeAccountIds?.length ?? 0) > 0) && ChromeSettings(ui, view, act)}
      {FooterSettings(ui, view, act)}
      {view.version !== undefined && (
        <Box key="version" justifyContent="flex-end">
          <Text dimColor>account-rotator {view.version}</Text>
        </Box>
      )}
    </Box>
  )
}
