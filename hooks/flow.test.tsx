import { expect, mock, test } from 'claude-code/testing'
import type { Engine, MockClock } from 'claude-code/testing'
import type { On, ProcessRunResult, SessionRateLimit, ToolCallArgs } from 'claude-code'

import { CONTINUE, CONTINUE_OWNER, DEFAULT_FOOTER, credentialFrom, keychainItem, roomColor } from './model'

const NOW = Date.parse('2026-10-12T10:00:00Z')
const HOUR = 3600_000
const HOME = '/Users/tester'
const SLOT2 = `${HOME}/.claude/accounts/2`
/** Where Claude Code keeps logins 1 and 2 on Linux. */
const FILE1 = `${HOME}/.claude/.credentials.json`
const FILE2 = `${SLOT2}/.credentials.json`

type World = {
  /** The machine: macOS has a file of its own a Linux machine lacks */
  system: 'macOS' | 'Linux'
  /** keychain item name -> stored JSON */
  keychain: Record<string, string>
  /** credentials file -> stored text, or null where it cannot be read */
  files: Record<string, string | null>
  /** Per token, the 5-hour and the week percent used, null for a window the plan does not report; and when the week resets. */
  usage: Record<string, [number | null, number | null, string?]>
  /** The mod's manifest, as its own plugin.json reads. */
  manifest?: string
  /** Per token, its Fable week's percent, as the usage endpoint's `limits` lists it. */
  fable?: Record<string, number>
  /** The session's model, as `$.session.model()` answers it. */
  model?: string
  /** The session's id, as `$.session.id()` answers it: session-1 unless a /clear or a resume started another. */
  sessionId?: string
  /** access token -> the email of the account it signs in, as the profile endpoint answers */
  owners: Record<string, string>
  /** The token a /login signs in, where the session reads its sign-in, and its plan. */
  loginToken?: string
  loginPlan?: string
  /** slot -> signed-in email */
  emails: Record<string, string>
  envSets: { name: string; value?: string }[]
  spawned: { argv: readonly string[]; env?: Record<string, string> }[]
  submitted: string[]
  /** What the session's last response reported, as `$.session.usage()` answers it. */
  limits: SessionRateLimit[]
  /** Ids of the panes open now. */
  panes: string[]
  toasts: string[]
  /** The notifications sent, as `$.ui.notify` takes them. */
  notified: string[]
  /** The session's environment beyond USER, HOME and CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG. */
  env: Record<string, string>
  /**
   * Claude Code asks before the conversation goes on as another account, as
   * CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG isn't set: by default it is, as the
   * README has it set. `version`: Claude Code's, 2.1.346 unless given.
   */
  asksAccount?: boolean
  version?: string
  /** Claude Code's settings, merged, as `$.settings.read()` answers them now. */
  settings?: Record<string, unknown>
  /** Claude Code's security policy refuses every switch, as in a session on a Team seat. */
  refuseEnv?: boolean
  /** A switch fails for a reason of its own, not the policy's. */
  envFails?: boolean
  /** Claude Code itself holds every switch back, answering why, as in a session that takes its settings from its organization. */
  holdsEnv?: boolean
  /**
   * Claude in Chrome, where the session has it: the slots of the accounts a
   * Chrome extension is signed in to, one per Chrome profile, and the slot its
   * connection was made as. `asText`: Claude Code words a call that finds no
   * browser as an ordinary result, not an error. `reconnect`: how the next
   * `/mcp reconnect` goes: refused, as Claude Code refuses a plugin's command
   * after a Stop until the person sends input, or run and failed, the server
   * left without its tools (`isGone`) until a reconnect that works.
   */
  chrome?: { extensions: string[]; as?: string; asText?: boolean; reconnect?: 'refused' | 'failed'; isGone?: boolean }
  /** The slot in use at each of the mod's calls to Claude in Chrome, the session having it or not. */
  chromeAsked: string[]
  /** The slash commands the mod ran, as typed. */
  commands: string[]
  /** Claude Code lends plugins the session's sign-in (`$.session.authorize`); false as where it has none to lend. */
  lendsSignIn?: boolean
  /** Claude Code never reads the sign-in again after a switch, so the switch never takes. */
  isCacheStuck?: boolean
  /** The usage endpoint answers 429, as Anthropic rate limits it. */
  isUsageLimited?: boolean
  /** The Retry-After header a rate-limited usage check comes back with. */
  retryAfter?: string
  /** The tokens the usage endpoint was asked about, in order. */
  usageAsked: string[]
  /** How many times the session's own sign-in was asked whom it belongs to (the profile endpoint, with its handle). */
  sessionAsks: number
  /**
   * Holds open each ask whose sign-in the session's is (the profile endpoint,
   * with its handle), read as the ask is made: `arrived` is called once one
   * waits, and it answers once `open` resolves. What the session does
   * meanwhile comes before the answer.
   */
  profileGate?: { arrived: () => void; open: Promise<void> }
  /**
   * The store itself, where a test gives one: every session of the mod shares
   * it, so the test reads what this session stored, and writes what another
   * session would meanwhile.
   */
  shared?: Record<string, unknown>
  /** Holds a read of a store key, as another process's slow disk would: the session goes on meanwhile. */
  storeGate?: (key: string) => Promise<void> | undefined
  /** Holds a setting of the slot, as Claude Code would while busy: the session goes on meanwhile. */
  envGate?: (value: string) => Promise<void> | undefined
}

/** Claude Code's words for a browser call that found no browser, as a session moved off its login gets them. */
const NO_BROWSER =
  'Browser extension is not connected: the OAuth token Claude Code is using belongs to a different claude.ai account than the one Claude Code is logged in as. ' +
  'If CLAUDE_CODE_OAUTH_TOKEN is set in your shell or CI profile, unset it (or re-mint it for this account), then run /logout and /login in Claude Code and make sure the browser extension is signed into the same claude.ai account.'

const blob = (token: string, expiresAt = NOW + 6 * HOUR, plan = 'max') =>
  JSON.stringify({
    claudeAiOauth: {
      accessToken: token,
      refreshToken: `refresh-${token}`,
      expiresAt,
      refreshTokenExpiresAt: NOW + 20 * 24 * HOUR,
      scopes: ['user:inference', 'user:profile'],
      subscriptionType: plan,
    },
  })

const ran = (exitCode: number, stdout: string): ProcessRunResult => ({
  exitCode,
  stdout,
  stderr: '',
  isStdoutTruncated: false,
  isStderrTruncated: false,
})

/** A path as the tests spell it: Claude Code on Windows hands the fs hooks `/Users/tester/x` resolved to `C:\Users\tester\x`. */
const posix = (path: string) => path.replace(/^[A-Za-z]:(?=[\\/])/, '').replaceAll('\\', '/')

/** Everything beneath the plugin: keychain or credentials files, `claude auth`, the usage API, the UI sinks. */
function world(on: On, w: World, store: Record<string, unknown>): MockClock {
  const clock = mock.clock(on, { now: NOW })
  const { shared } = w
  if (shared === undefined) mock.store(on, store)
  else {
    Object.assign(shared, structuredClone(store))
    on('store.get', async (_$, e) => {
      await w.storeGate?.(e.key)
      return { value: structuredClone(shared[e.key]) }
    })
    on('store.set', (_$, e) => {
      shared[e.key] = structuredClone(e.value)
      return { value: undefined }
    })
    on('store.delete', (_$, e) => {
      delete shared[e.key]
      return { value: undefined }
    })
    on('store.keys', () => ({ value: Object.keys(shared) }))
  }
  const env: Record<string, string> = { USER: 'tester', HOME, ...(w.asksAccount === true ? {} : { CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG: '1' }), ...w.env }
  let slot = w.env.CLAUDE_SECURESTORAGE_CONFIG_DIR ?? ''
  // The slot read back is the one last set: a switch shows in the session's environment at once.
  on('env.get', (_$, e) => ({ value: e.name === 'CLAUDE_SECURESTORAGE_CONFIG_DIR' ? slot || undefined : env[e.name] }))
  // Claude Code reads a sign-in again only just before a request, once its 30 s read has run out:
  // until then it holds the slot it read before, whatever slot the session is on.
  let held = { slot, until: 0 }
  on('env.set', async (_$, e) => {
    await w.envGate?.(e.value ?? '')
    if (w.refuseEnv) return { deny: `env (managed): ${e.name} is not for plugins outside policy to change` }
    if (w.holdsEnv) return { value: { deny: `${e.name} is held by this session's organization settings` } }
    // The mod sets the slot in use at its start, to learn whether it may switch: not a switch.
    if ((e.value ?? '') === slot) return { value: {} }
    if (w.envFails) return { deny: 'ENOSPC: no space left on device' }
    held = { slot: held.slot, until: Math.max(held.until, clock.now() + 30_000) }
    slot = e.value ?? ''
    w.envSets.push(e)
    return { value: {} }
  })
  on('turn.step', async function* (_$, e) {
    if (clock.now() >= held.until && !w.isCacheStuck) held = { slot, until: clock.now() + 30_000 }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const, usage: null }
  })
  // Claude Code keeps the normal login in the session's CLAUDE_CONFIG_DIR when one is set.
  const heldSlot = () => held.slot || w.env.CLAUDE_CONFIG_DIR || ''
  on('session.authorize', () => ({ value: w.lendsSignIn === false ? null : { handle: 'session-sign-in', kind: 'bearer' as const } }))
  on('process.run', (_$, e) => {
    const [cmd, sub, verb] = e.argv
    if (cmd === 'security') {
      const stored = w.keychain[e.argv[e.argv.length - 1] ?? '']
      return { value: stored === undefined ? ran(44, '') : ran(0, stored) }
    }
    if (cmd === 'claude' && sub === 'auth' && verb === 'status') {
      const email = w.emails[e.init?.env?.CLAUDE_SECURESTORAGE_CONFIG_DIR ?? '']
      const status = email ? { loggedIn: true, email, orgId: `org-${email}`, orgName: 'Org', subscriptionType: 'max' } : { loggedIn: false }
      return { value: ran(0, JSON.stringify(status)) }
    }
    throw new Error(`unexpected command: ${e.argv.join(' ')}`)
  })
  on('http.fetch', async (_$, e) => {
    // The session's own sign-in, by its handle: the token of the slot Claude Code holds now.
    const own = e.init?.auth === 'session-sign-in' ? credentialFrom(w.keychain[await keychainItem(heldSlot())] ?? '')?.accessToken : undefined
    const token = own ?? (e.init?.headers?.Authorization ?? '').replace('Bearer ', '')
    if (e.url === 'https://api.anthropic.com/api/oauth/profile') {
      if (e.init?.auth === 'session-sign-in') w.sessionAsks += 1
      if (own !== undefined && w.profileGate !== undefined) {
        w.profileGate.arrived()
        await w.profileGate.open
      }
      const email = w.owners[token]
      if (email === undefined) return { value: { status: 404, ok: false, headers: {}, text: '' } }
      const profile = {
        account: { uuid: `account-${email}`, email },
        organization: { uuid: `org-${email}`, name: 'Org', organization_type: 'claude_max' },
      }
      return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify(profile) } }
    }
    w.usageAsked.push(token)
    if (w.isUsageLimited) {
      const headers: Record<string, string> = w.retryAfter === undefined ? {} : { 'retry-after': w.retryAfter }
      return { value: { status: 429, ok: false, headers, text: '' } }
    }
    const usage = w.usage[token]
    if (usage === undefined) return { value: { status: 401, ok: false, headers: {}, text: '' } }
    const [five, week, weekResetsAt = '2026-10-18T03:00:00Z'] = usage
    const fable = w.fable?.[token]
    const body = {
      five_hour: five === null ? null : { utilization: five, resets_at: '2026-10-12T12:00:00Z' },
      seven_day: week === null ? null : { utilization: week, resets_at: weekResetsAt },
      ...(fable === undefined
        ? {}
        : {
            limits: [
              { kind: 'weekly_all', percent: week, resets_at: weekResetsAt, scope: null },
              { kind: 'weekly_scoped', percent: fable, resets_at: weekResetsAt, scope: { model: { id: null, display_name: 'Fable' }, surface: null } },
            ],
          }),
    }
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify(body) } }
  })
  // Claude Code keeps a /login's sign-in where the session reads its own: the slot it is on.
  on('command.run', { command: 'login' }, async () => {
    if (w.loginToken !== undefined) w.keychain[await keychainItem(slot || w.env.CLAUDE_CONFIG_DIR || '')] = blob(w.loginToken, NOW + 6 * HOUR, w.loginPlan)
    return { text: 'Login successful' }
  })
  // Claude in Chrome connects at its first call, as the slot the session is on then, until `/mcp reconnect`;
  // a browser answers only where that is an account a Chrome extension is signed in to.
  const answering = (chrome: NonNullable<World['chrome']>) => {
    chrome.as ??= slot
    return chrome.extensions.filter(x => x === chrome.as).length
  }
  const isAnswered = (chrome: NonNullable<World['chrome']>) => answering(chrome) > 0
  on('mcp.call', (_$, e) => {
    w.chromeAsked.push(slot)
    if (w.chrome === undefined || w.chrome.isGone) return { deny: `no connected MCP tool "${e.tool}" on a server named "${e.server}"` }
    const count = answering(w.chrome)
    const browsers = Array.from({ length: count }, (_, i) => ({ deviceId: `device-${i + 1}`, name: `Browser ${i + 1}`, osPlatform: 'macOS', isLocal: i === 0 }))
    // With more than one, Claude Code adds a block saying how to pick one.
    const more = count > 1 ? [{ type: 'text', text: `${count} browsers are connected. Use select_browser to pick one.` }] : []
    return { value: { content: [{ type: 'text', text: JSON.stringify(browsers) }, ...more], isError: false } }
  })
  on('tool.call', { tool: /^mcp__claude-in-chrome__/ }, (_$, e) => {
    const isListed = e.tool.endsWith('__list_connected_browsers')
    if (w.chrome !== undefined && isAnswered(w.chrome)) {
      const text = isListed ? JSON.stringify([{ deviceId: 'device-1', name: 'Browser 1' }]) : 'Tabs: none'
      return { result: [{ type: 'text', text }], text }
    }
    if (isListed) return { result: [{ type: 'text', text: '[]' }], text: '[]' }
    if (w.chrome?.asText === true) return { result: [{ type: 'text', text: NO_BROWSER }], text: NO_BROWSER }
    return { isError: true as const, result: NO_BROWSER, text: NO_BROWSER }
  })
  // /mcp is a panel: plugins get none of its words, only whether it ran.
  on('command.run', { command: 'mcp' }, (_$, e) => {
    w.commands.push(`/mcp ${e.args}`)
    if (w.chrome !== undefined && e.args === 'reconnect claude-in-chrome') {
      if (w.chrome.reconnect === 'refused') throw new Error('the session was stopped and nobody has sent input since')
      delete w.chrome.as
      w.chrome.isGone = w.chrome.reconnect === 'failed'
    }
    return {}
  })
  on('prompt.submit', (_$, e) => {
    w.submitted.push(e.text)
    return { text: e.text }
  })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  on('session.stop', (_$, e) => ({ isTurnRunning: e.isTurnRunning }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('classic.SessionStart', () => ({}))
  on('session.id', () => ({ value: w.sessionId ?? 'session-1' }))
  on('session.model', () => ({ value: w.model ?? 'claude-opus-5-5' }))
  on('session.version', () => {
    const version = w.version ?? '2.1.346'
    return { value: { version, base: version } }
  })
  on('settings.read', () => ({ value: w.settings ?? {} }))
  on('tool.check', () => ({ decision: 'allow' as const }))
  on('session.usage', () => ({ value: { startedAt: NOW, context: { window: 200_000 }, rateLimits: w.limits } }))
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  on('classic.StopFailure', () => ({}))
  on('classic.PostModelSwitch', () => ({}))
  on('ui.toast', (_$, e) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('ui.notify', (_$, e) => {
    w.notified.push(e.text)
    return { value: { isSent: true, channel: 'iterm2' } }
  })
  on('ui.open', (_$, e) => {
    if (!w.panes.includes(e.id)) w.panes.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('ui.panes', () => ({ value: w.panes.map(id => ({ id, title: id, isShown: true, isFocused: false, isPlaced: true })) }))
  on('ui.close', (_$, e) => {
    w.panes = w.panes.filter(id => id !== e.id)
    return { value: undefined }
  })
  on('fs.write', () => ({ value: undefined }))
  on('fs.exists', (_$, e) => ({ value: posix(e.path) === '/System/Library/CoreServices/SystemVersion.plist' && w.system === 'macOS' }))
  on('fs.read', (_$, e) => {
    if (w.manifest !== undefined && posix(e.path).endsWith('/.claude-plugin/plugin.json')) return { value: w.manifest }
    const text = w.files[posix(e.path)]
    if (text === null) return { deny: `EACCES: permission denied, open '${e.path}'` }
    return text === undefined ? { deny: `ENOENT: no such file or directory, open '${e.path}'` } : { value: text }
  })
  return clock
}

const fresh = (system: World['system'] = 'macOS'): World => ({
  system,
  keychain: {},
  files: {},
  usage: {},
  owners: {},
  emails: {},
  envSets: [],
  spawned: [],
  submitted: [],
  limits: [],
  panes: [],
  toasts: [],
  notified: [],
  env: {},
  chromeAsked: [],
  commands: [],
  usageAsked: [],
  sessionAsks: 0,
})
const TWO_LOGINS ={ accounts: [{ id: '1', slot: '', email: 'one@example.com' }, { id: '2', slot: SLOT2, email: 'two@example.com' }] }

/** The props of every Text drawn with a color or on one, its hover with them, in document order. */
function painted(node: unknown): Record<string, unknown>[] {
  if (typeof node !== 'object' || node === null) return []
  const { type, props, hover, children } = node as { type?: string; props?: Record<string, unknown>; hover?: unknown; children?: unknown[] }
  const isPainted = props?.color !== undefined || props?.backgroundColor !== undefined
  const own = type === 'Text' && isPainted ? [{ ...props, ...(hover === undefined ? {} : { hover }) }] : []
  return [...own, ...(children ?? []).flatMap(painted)]
}

/** The footer's one control: its glyphs, opening the pane. */
const GLYPHS = { key: 'accounts' } as const

const PANE_PROPS = {
  title: 'Claude accounts',
  isFocused: false,
  bodyColumns: 100,
  placement: 'dock',
  scroll: { offset: 0, bodyRows: 30 },
  view: {},
} as const

/** The value picked in one of the pane's rows of presses: the one marked ●, its press keyed `<key>-<value>`. */
async function pickedIn(drawing: { findAll: (query: { type: string }) => Promise<{ key: string | undefined; text: string }[]> }, key: string): Promise<string | undefined> {
  const presses = await drawing.findAll({ type: 'Button' })
  return presses.find(p => p.key?.startsWith(`${key}-`) === true && p.text.startsWith('●'))?.key?.slice(key.length + 1)
}

/** A model request, as a turn sends one: Claude Code reads the sign-in again first, once its last read has run out. */
async function request($: Engine, clock: MockClock): Promise<void> {
  const stream = $.turn.step({ turnId: 'turn-1', index: 0, model: 'claude-opus-5-5', messageCount: 1 })
  for await (const _ of stream) {
    // The chunks say nothing here.
  }
  await stream.result
  await clock.settle()
}

async function start($: Engine, clock: MockClock): Promise<void> {
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  await clock.settle()
}

test('a login with nothing in the keychain shows as needing a sign-in, with one button for it', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.usage['tok-1'] = [20, 30]
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  for (const surface of ['terminal', 'desktop'] as const) {
    const band = await $.ui.mount({
      plugin: 'account-rotator',
      surface,
      component: 'AbovePrompt',
      props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 9 }, view: {} },
    })
    expect(await band.find({ text: /account 2 \(two@example.com\) needs a sign-in \(not signed in\)/ })).toBeDefined()
    expect(await band.find({ key: 'sign-in-all' })).toBeDefined()
    await band.unmount()
  }
  expect(w.envSets).toEqual([])
})

test('moves to the login with room once the active one passes 90% of its 5-hour window', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [92, 40]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  expect(w.envSets).toEqual([{ name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: SLOT2 }])
  const footer = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'SessionMode', props: { modes: [] } })
  // Braille of what each login can serve now over bars of its week: login 1 (8% left now)
  // on standby, login 2 (90% left) in use, a line down each side of its column, its percents at the right.
  const button = await footer.find(GLYPHS)
  expect(button?.text).toBe(' ⣀│⣷│  90% \n ▅│▆│  70% ')
  // Every glyph in its room's color, the lines in the theme's dim gray.
  const [one, lineBefore, two, lineAfter, percent] = painted(button?.children[0])
  expect(one).toMatchObject({ color: roomColor(8) })
  expect(lineBefore).toMatchObject({ color: 'subtle' })
  expect(two).toMatchObject({ color: roomColor(90) })
  expect(lineAfter).toMatchObject({ color: 'subtle' })
  expect(percent).toMatchObject({ color: roomColor(90) })
  await footer.unmount()
})

test('on Linux each login is read from the credentials file in its folder, the normal one\'s in ~/.claude, even with a `security` there', async ($, on) => {
  const w = fresh('Linux')
  w.keychain['Claude Code-credentials'] = blob('stale-1')
  w.keychain[await keychainItem(SLOT2)] = blob('stale-2')
  w.files[FILE1] = blob('tok-1')
  w.files[FILE2] = blob('tok-2')
  w.usage['tok-1'] = [92, 40]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  expect(w.envSets).toEqual([{ name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: SLOT2 }])
  const footer = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'SessionMode', props: { modes: [] } })
  expect((await footer.find(GLYPHS))?.text).toBe(' ⣀│⣷│  90% \n ▅│▆│  70% ')
  await footer.unmount()
})

/** A second Claude home, as `CLAUDE_CONFIG_DIR=~/.claude-work claude` starts one. */
const WORK = `${HOME}/.claude-work`

for (const system of ['macOS', 'Linux'] as const) {
  test(`on ${system}, with CLAUDE_CONFIG_DIR set, the normal login is read from that directory, not from ~/.claude`, async ($, on) => {
    const w = fresh(system)
    w.env = { CLAUDE_CONFIG_DIR: WORK }
    w.keychain['Claude Code-credentials'] = blob('tok-home')
    w.keychain[await keychainItem(WORK)] = blob('tok-1')
    w.files[FILE1] = blob('tok-home')
    w.files[`${WORK}/.credentials.json`] = blob('tok-1')
    w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
    w.files[FILE2] = blob('tok-2')
    w.usage['tok-home'] = [92, 40]
    w.usage['tok-1'] = [20, 30]
    w.usage['tok-2'] = [10, 30]
    const clock = world(on, w, TWO_LOGINS)
    await start($, clock)
    expect(w.usageAsked).toContain('tok-1')
    expect(w.usageAsked).not.toContain('tok-home')
    expect(w.envSets).toEqual([])
  })
}

test('with CLAUDE_CONFIG_DIR set, an added account gets its slot in that directory, and `claude auth` children ask that directory\'s normal login', async ($, on) => {
  const w = fresh('Linux')
  const slot2 = `${WORK}/accounts/2`
  w.env = { CLAUDE_CONFIG_DIR: WORK }
  w.files[`${WORK}/.credentials.json`] = blob('tok-1')
  w.usage['tok-1'] = [20, 30]
  w.emails[''] = 'home@example.com'
  w.emails[WORK] = 'work@example.com'
  const shared: Record<string, unknown> = {}
  w.shared = shared
  const clock = world(on, w, { accounts: [{ id: '1', slot: '' }] })
  on('process.spawn', async function* (_$, e) {
    w.spawned.push(e)
    w.files[`${slot2}/.credentials.json`] = blob('tok-2')
    w.emails[slot2] = 'two@example.com'
    w.usage['tok-2'] = [5, 12]
    return { value: { code: 0, signal: null } }
  })
  await start($, clock)
  expect((shared.accounts as { email?: string }[])[0]?.email).toBe('work@example.com')
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  await pane.press({ key: 'add' })
  await clock.settle()
  await pane.unmount()
  expect(w.spawned.map(s => s.env?.CLAUDE_SECURESTORAGE_CONFIG_DIR)).toEqual([slot2])
  expect(shared.accounts).toEqual([
    expect.objectContaining({ id: '1', slot: '', email: 'work@example.com' }),
    expect.objectContaining({ id: '2', slot: slot2, email: 'two@example.com' }),
  ])
})

test('a sign-in that matches another login only by that login\'s stale name is adopted, and the other login takes the name of who it is signed in as', async ($, on) => {
  const w = fresh('Linux')
  const slot2 = `${WORK}/accounts/2`
  w.env = { CLAUDE_CONFIG_DIR: WORK }
  w.files[`${WORK}/.credentials.json`] = blob('tok-1')
  w.usage['tok-1'] = [20, 30]
  w.emails[WORK] = 'work@example.com'
  const shared: Record<string, unknown> = {}
  w.shared = shared
  const clock = world(on, w, { accounts: [{ id: '1', slot: '', email: 'home@example.com', orgId: 'org-home@example.com', orgName: 'Org' }] })
  on('process.spawn', async function* (_$, e) {
    w.spawned.push(e)
    w.files[`${slot2}/.credentials.json`] = blob('tok-2')
    w.emails[slot2] = 'home@example.com'
    w.usage['tok-2'] = [5, 12]
    return { value: { code: 0, signal: null } }
  })
  await start($, clock)
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  await pane.press({ key: 'add' })
  await clock.settle()
  await pane.unmount()
  expect(w.toasts.filter(t => /again/.test(t))).toEqual([])
  expect(shared.accounts).toEqual([
    expect.objectContaining({ id: '1', slot: '', email: 'work@example.com' }),
    expect.objectContaining({ id: '2', slot: slot2, email: 'home@example.com' }),
  ])
})

test('a session whose secure storage is its own CLAUDE_CONFIG_DIR, as Claude Code starts a child session, is on the normal login, not a new account', async ($, on) => {
  const w = fresh()
  w.env = { CLAUDE_CONFIG_DIR: WORK, CLAUDE_SECURESTORAGE_CONFIG_DIR: WORK }
  w.keychain[await keychainItem(WORK)] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
  const shared: Record<string, unknown> = {}
  w.shared = shared
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  expect((shared.accounts as unknown[]).length).toBe(2)
  expect(w.usageAsked).toContain('tok-1')
})

test('on Linux a login whose file is missing, holds no Claude login, cannot be read or is not JSON needs a sign-in, as Claude Code counts it', async ($, on) => {
  const slot = (id: number) => `${HOME}/.claude/accounts/${id}`
  const w = fresh('Linux')
  w.files[FILE1] = blob('tok-1')
  // Claude Code keeps MCP servers' sign-ins in the same file.
  w.files[`${slot(3)}/.credentials.json`] = JSON.stringify({ mcpOAuth: {} })
  w.files[`${slot(4)}/.credentials.json`] = null
  w.files[`${slot(5)}/.credentials.json`] = blob('tok-5').slice(0, 40)
  w.usage['tok-1'] = [20, 30]
  const more = [3, 4, 5].map(id => ({ id: String(id), slot: slot(id), email: `${id}@example.com` }))
  const clock = world(on, w, { accounts: [...TWO_LOGINS.accounts, ...more] })
  await start($, clock)
  const band = await $.ui.mount({
    plugin: 'account-rotator',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 9 }, view: {} },
  })
  const names = /account 2 \(two@example.com\), 3 \(3@example.com\), 4 \(4@example.com\), 5 \(5@example.com\) needs a sign-in \(not signed in\)\./
  expect(await band.find({ text: names })).toBeDefined()
  expect(await band.find({ key: 'sign-in-all' })).toBeDefined()
  await band.unmount()
  expect(w.envSets).toEqual([])
})

test('on Linux the band\'s Sign in reads the new login from the file the browser sign-in wrote in its slot', async ($, on) => {
  const w = fresh('Linux')
  w.files[FILE1] = blob('tok-1')
  w.usage['tok-1'] = [20, 30]
  const clock = world(on, w, TWO_LOGINS)
  on('process.spawn', async function* (_$, e) {
    w.spawned.push(e)
    yield { stream: 'stdout' as const, text: 'Opening browser to sign in…\n' }
    w.files[FILE2] = blob('tok-2')
    w.usage['tok-2'] = [5, 12]
    return { value: { code: 0, signal: null } }
  })
  await start($, clock)
  const footer = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'SessionMode', props: { modes: [] } })
  expect((await footer.find(GLYPHS))?.text).toBe('│⣷│⚠   80% \n│▆│    70% ')
  const band = await $.ui.mount({
    plugin: 'account-rotator',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 9 }, view: {} },
  })
  await band.press({ key: 'sign-in-all' })
  await clock.settle()
  await band.unmount()
  await footer.redraw()
  expect((await footer.find(GLYPHS))?.text).toBe('│⣷│⣿   80% \n│▆│▇   70% ')
  await footer.unmount()
})

test('on Linux a switch held back for a token about to refresh is made once the file holds the refreshed one', async ($, on) => {
  const w = fresh('Linux')
  w.files[FILE1] = blob('tok-1', NOW + 5 * 60_000)
  w.files[FILE2] = blob('tok-2')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  await pane.press({ key: 'rotate' })
  await clock.settle()
  await clock.advance(2 * 60_000)
  expect(w.envSets).toEqual([])
  w.files[FILE1] = blob('tok-1', NOW + 8 * HOUR)
  await clock.advance(3 * 60_000)
  expect(w.envSets).toEqual([{ name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: SLOT2 }])
  await pane.unmount()
})

test('the band\'s Sign in signs a locked login in through the browser, in its own slot', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.usage['tok-1'] = [20, 30]
  const item2 = await keychainItem(SLOT2)
  const clock = world(on, w, TWO_LOGINS)
  on('process.spawn', async function* (_$, e) {
    w.spawned.push(e)
    yield { stream: 'stdout' as const, text: 'Opening browser to sign in…\n' }
    w.keychain[item2] = blob('tok-2')
    w.usage['tok-2'] = [5, 12]
    return { value: { code: 0, signal: null } }
  })
  await start($, clock)
  const footer = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'SessionMode', props: { modes: ['auto mode'] } })
  expect((await footer.find(GLYPHS))?.text).toBe('│⣷│⚠   80% \n│▆│    70% ')
  const band = await $.ui.mount({
    plugin: 'account-rotator',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 9 }, view: {} },
  })
  await band.press({ key: 'sign-in-all' })
  await clock.settle()
  await band.unmount()
  expect(w.spawned).toEqual([
    {
      argv: ['claude', 'auth', 'login', '--claudeai', '--email', 'two@example.com'],
      env: { CLAUDE_SECURESTORAGE_CONFIG_DIR: SLOT2, CLAUDE_CONFIG_DIR: SLOT2 },
    },
  ])
  await footer.redraw()
  expect((await footer.find(GLYPHS))?.text).toBe('│⣷│⣿   80% \n│▆│▇   70% ')
  expect(await footer.find({ text: /auto mode/ })).toBeDefined()
  await footer.unmount()
})

test('with rotation disabled, a spent login or a turn that dies on the usage limit stays put, and the pane says so', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [92, 40]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, { ...TWO_LOGINS, 'rotate-to': 'off' })
  await start($, clock)
  await clock.advance(11 * 60_000)
  w.usage['tok-1'] = [100, 41]
  await $.classic.StopFailure({ error: 'rate_limit' })
  await clock.settle()
  await clock.advance(36_000)
  expect(w.envSets).toEqual([])
  expect(w.submitted).toEqual([])
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  // Move to says so.
  expect(await pickedIn(pane, 'rotate-to')).toBe('off')
  await pane.unmount()
})

test('where Claude Code\'s security policy refuses switching, as on a Team seat, the session says so at its start and once, then stops trying; a press still answers', async ($, on) => {
  const w = fresh()
  w.refuseEnv = true
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 40]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  const notice = (t: string) => /^Can't switch accounts in this session/.test(t) && /Workarounds: https:\/\/github\.com\/ivokund\/claude-account-rotator#team-and-enterprise-accounts$/.test(t)
  expect(w.toasts.filter(notice)).toHaveLength(1)
  // On the normal login, a personal sign-in there gives the next session one that can switch.
  expect(w.toasts.find(notice)).toMatch(
    /session that starts on a Team or Enterprise seat\. Fix: \/login with your personal \(Pro or Max\) account\. Quit \(in a background session, \/stop: \/exit only detaches\), then run: claude --resume session-1\./,
  )
  // The login in use runs out: no switch is tried, and what to do about it is said once.
  w.usage['tok-1'] = [95, 41]
  await clock.advance(21 * 60_000)
  w.usage['tok-1'] = [100, 41]
  await $.classic.StopFailure({ error: 'rate_limit' })
  await clock.settle()
  await clock.advance(36_000)
  expect(w.toasts.filter(notice)).toHaveLength(1)
  expect(w.toasts.filter(t => /^Account 1 is out of usage, and this session can't switch accounts\. \/login with your personal/.test(t))).toHaveLength(1)
  expect(w.submitted).toEqual([])
  const footer = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'SessionMode', props: { modes: [] } })
  expect((await footer.find({ type: 'Text', text: '⚠' }))?.props).toMatchObject({ color: 'warning' })
  await footer.press({ key: 'switch-blocked' })
  await clock.settle()
  expect(w.panes).toEqual(['claude-accounts'])
  await footer.unmount()
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  expect((await pane.find({ type: 'Text', text: /^Can't switch accounts in this session\. .*starts on a Team.* Workarounds in the README\.$/ }))?.props).toMatchObject({ color: 'warning' })
  await pane.press({ key: 'rotate' })
  await clock.settle()
  expect(w.toasts.filter(notice)).toHaveLength(2)
  expect(w.toasts.filter(t => /Something went wrong|Switched to/.test(t))).toEqual([])
  await pane.unmount()
})

test('where Claude Code holds a switch back, answering why where the security policy would refuse, the session says so the same way and shows no switch', async ($, on) => {
  const w = fresh()
  w.holdsEnv = true
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [92, 40]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  await clock.advance(36_000)
  expect(w.toasts.filter(t => /^Can't switch accounts in this session/.test(t))).toHaveLength(1)
  expect(w.toasts.filter(t => /^Switched to/.test(t))).toEqual([])
  const pane = await mountPane($)
  expect(await pane.find({ text: /^Can't switch accounts in this session/ })).toBeDefined()
  expect((await pane.find({ key: 'account-1' }))?.text).toMatch(/in use/)
  await pane.unmount()
})

test('where the policy starts refusing once the mod has moved the session to a seat, it says to start again, not to /login, which would sign in the seat', async ($, on) => {
  const w = fresh()
  w.refuseEnv = true
  w.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = SLOT2
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 40]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  const notice = w.toasts.filter(t => /^Can't switch accounts/.test(t))
  expect(notice).toHaveLength(1)
  expect(notice[0]).toMatch(
    /keeps a session on a Team or Enterprise seat once it has used it\. To move on: Quit \(in a background session, \/stop: \/exit only detaches\), then run: claude --resume session-1\. Not \/restart, which keeps this account\./,
  )
  expect(notice[0]).not.toMatch(/\/login/)
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  expect(await pane.find({ type: 'Text', text: /^Can't switch accounts in this session\..*To move on: Quit \(in a background session, \/stop.* Workarounds in the README\.$/ })).toBeDefined()
  await pane.unmount()
})

test('a window that can\'t switch, on a seat that runs out while another login has room, says once how to bring the conversation back where it can, /stop for a background session, which /exit leaves running', async ($, on) => {
  const w = fresh()
  w.refuseEnv = true
  w.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = SLOT2
  await spentTwo(w)
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  const stuck =
    "Account 2 is out of usage, and this session can't switch accounts. Quit (in a background session, /stop: /exit only detaches), then run: claude --resume session-1"
  expect(w.toasts.filter(t => t === stuck)).toHaveLength(1)
  const band = await mountBand($)
  expect((await band.find({ type: 'Text', text: `⚠ ${stuck}` }))?.props).toMatchObject({ color: 'warning' })
  await band.unmount()
  // Said once: the minute's checks and the usage checks after say no more.
  await clock.advance(21 * 60_000)
  expect(w.toasts.filter(t => t === stuck)).toHaveLength(1)
  expect(w.envSets).toEqual([])
})

test('a switch that does not take, Claude Code still sending the old login\'s sign-in minutes later, blinks meanwhile, then points the session back and marks the old login in use, and the rotation does not try it again', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [93, 40]
  w.usage['tok-2'] = [10, 30]
  w.owners = { 'tok-1': 'one@example.com', 'tok-2': 'two@example.com' }
  w.isCacheStuck = true
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  expect(w.envSets).toEqual([{ name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: SLOT2 }])
  // Responses go on reporting login 1's usage.
  w.limits = [
    { kind: 'five_hour', percentUsed: 93, resetsAt: '2026-10-12T12:00:00Z' },
    { kind: 'seven_day', percentUsed: 40, resetsAt: '2026-10-18T03:00:00Z' },
  ]
  // Minutes on, idle: no request has shown the switch, and the next would read the new sign-in, so login 2 shows in use.
  await clock.advance(3 * 60_000)
  const idle = await mountPane($)
  expect(await idle.find({ type: 'Text', text: '● in use' })).toBeDefined()
  await idle.unmount()
  expect(w.toasts.filter(t => /did not take/.test(t))).toEqual([])
  // A request goes out, and Claude Code still sends login 1's sign-in.
  await clock.advance(2 * 60_000)
  await request($, clock)
  await $.session.measure({ context: { window: 200_000 }, rateLimits: w.limits, changed: ['rateLimits'] })
  await clock.settle()
  expect(w.toasts.filter(t => /did not take: responses still use account 1/.test(t))).toHaveLength(1)
  expect(w.envSets).toEqual([
    { name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: SLOT2 },
    { name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: undefined },
  ])
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  const ends = (await pane.findAll({ text: /^(Remove|Use now|● in use)$/ })).filter(e => e.type !== 'Box')
  expect(ends.map(e => e.text)).toEqual(['● in use', 'Remove', 'Use now'])
  // Still spent, but the rotation leaves login 2 be.
  await $.session.measure({ context: { window: 200_000 }, rateLimits: w.limits, changed: ['rateLimits'] })
  await clock.advance(30 * 60_000)
  expect(w.envSets).toHaveLength(2)
  await pane.press({ key: 'use-2' })
  await clock.settle()
  expect(w.envSets).toHaveLength(3)
  await pane.unmount()
})

test('a turn that dies on the usage limit moves to the other login, then asks Claude to carry on', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [60, 40]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  expect(w.envSets).toEqual([])
  w.usage['tok-1'] = [100, 41]
  await $.classic.StopFailure({ error: 'rate_limit' })
  await clock.settle()
  expect(w.envSets).toEqual([{ name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: SLOT2 }])
  expect(w.submitted).toEqual([])
  await clock.advance(36_000)
  expect(w.submitted).toHaveLength(1)
  expect(w.submitted[0]).toMatch(/Continue where you left off/)
})

test('a turn that dies on the usage limit of a login with no 5-hour window moves on, its week counted as full, not a 5-hour window', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  // Ultra plans report a week alone.
  w.usage['tok-1'] = [null, 60]
  w.usage['tok-2'] = [null, 30]
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  expect(w.envSets).toEqual([])
  await $.classic.StopFailure({ error: 'rate_limit' })
  await clock.settle()
  expect(w.envSets).toEqual([{ name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: SLOT2 }])
  const pane = await mountPane($)
  // Its week shows spent, and no made-up 5-hour window stands beside it.
  expect((await pane.find({ key: 'account-1' }))?.text).toMatch(/5h·{10} none reportedweek▱{10} 0% left/)
  await pane.unmount()
})

test('a turn that dies on the usage limit just after a switch, sent as the login left, leaves the new login be and carries on once the switch lands', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [93, 40]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  expect(w.envSets).toEqual([{ name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: SLOT2 }])
  // Claude Code still sends login 1's cached sign-in, and login 1 runs out.
  await clock.advance(17_000)
  w.usage['tok-1'] = [100, 40]
  await $.classic.StopFailure({ error: 'rate_limit' })
  await clock.settle()
  const footer = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'SessionMode', props: { modes: [] } })
  expect((await footer.find(GLYPHS))?.text).toMatch(/ 90% \n.* 70% $/)
  await footer.unmount()
  expect(w.envSets).toHaveLength(1)
  expect(w.submitted).toEqual([])
  await clock.advance(18_000)
  expect(w.submitted).toHaveLength(1)
  expect(w.submitted[0]).toMatch(/Continue where you left off/)
})

test('where Claude Code lends plugins no sign-in, a switch is confirmed once a response reports the new login usage, and an idle session is not told it failed', async ($, on) => {
  const w = fresh()
  w.lendsSignIn = false
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [93, 40]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  // Minutes with no response: the last one is still login 1's, which says nothing of the switch.
  w.limits = [{ kind: 'five_hour', percentUsed: 93, resetsAt: '2026-10-12T12:00:00Z' }]
  await clock.advance(5 * 60_000)
  expect(w.toasts.filter(t => /has not shown/.test(t))).toEqual([])
  w.limits = [
    { kind: 'five_hour', percentUsed: 11, resetsAt: '2026-10-12T12:00:00Z' },
    { kind: 'seven_day', percentUsed: 30, resetsAt: '2026-10-18T03:00:00Z' },
  ]
  await $.session.measure({ context: { window: 200_000 }, rateLimits: w.limits, changed: ['rateLimits'] })
  await clock.settle()
  // Confirmed: the next response's usage is login 2's own again.
  w.limits = [
    { kind: 'five_hour', percentUsed: 20, resetsAt: '2026-10-12T12:00:00Z' },
    { kind: 'seven_day', percentUsed: 30, resetsAt: '2026-10-18T03:00:00Z' },
  ]
  await $.session.measure({ context: { window: 200_000 }, rateLimits: w.limits, changed: ['rateLimits'] })
  await clock.settle()
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  // Room left, as the footer counts it: login 2 has used 20% of its 5-hour window and 30% of its week.
  expect(await pane.find({ text: /^▰{8}▱{2} 80% left$/ })).toBeDefined()
  expect(await pane.find({ text: /^▰{7}▱{3} 70% left$/ })).toBeDefined()
  expect(w.toasts.filter(t => /has not shown/.test(t))).toEqual([])
  await pane.unmount()
})

test('after Use now the footer\'s in-use mark blinks and the pane says switching until Claude Code is seen sending the new account\'s sign-in, with no response needed; then the mark stays and the pane says in use', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
  w.owners = { 'tok-1': 'one@example.com', 'tok-2': 'two@example.com' }
  const clock = world(on, w, { ...TWO_LOGINS, footer: { ...DEFAULT_FOOTER, active: 'tile' } })
  await start($, clock)
  const pane = await mountPane($)
  await pane.press({ key: 'use-2' })
  await clock.settle()
  expect(slots(w)).toEqual([SLOT2])
  const footer = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'SessionMode', props: { modes: [] } })
  /** The session row's glyphs drawn on the tile, a beat on: the column marked in use. */
  const tiled = async () => {
    await clock.advance(500)
    await footer.redraw()
    return painted((await footer.find(GLYPHS))?.children[0]).filter(run => run.backgroundColor === 'subtle').length
  }
  // Claude Code still sends login 1's sign-in: login 2's tile comes and goes, its line in the pane says switching, and no toast says it switched.
  const beats = [await tiled(), await tiled(), await tiled(), await tiled()]
  expect(beats.sort()).toEqual([0, 0, 1, 1])
  expect(w.toasts.filter(t => /^Switched to/.test(t))).toEqual([])
  await pane.redraw()
  expect(await pane.find({ type: 'Text', text: '◌ switching…' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: '● in use' })).toBeUndefined()
  // 35 s on, idle: Claude Code reads the new sign-in before its next request, so the tile stays on login 2, beat after beat, and a toast says so.
  await clock.advance(33_000)
  expect([await tiled(), await tiled(), await tiled()]).toEqual([1, 1, 1])
  expect((await footer.find(GLYPHS))?.text).toBe(' ⣷▐⣷▌  90% \n ▆▐▆▌  70% ')
  await pane.redraw()
  expect(await pane.find({ type: 'Text', text: '● in use' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: '◌ switching…' })).toBeUndefined()
  expect(w.toasts.filter(t => /^Switched to/.test(t))).toEqual(['Switched to Claude account 2 (two@example.com · Org): you picked it.'])
  // The next request goes out as login 2, which confirms the switch, told once; its responses are login 2's from now on.
  await request($, clock)
  await $.session.measure({ context: { window: 200_000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 30, resetsAt: '2026-10-12T12:00:00Z' }], changed: ['rateLimits'] })
  await clock.settle()
  await footer.redraw()
  expect((await footer.find(GLYPHS))?.text).toMatch(/ 70% \n/)
  expect(w.toasts.filter(t => /^Switched to/.test(t))).toHaveLength(1)
  expect(w.toasts.filter(t => /did not take|has not shown/.test(t))).toEqual([])
  await footer.unmount()
  await pane.unmount()
})

test('a switch made while Claude is working lands with its next request 30 s on, and the mark stops blinking then', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
  w.owners = { 'tok-1': 'one@example.com', 'tok-2': 'two@example.com' }
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  await request($, clock)
  const pane = await mountPane($)
  await pane.press({ key: 'use-2' })
  await clock.settle()
  // Requests 10 s and 20 s on still go out as login 1: Claude Code read it under 30 s before.
  await clock.advance(10_000)
  await request($, clock)
  await clock.advance(10_000)
  await request($, clock)
  await clock.advance(1_000)
  await pane.redraw()
  expect(await pane.find({ type: 'Text', text: '◌ switching…' })).toBeDefined()
  // One 31 s on reads login 2's: the next check confirms it, before 35 s.
  await clock.advance(10_000)
  await request($, clock)
  await clock.advance(4_000)
  await pane.redraw()
  expect(await pane.find({ type: 'Text', text: '● in use' })).toBeDefined()
  expect(w.toasts.filter(t => /^Switched to Claude account 2/.test(t))).toHaveLength(1)
  await pane.unmount()
})

test('a second switch made before the first could land, neither taking: the session goes back to the login its requests really use, though it is not the one the second switch left', async ($, on) => {
  const { w, clock } = await threeKnown(on, [[20, 30], [10, 30], [10, 30]], world => (world.isCacheStuck = true))
  await start($, clock)
  const pane = await mountPane($)
  await pane.press({ key: 'use-2' })
  await clock.settle()
  // Ten seconds on, before login 2's sign-in was ever read, on to login 3: the switch waited on leaves login 2, which no request went out as.
  await clock.advance(10_000)
  await pane.press({ key: 'use-3' })
  await clock.settle()
  expect(slots(w)).toEqual([SLOT2, SLOT3])
  // Minutes on a request goes out, and Claude Code still sends login 1's sign-in.
  await clock.advance(5 * 60_000)
  await request($, clock)
  await $.session.measure({ context: { window: 200_000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 21, resetsAt: '2026-10-12T12:00:00Z' }], changed: ['rateLimits'] })
  await clock.settle()
  expect(w.toasts.filter(t => /did not take: responses still use account 1/.test(t))).toHaveLength(1)
  expect(w.toasts.filter(t => /has not shown/.test(t))).toEqual([])
  expect(slots(w)).toEqual([SLOT2, SLOT3, ''])
  await pane.redraw()
  expect((await pane.find({ key: 'account-1' }))?.text).toMatch(/● in use/)
  await pane.unmount()
})

test('where Claude Code lends plugins no sign-in, a late response to a request sent before the switch could land gives nothing up; one to a request sent since does', async ($, on) => {
  const { w, clock } = await unlentOnTwo(on, $)
  // A response five minutes on, to a request that went out as login 1 before the switch: its usage is login 1's, as it should be.
  w.limits = [
    { kind: 'five_hour', percentUsed: 93, resetsAt: '2026-10-12T12:00:00Z' },
    { kind: 'seven_day', percentUsed: 40, resetsAt: '2026-10-18T03:00:00Z' },
  ]
  await clock.advance(5 * 60_000)
  await $.session.measure({ context: { window: 200_000 }, rateLimits: w.limits, changed: ['rateLimits'] })
  await clock.settle()
  expect(w.toasts.filter(t => /did not take|has not shown/.test(t))).toEqual([])
  expect(slots(w)).toEqual([SLOT2])
  // A request goes out, and its response is login 1's still: the switch did not take.
  await request($, clock)
  await $.session.measure({ context: { window: 200_000 }, rateLimits: w.limits, changed: ['rateLimits'] })
  await clock.settle()
  expect(w.toasts.filter(t => /did not take: responses still use account 1/.test(t))).toHaveLength(1)
  expect(slots(w)).toEqual([SLOT2, ''])
})

test('a prompt sent while the mod is asking whose sign-in the session holds is not told its switch did not take: the answer was read before the request', async ($, on) => {
  const { w, clock } = await lentOnTwo(on, $)
  // Idle for minutes: the switch shows as made, and Claude Code still holds login 1's sign-in.
  await clock.advance(5 * 60_000)
  let arrive = () => {}
  let open = () => {}
  const arrived = new Promise<void>(resolve => (arrive = resolve))
  w.profileGate = { arrived: arrive, open: new Promise<void>(resolve => (open = resolve)) }
  // A check starts, and asks; before it is answered, the first prompt's request goes out, reading login 2's sign-in.
  await $.session.measure({ context: { window: 200_000 }, rateLimits: [], changed: ['rateLimits'] })
  await arrived
  const stream = $.turn.step({ turnId: 'turn-1', index: 0, model: 'claude-opus-5-5', messageCount: 1 })
  for await (const _ of stream) {
    // The chunks say nothing here.
  }
  await stream.result
  delete w.profileGate
  open()
  await clock.settle()
  expect(w.toasts.filter(t => /did not take|has not shown/.test(t))).toEqual([])
  expect(slots(w)).toEqual([SLOT2])
  // The next check finds login 2's sign-in.
  await clock.advance(60_000)
  const pane = await mountPane($)
  expect((await pane.find({ key: 'account-2' }))?.text).toMatch(/● in use/)
  expect(w.toasts.filter(t => /did not take|has not shown/.test(t))).toEqual([])
  await pane.unmount()
})

test('an idle session whose switch shows as made asks no more whose sign-in it holds; once a request has gone out the minute\'s check asks, and confirms the switch', async ($, on) => {
  const { w, clock } = await lentOnTwo(on, $)
  // 35 s on, with no request, the switch shows as made, and is told. Only a request makes Claude Code read the sign-in again: nothing was asked.
  await clock.advance(36_000)
  expect(w.toasts.filter(t => /^Switched to Claude account 2/.test(t))).toHaveLength(1)
  expect(w.sessionAsks).toBe(0)
  // Nine idle minutes: still nothing new to ask, and nowhere to move.
  await clock.advance(9 * 60_000)
  expect(w.sessionAsks).toBe(0)
  expect(slots(w)).toEqual([SLOT2])
  // A request goes out, as login 2: the next minute's check asks, and finds the switch made.
  await request($, clock)
  expect(w.sessionAsks).toBe(0)
  await clock.advance(60_000)
  expect(w.sessionAsks).toBe(1)
  await clock.advance(5 * 60_000)
  expect(w.sessionAsks).toBe(1)
  expect(w.toasts.filter(t => /^Switched to Claude account 2/.test(t))).toHaveLength(1)
  expect(w.toasts.filter(t => /did not take|has not shown/.test(t))).toEqual([])
})

test('a session that sent its last request before a switch could land asks while the switch settles, and no more once it shows as made', async ($, on) => {
  const { clock, w } = await lentOnTwo(on, $)
  // A request 20 s on still goes out as login 1, and the turn ends there: the checks ask until the switch shows as made, at 35 s.
  await clock.advance(20_000)
  await request($, clock)
  await clock.advance(16_000)
  const asked = w.sessionAsks
  expect(asked).toBe(3)
  // Idle from then on: that request was no test of the switch, and nothing is asked on its account.
  await clock.advance(9 * 60_000)
  expect(w.sessionAsks).toBe(asked)
  expect(slots(w)).toEqual([SLOT2])
})

/** How often the usage endpoint was asked about login 2. */
const askedOfTwo = (w: World) => w.usageAsked.filter(token => token === 'tok-2').length

/**
 * Two logins whose sign-ins the profile endpoint knows; the session starts on
 * login 1, which is spent, and the rotation moves it to login 2. No response
 * says anything yet. `set` changes the world before the session starts.
 */
async function lentOnTwo(on: Parameters<typeof world>[0], $: Engine, set: (w: World) => void = () => {}): Promise<{ w: World; clock: MockClock }> {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [93, 40]
  w.usage['tok-2'] = [10, 30]
  w.owners = { 'tok-1': 'one@example.com', 'tok-2': 'two@example.com' }
  set(w)
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  expect(slots(w)).toEqual([SLOT2])
  return { w, clock }
}

/** The same where Claude Code lends plugins no sign-in. */
const unlentOnTwo = (on: Parameters<typeof world>[0], $: Engine) => lentOnTwo(on, $, w => (w.lendsSignIn = false))

test('where Claude Code lends plugins no sign-in, an idle session whose switch shows as made asks for no usage of its own: the routine check is the next to ask', async ($, on) => {
  const { w, clock } = await unlentOnTwo(on, $)
  await clock.advance(36_000)
  const asked = askedOfTwo(w)
  // Up to the routine check at ten minutes, a reading over five minutes old and all.
  await clock.advance(9 * 60_000 + 20_000)
  expect(askedOfTwo(w)).toBe(asked)
  await clock.advance(10_000)
  expect(askedOfTwo(w)).toBe(asked + 1)
})

test('where Claude Code lends plugins no sign-in, the check that shows a switch as made asks for the new login\'s usage afresh: a response it answered meanwhile confirms the switch', async ($, on) => {
  const { w, clock } = await unlentOnTwo(on, $)
  // A request 31 s on reads login 2's sign-in, and its response reports login 2's usage, more than was read as the session opened.
  await clock.advance(31_000)
  await request($, clock)
  w.usage['tok-2'] = [20, 30]
  w.limits = [
    { kind: 'five_hour', percentUsed: 20, resetsAt: '2026-10-12T12:00:00Z' },
    { kind: 'seven_day', percentUsed: 30, resetsAt: '2026-10-18T03:00:00Z' },
  ]
  await $.session.measure({ context: { window: 200_000 }, rateLimits: w.limits, changed: ['rateLimits'] })
  await clock.settle()
  const asked = askedOfTwo(w)
  await clock.advance(5_000)
  expect(askedOfTwo(w)).toBe(asked + 1)
  // Confirmed: the next response's usage is login 2's own, with no check first.
  w.limits = [
    { kind: 'five_hour', percentUsed: 30, resetsAt: '2026-10-12T12:00:00Z' },
    { kind: 'seven_day', percentUsed: 30, resetsAt: '2026-10-18T03:00:00Z' },
  ]
  await $.session.measure({ context: { window: 200_000 }, rateLimits: w.limits, changed: ['rateLimits'] })
  await clock.settle()
  expect(askedOfTwo(w)).toBe(asked + 1)
  const pane = await mountPane($)
  expect(await pane.find({ text: /^▰{7}▱{3} 70% left$/ })).toBeDefined()
  await pane.unmount()
})

test('where Claude Code lends plugins no sign-in, a session that sent a request and then idles asks for no fresh usage on the minute, and after ten checks asks nothing at all', async ($, on) => {
  const { w, clock } = await unlentOnTwo(on, $)
  await clock.advance(36_000)
  // A request goes out; no response says whether the switch took.
  await request($, clock)
  const asked = askedOfTwo(w)
  // The minute's checks compare with the reading taken as the session opened: under five minutes old, it is not asked for again.
  await clock.advance(4 * 60_000 + 20_000)
  expect(askedOfTwo(w)).toBe(asked)
  // Ten checks on, at ten minutes, no verdict is waited for: readings grow old, and the minute's checks leave them be until the routine check.
  await clock.advance(5 * 60_000 + 14_000)
  const later = askedOfTwo(w)
  await clock.advance(5 * 60_000 + 20_000)
  expect(askedOfTwo(w)).toBe(later)
  expect(slots(w)).toEqual([SLOT2])
  // Another request, and the next minute's check waits for a verdict again: with no reading under five minutes old, it asks.
  await request($, clock)
  await clock.advance(31_000)
  expect(askedOfTwo(w)).toBe(later + 1)
})

test('a check that gets no answer as a switch should be given up is not the last: the next minute\'s check finds it did not take', async ($, on) => {
  const { w, clock } = await lentOnTwo(on, $, world => (world.isCacheStuck = true))
  const { owners } = w
  await clock.advance(36_000)
  // A request goes out, still as login 1, and the session idles.
  await request($, clock)
  await clock.advance(4 * 60_000)
  expect(w.toasts.filter(t => /did not take/.test(t))).toEqual([])
  // Five minutes after the switch the profile endpoint does not answer: nothing is given up, and nothing is taken as settled.
  w.owners = {}
  await clock.advance(30_000)
  expect(w.toasts.filter(t => /did not take|has not shown/.test(t))).toEqual([])
  // It answers again a minute later.
  w.owners = owners
  await clock.advance(60_000)
  expect(w.toasts.filter(t => /did not take: responses still use account 1/.test(t))).toHaveLength(1)
  expect(slots(w)).toEqual([SLOT2, ''])
})

test('a request that only just set out is no test of a switch yet: the minute\'s check a moment later gives nothing up, and the one after does', async ($, on) => {
  const { w, clock } = await lentOnTwo(on, $, world => (world.isCacheStuck = true))
  // Idle for minutes; the first prompt's request sets out two seconds before the minute's check.
  await clock.advance(5 * 60_000 - 2_000)
  await request($, clock)
  await clock.advance(3_000)
  expect(w.sessionAsks).toBe(1)
  expect(w.toasts.filter(t => /did not take|has not shown/.test(t))).toEqual([])
  expect(slots(w)).toEqual([SLOT2])
  // A minute on Claude Code still sends login 1's sign-in: the switch did not take.
  await clock.advance(60_000)
  expect(w.toasts.filter(t => /did not take: responses still use account 1/.test(t))).toHaveLength(1)
  expect(slots(w)).toEqual([SLOT2, ''])
})

/** A reading of a login another session took just now and stored: its 5-hour window nearly used up. */
const lowReading = (clock: MockClock) => ({
  fiveHour: { pct: 95, resetsAt: '2026-10-12T12:00:00Z' },
  sevenDay: { pct: 30, resetsAt: '2026-10-18T03:00:00Z' },
  at: clock.now(),
})

/** Three signed-in logins, with their usage, whose sign-ins the profile endpoint knows; `set` changes the world before the session starts. */
async function threeKnown(on: Parameters<typeof world>[0], usage: [number, number][], set: (w: World) => void = () => {}): Promise<{ w: World; clock: MockClock }> {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.keychain[await keychainItem(SLOT3)] = blob('tok-3')
  usage.forEach((used, i) => (w.usage[`tok-${i + 1}`] = used))
  w.owners = { 'tok-1': 'one@example.com', 'tok-2': 'two@example.com', 'tok-3': 'three@example.com' }
  set(w)
  return { w, clock: world(on, w, THREE_LOGINS) }
}

/** The session starts on login 1, which is spent, and the rotation moves it to login 2, the one with the most room; login 3 has room too. */
async function movedToTwo(on: Parameters<typeof world>[0], $: Engine, set?: (w: World) => void): Promise<{ w: World; clock: MockClock }> {
  const { w, clock } = await threeKnown(on, [[93, 40], [10, 30], [20, 30]], set)
  await start($, clock)
  expect(slots(w)).toEqual([SLOT2])
  return { w, clock }
}

test('an idle session the rotation moved to an account that then runs low moves on again, though no request confirmed the first switch, and says why', async ($, on) => {
  const { w, clock } = await movedToTwo(on, $)
  await clock.advance(36_000)
  // Other sessions use login 2 up, and the routine check reads it.
  w.usage['tok-2'] = [95, 30]
  await clock.advance(10 * 60_000)
  expect(slots(w)).toEqual([SLOT2, SLOT3])
  await clock.advance(36_000)
  expect(w.toasts.filter(t => /^Switched to Claude account 3 \(three@example\.com · Org\): account 2 has/.test(t))).toHaveLength(1)
  expect(w.toasts.filter(t => /did not take|has not shown/.test(t))).toEqual([])
})

test('where Claude Code lends plugins no sign-in, an idle session moved to an account that then runs low moves on again too', async ($, on) => {
  const { w, clock } = await movedToTwo(on, $, world => (world.lendsSignIn = false))
  await clock.advance(36_000)
  w.usage['tok-2'] = [95, 30]
  await clock.advance(10 * 60_000)
  expect(slots(w)).toEqual([SLOT2, SLOT3])
  await clock.advance(36_000)
  expect(w.toasts.filter(t => /^Switched to Claude account 3 .*: account 2 has/.test(t))).toHaveLength(1)
})

test('while a request is testing a switch the rotation leaves it be, though its account runs low; found not to take, the session goes back, and moves on from there', async ($, on) => {
  const shared: Record<string, unknown> = {}
  const { w, clock } = await movedToTwo(on, $, world => {
    world.isCacheStuck = true
    world.shared = shared
  })
  await clock.advance(36_000)
  // A request goes out, still as login 1; meanwhile other sessions use login 2 up, as the store tells every session.
  await request($, clock)
  shared['reading:2'] = lowReading(clock)
  w.usage['tok-2'] = [95, 30]
  await clock.advance(3 * 60_000)
  expect(slots(w)).toEqual([SLOT2])
  // Minutes on the switch is found not to take: back on login 1, which is spent, the session moves to login 3.
  await clock.advance(2 * 60_000)
  expect(w.toasts.filter(t => /switch to Claude account 2 did not take: responses still use account 1/.test(t))).toHaveLength(1)
  expect(slots(w)).toEqual([SLOT2, '', SLOT3])
})

test('a switch not yet shown as made is left be, though its account runs low meanwhile: once it shows as made, the idle session moves on', async ($, on) => {
  const shared: Record<string, unknown> = {}
  const { w, clock } = await threeKnown(on, [[20, 30], [10, 30], [15, 30]], world => (world.shared = shared))
  await start($, clock)
  expect(slots(w)).toEqual([])
  // Rotate now, 40 s in: off the minute's checks, so one comes 20 s into the switch.
  await clock.advance(40_000)
  const pane = await mountPane($)
  await pane.press({ key: 'rotate' })
  await clock.settle()
  expect(slots(w)).toEqual([SLOT2])
  shared['reading:2'] = lowReading(clock)
  w.usage['tok-2'] = [95, 30]
  await clock.advance(21_000)
  expect(slots(w)).toEqual([SLOT2])
  // Shown as made 35 s after the switch, with no request: the next minute's check moves on.
  await clock.advance(60_000)
  expect(slots(w)).toEqual([SLOT2, SLOT3])
  await pane.unmount()
})

test('where Claude Code lends plugins no sign-in, a switch a request tested long ago, with no verdict since, holds an idle session back no more', async ($, on) => {
  const { w, clock } = await movedToTwo(on, $, world => (world.lendsSignIn = false))
  await clock.advance(36_000)
  // A request goes out, and no response says whether the switch took.
  await request($, clock)
  w.usage['tok-2'] = [95, 30]
  await clock.advance(10 * 60_000)
  expect(slots(w)).toEqual([SLOT2, SLOT3])
})

test('an idle session moved on over a switch no request tested, the new switch not taking: it goes back to the login its requests really use', async ($, on) => {
  const shared: Record<string, unknown> = {}
  const { w, clock } = await movedToTwo(on, $, world => {
    world.isCacheStuck = true
    world.shared = shared
  })
  await clock.advance(36_000)
  shared['reading:2'] = lowReading(clock)
  w.usage['tok-2'] = [95, 30]
  await clock.advance(24_000)
  expect(slots(w)).toEqual([SLOT2, SLOT3])
  // Minutes on a request goes out, and Claude Code still sends login 1's sign-in: neither switch ever took.
  await clock.advance(36_000 + 4 * 60_000)
  await request($, clock)
  await clock.advance(24_000)
  expect(w.toasts.filter(t => /switch to Claude account 3 did not take: responses still use account 1/.test(t))).toHaveLength(1)
  expect(w.toasts.filter(t => /has not shown/.test(t))).toEqual([])
  expect(slots(w)).toEqual([SLOT2, SLOT3, ''])
})

test('where Claude Code lends plugins no sign-in, an idle session moved on over a switch no request tested, neither taking: it goes back to the login its responses still come from', async ($, on) => {
  const { w, clock } = await movedToTwo(on, $, world => (world.lendsSignIn = false))
  await clock.advance(36_000)
  w.usage['tok-2'] = [99, 30]
  await clock.advance(10 * 60_000)
  expect(slots(w)).toEqual([SLOT2, SLOT3])
  // Minutes on, the first prompt: its response reports login 1's usage, as no switch ever took.
  await clock.advance(5 * 60_000)
  await request($, clock)
  w.limits = [
    { kind: 'five_hour', percentUsed: 93, resetsAt: '2026-10-12T12:00:00Z' },
    { kind: 'seven_day', percentUsed: 40, resetsAt: '2026-10-18T03:00:00Z' },
  ]
  await $.session.measure({ context: { window: 200_000 }, rateLimits: w.limits, changed: ['rateLimits'] })
  await clock.settle()
  expect(w.toasts.filter(t => /switch to Claude account 3 did not take: responses still use account 1/.test(t))).toHaveLength(1)
  expect(w.toasts.filter(t => /has not shown/.test(t))).toEqual([])
  expect(slots(w)).toEqual([SLOT2, SLOT3, ''])
})

test('where Claude Code lends plugins no sign-in, a switch made over one a request has tested leaves the login that one moved to: not taking, the session goes back there', async ($, on) => {
  const { w, clock } = await movedToTwo(on, $, world => (world.lendsSignIn = false))
  await clock.advance(36_000)
  // A request goes out, as login 2 by now; before any response confirms it, Use now picks login 3.
  await request($, clock)
  const pane = await mountPane($)
  await pane.press({ key: 'use-3' })
  await clock.settle()
  await pane.unmount()
  expect(slots(w)).toEqual([SLOT2, SLOT3])
  // Minutes on a response still reports login 2's usage: the switch to login 3 did not take.
  await clock.advance(5 * 60_000)
  await request($, clock)
  w.limits = [
    { kind: 'five_hour', percentUsed: 10, resetsAt: '2026-10-12T12:00:00Z' },
    { kind: 'seven_day', percentUsed: 30, resetsAt: '2026-10-18T03:00:00Z' },
  ]
  await $.session.measure({ context: { window: 200_000 }, rateLimits: w.limits, changed: ['rateLimits'] })
  await clock.settle()
  expect(w.toasts.filter(t => /switch to Claude account 3 did not take: responses still use account 2/.test(t))).toHaveLength(1)
  expect(slots(w)).toEqual([SLOT2, SLOT3, SLOT2])
})

test('Connect\'s visit, made over a switch no request tested, leaves the login the session showed in use: a turn cut short just then is checked against that one', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [''] }
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
  w.owners = { 'tok-1': 'one@example.com', 'tok-2': 'two@example.com' }
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '1' })
  await start($, clock)
  // On the extension's account, the session connects with no visit; then Use now moves it to login 2, shown as made with no request.
  const pane = await mountPane($)
  await pane.press({ key: 'use-2' })
  await clock.settle()
  await clock.advance(36_000)
  await pane.unmount()
  expect(slots(w)).toEqual([SLOT2])
  // The connection drops, and a browser call finds none: Connect visits login 1.
  w.chrome.as = SLOT2
  await browse($, 'navigate')
  await clock.settle()
  expect(slots(w)).toEqual([SLOT2, ''])
  // A turn dies on a limit seconds into the visit: the login left is asked about first, then the one visited.
  w.usage['tok-2'] = [100, 30]
  await $.classic.StopFailure({ error: 'rate_limit' })
  await clock.settle()
  expect(w.usageAsked.slice(-2)).toEqual(['tok-2', 'tok-1'])
})

test('an account picked with Use now past its leave mark stays the window\'s until it hits its limit, and the pane says so; then the rotation moves on and Claude carries on', async ($, on) => {
  const { w, clock } = await threeKnown(on, [[20, 30], [95, 30], [10, 30]])
  await start($, clock)
  const pane = await mountPane($)
  await pane.press({ key: 'use-2' })
  await clock.settle()
  expect(slots(w)).toEqual([SLOT2])
  await clock.advance(36_000)
  expect(w.toasts.filter(t => /^Switched to Claude account 2 .*: you picked it\.$/.test(t))).toHaveLength(1)
  // Requests go out as login 2, and their responses show it past its mark: the pick stays all the same.
  for (const used of [95, 97, 99]) {
    await request($, clock)
    await $.session.measure({
      context: { window: 200_000 },
      rateLimits: [
        { kind: 'five_hour', percentUsed: used, resetsAt: '2026-10-12T12:00:00Z' },
        { kind: 'seven_day', percentUsed: 30, resetsAt: '2026-10-18T03:00:00Z' },
      ],
      changed: ['rateLimits'],
    })
    await clock.settle()
    await clock.advance(5 * 60_000)
  }
  expect(slots(w)).toEqual([SLOT2])
  await pane.redraw()
  expect((await pane.find({ key: 'account-2' }))?.text).toMatch(/you picked it: this window stays on it until it hits its limit/)
  // A turn that dies on login 2's limit moves on, and Claude carries on once the switch lands.
  w.usage['tok-2'] = [100, 31]
  await $.classic.StopFailure({ error: 'rate_limit' })
  await clock.settle()
  expect(slots(w)).toEqual([SLOT2, SLOT3])
  await clock.advance(36_000)
  expect(w.submitted).toEqual([expect.stringMatching(/Continue where you left off/)])
  await pane.redraw()
  expect(await pane.find({ text: /you picked it/ })).toBeUndefined()
  await pane.unmount()
})

test('an account picked with Use now with room left is the rotation\'s again once it runs low: only a pick past the mark stays', async ($, on) => {
  const { w, clock } = await threeKnown(on, [[20, 30], [50, 30], [10, 30]])
  await start($, clock)
  const pane = await mountPane($)
  await pane.press({ key: 'use-2' })
  await clock.settle()
  await clock.advance(36_000)
  await request($, clock)
  await $.session.measure({
    context: { window: 200_000 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 92, resetsAt: '2026-10-12T12:00:00Z' },
      { kind: 'seven_day', percentUsed: 30, resetsAt: '2026-10-18T03:00:00Z' },
    ],
    changed: ['rateLimits'],
  })
  await clock.settle()
  expect(slots(w)).toEqual([SLOT2, SLOT3])
  await pane.unmount()
})

test('with every account past its leave mark the window stays until its own runs out, then a turn that dies on the limit moves to the one with the most left, and Claude carries on', async ($, on) => {
  // Each past a mark: 1 and 3 their 5-hour window, 2 its week, with 0.5% of it left.
  const { w, clock } = await threeKnown(on, [[93, 40], [30, 99.5], [96, 50]])
  await start($, clock)
  await clock.advance(36_000)
  expect(slots(w)).toEqual([])
  const band = await mountBand($)
  expect((await band.find({ text: /^Every Claude account is near its limit/ }))?.text).toBeDefined()
  await band.unmount()
  // Login 1 runs out: the session moves to login 3, with 4% before its limit, not to 2, with half a percent of its week.
  w.usage['tok-1'] = [100, 41]
  await $.classic.StopFailure({ error: 'rate_limit' })
  await clock.settle()
  expect(slots(w)).toEqual([SLOT3])
  await clock.advance(36_000)
  expect(w.submitted).toEqual([expect.stringMatching(/Continue where you left off/)])
  // Past its mark on login 3 as well, it doesn't swing on to 2 before login 3 runs out too.
  await clock.advance(10 * 60_000)
  expect(slots(w)).toEqual([SLOT3])
  // Login 3 runs out: login 2's last half percent is next. Its week is the window marked full when it runs out in turn.
  w.usage['tok-3'] = [100, 51]
  await $.classic.StopFailure({ error: 'rate_limit' })
  await clock.settle()
  expect(slots(w)).toEqual([SLOT3, SLOT2])
})

test('Rotate now on an account past its mark, every other one past its own, moves to the one with the most left before its limit', async ($, on) => {
  const { w, clock } = await threeKnown(on, [[93, 40], [30, 99.5], [96, 50]])
  await start($, clock)
  const pane = await mountPane($)
  await pane.press({ key: 'rotate' })
  await clock.settle()
  expect(slots(w)).toEqual([SLOT3])
  await pane.unmount()
})

test('the pane picks when the rotation leaves an account, for every session: a week mark this account is past moves it at once', async ($, on) => {
  const shared: Record<string, unknown> = {}
  const { w, clock } = await threeKnown(on, [[20, 97], [10, 30], [30, 40]], world => (world.shared = shared))
  await start($, clock)
  await clock.advance(36_000)
  // By default a week is left with 1% left: 3% left is room to use.
  expect(slots(w)).toEqual([])
  const pane = await mountPane($)
  expect((await pane.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('leave-session-')).map(b => b.text)).toEqual(['● 10%', '○ 5%', '○ 1%'])
  expect(await pickedIn(pane, 'leave-session')).toBe('10')
  expect(await pickedIn(pane, 'leave-week')).toBe('1')
  await pane.press({ key: 'leave-week-5' })
  await clock.settle()
  expect(shared['leave-at']).toEqual({ session: 10, week: 5 })
  expect(slots(w)).toEqual([SLOT2])
  await clock.advance(36_000)
  expect(w.toasts.filter(t => /^Switched to Claude account 2 .*: account 1 has 3% of its week left\.$/.test(t))).toHaveLength(1)
  await pane.redraw()
  expect(await pickedIn(pane, 'leave-week')).toBe('5')
  await pane.press({ key: 'leave-session-1' })
  await clock.settle()
  expect(shared['leave-at']).toEqual({ session: 1, week: 5 })
  await pane.unmount()
})

test('a stored leave mark that is none of the choices is the default\'s', async ($, on) => {
  const { clock } = await threeKnown(on, [[20, 30], [10, 30], [30, 40]], w => (w.shared = { 'leave-at': { session: 50, week: 'all' } }))
  await start($, clock)
  const pane = await mountPane($)
  expect(await pickedIn(pane, 'leave-session')).toBe('10')
  expect(await pickedIn(pane, 'leave-week')).toBe('1')
  await pane.unmount()
})

test('the pane ends with the mod\'s version, as its manifest states it', async ($, on) => {
  const { clock } = await threeKnown(on, [[20, 30], [10, 30], [30, 40]], w => (w.manifest = JSON.stringify({ name: 'account-rotator', version: '9.8.7' })))
  await start($, clock)
  const pane = await mountPane($)
  expect((await pane.find({ key: 'version' }))?.text).toBe('account-rotator 9.8.7')
  await pane.unmount()
})

test('a pick made with Use now while the refresh guard holds a switch back is the switch made once it lifts: the rotation does not put its own in its place', async ($, on) => {
  const { w, clock } = await threeKnown(on, [[93, 40], [10, 30], [20, 30]], world => (world.keychain['Claude Code-credentials'] = blob('tok-1', NOW + 6 * 60_000)))
  await start($, clock)
  // Login 1 is spent, and its token refreshes within minutes: the rotation's switch to login 2 waits.
  expect(w.toasts).toContain("Switching to Claude account 2 in a few minutes, once account 1's token has refreshed.")
  expect(slots(w)).toEqual([])
  const pane = await mountPane($)
  await pane.press({ key: 'use-3' })
  await clock.settle()
  await pane.unmount()
  // Two minutes of the minute's checks, login 1 spent all along.
  await clock.advance(2 * 60_000)
  expect(slots(w)).toEqual([])
  w.keychain['Claude Code-credentials'] = blob('tok-1', NOW + 8 * HOUR)
  await clock.advance(60_000)
  expect(slots(w)).toEqual([SLOT3])
})

test('Connect\'s quiet way back, held back for a token about to refresh, is quiet still once it is made', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [''] }
  w.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = SLOT2
  // Login 1, the extension's account, refreshes its token within minutes.
  w.keychain['Claude Code-credentials'] = blob('tok-1', NOW + 6 * 60_000)
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
  w.owners = { 'tok-1': 'one@example.com', 'tok-2': 'two@example.com' }
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '1' })
  await start($, clock)
  // As it opens the session visits login 1 to connect; its way back to login 2 waits for login 1's token.
  await clock.advance(36_000)
  expect(slots(w)).toEqual([''])
  expect(w.toasts).toContain("Switching to Claude account 2 in a few minutes, once account 1's token has refreshed.")
  w.keychain['Claude Code-credentials'] = blob('tok-1', NOW + 8 * HOUR)
  await clock.advance(60_000)
  expect(slots(w)).toEqual(['', SLOT2])
  await clock.advance(36_000)
  expect(w.toasts.filter(t => /^Switched to/.test(t))).toEqual([])
})

/**
 * Three logins, login 3 low, and a Chrome extension signed in to the account
 * in `slot`; the session starts on login 1, connects Claude in Chrome as it
 * opens (`opened`: the slots that took it through), and Use now then moves it
 * to login 3, shown as made with no request.
 */
async function pickedLowThree(on: Parameters<typeof world>[0], $: Engine, chromeId: string, slot: string): Promise<{ w: World; clock: MockClock; opened: string[] }> {
  const w = fresh()
  w.chrome = { extensions: [slot] }
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.keychain[await keychainItem(SLOT3)] = blob('tok-3')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
  w.usage['tok-3'] = [95, 30]
  w.owners = { 'tok-1': 'one@example.com', 'tok-2': 'two@example.com', 'tok-3': 'three@example.com' }
  const clock = world(on, w, { ...THREE_LOGINS, 'chrome-account': chromeId })
  await start($, clock)
  await clock.advance(72_000)
  const opened = slots(w)
  const pane = await mountPane($)
  await pane.press({ key: 'use-3' })
  await clock.settle()
  await pane.unmount()
  await clock.advance(36_000)
  expect(slots(w)).toEqual([...opened, SLOT3])
  return { w, clock, opened }
}

test('Connect\'s visit from an account picked with Use now goes back to it, low as it is, and it stays the session\'s until a request', async ($, on) => {
  const { w, clock, opened } = await pickedLowThree(on, $, '1', '')
  expect(opened).toEqual([])
  // The connection has dropped: a browser call finds none, and Connect visits login 1, the extension's account.
  if (w.chrome !== undefined) w.chrome.as = SLOT3
  await browse($, 'navigate')
  await clock.settle()
  await clock.advance(36_000)
  expect(slots(w)).toEqual([SLOT3, '', SLOT3])
  await clock.advance(3 * 60_000)
  expect(slots(w)).toEqual([SLOT3, '', SLOT3])
})

test('Connect on an account picked with Use now, the extension\'s own, leaves the pick the session\'s until a request, though a browser answers there', async ($, on) => {
  const { w, clock, opened } = await pickedLowThree(on, $, '3', SLOT3)
  // The connection is one made as login 1: a browser call finds none, and Connect makes it again as login 3, where the session is.
  if (w.chrome !== undefined) w.chrome.as = ''
  const commands = w.commands.length
  await browse($, 'navigate')
  await clock.settle()
  await clock.advance(36_000)
  expect(w.commands.slice(commands)).toEqual(['/mcp reconnect claude-in-chrome'])
  expect(slots(w)).toEqual([...opened, SLOT3])
  await clock.advance(3 * 60_000)
  expect(slots(w)).toEqual([...opened, SLOT3])
})

test('a reading from before its window reset says nothing of the usage since: the footer draws it unknown, not empty, and the pane says it reset', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  // Login 2's token ran out, so it is not read now.
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2', NOW - HOUR)
  w.usage['tok-1'] = [20, 30]
  const old = { fiveHour: { pct: 97, resetsAt: '2026-10-12T09:00:00Z' }, sevenDay: { pct: 40, resetsAt: '2026-10-18T03:00:00Z' }, at: NOW - 6 * HOUR }
  const clock = world(on, w, { ...TWO_LOGINS, 'reading:2': old })
  await start($, clock)
  const footer = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'SessionMode', props: { modes: [] } })
  expect((await footer.find(GLYPHS))?.text).toMatch(/^│⣷│· +80% \n│▆│▅ +70% $/)
  await footer.unmount()
  const pane = await mountPane($)
  expect((await pane.find({ key: 'account-2' }))?.text).toMatch(/·{10} reset, not read since/)
  await pane.unmount()
})

test('a usage check Anthropic rate limits pauses every session\'s checks for 5 minutes, and the pane says so; a reading another session took lately is not asked for again', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1', NOW + 24 * HOUR)
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2', NOW + 24 * HOUR)
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
  // Another session read login 2 a minute ago.
  const lately = { fiveHour: { pct: 10, resetsAt: '2026-10-12T12:00:00Z' }, usageAt: NOW - 60_000, at: NOW - 60_000 }
  const clock = world(on, w, { ...TWO_LOGINS, 'reading:2': lately })
  await start($, clock)
  expect(w.usageAsked).toEqual(['tok-1'])
  w.isUsageLimited = true
  await clock.advance(10 * 60_000)
  // Login 1's check is turned away, and login 2's is not asked at all.
  expect(w.usageAsked).toEqual(['tok-1', 'tok-1'])
  const pane = await mountPane($)
  expect(await pane.find({ text: /^Anthropic is rate limiting usage checks, so these may be a few minutes old\. Checks resume in 5m\.$/ })).toBeDefined()
  await pane.unmount()
  w.isUsageLimited = false
  await clock.advance(10 * 60_000)
  expect(w.usageAsked).toEqual(['tok-1', 'tok-1', 'tok-1', 'tok-2'])
})

test('a rate-limited usage check whose Retry-After asks for longer pauses every session that long, up to an hour', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1', NOW + 24 * HOUR)
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2', NOW + 24 * HOUR)
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
  const lately = { fiveHour: { pct: 10, resetsAt: '2026-10-12T12:00:00Z' }, usageAt: NOW - 60_000, at: NOW - 60_000 }
  const clock = world(on, w, { ...TWO_LOGINS, 'reading:2': lately })
  await start($, clock)
  w.isUsageLimited = true
  w.retryAfter = '1800'
  await clock.advance(10 * 60_000)
  expect(w.usageAsked).toEqual(['tok-1', 'tok-1'])
  let pane = await mountPane($)
  expect(await pane.find({ text: /Checks resume in 30m\.$/ })).toBeDefined()
  await pane.unmount()
  w.isUsageLimited = false
  // Not asked again before the 30 minutes are up, where 5 would have let it.
  await clock.advance(20 * 60_000)
  expect(w.usageAsked).toEqual(['tok-1', 'tok-1'])
  await clock.advance(15 * 60_000)
  expect(w.usageAsked.length).toBeGreaterThan(2)
  // A Retry-After of a day holds the checks back an hour at most.
  w.isUsageLimited = true
  w.retryAfter = '86400'
  const asked = w.usageAsked.length
  await clock.advance(10 * 60_000)
  expect(w.usageAsked.length).toBe(asked + 1)
  pane = await mountPane($)
  const wait = /Checks resume in (\d+)m\./.exec((await pane.find({ text: /Checks resume in/ }))?.text ?? '')
  expect(Number(wait?.[1])).toBeGreaterThan(30)
  expect(Number(wait?.[1])).toBeLessThanOrEqual(60)
  await pane.unmount()
  w.isUsageLimited = false
  await clock.advance(45 * 60_000)
  expect(w.usageAsked.length).toBe(asked + 1)
  await clock.advance(20 * 60_000)
  expect(w.usageAsked.length).toBeGreaterThan(asked + 1)
})

test('one press on the footer opens the accounts pane, the next closes it', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.usage['tok-1'] = [20, 30]
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  const footer = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'SessionMode', props: { modes: [] } })
  // Switching works here: no warning beside the glyphs.
  expect(await footer.find({ key: 'switch-blocked' })).toBeUndefined()
  await footer.press(GLYPHS)
  await clock.settle()
  expect(w.panes).toEqual(['claude-accounts'])
  await footer.press(GLYPHS)
  await clock.settle()
  expect(w.panes).toEqual([])
  await footer.unmount()
})

test('under the pointer the footer names its rows and lights its glyphs on a shade, drawn swapped for the inverting control', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.usage['tok-1'] = [20, 30]
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  const footer = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'SessionMode', props: { modes: [] } })
  expect(await footer.find({ text: 'Session:' })).toBeDefined()
  expect(await footer.find({ text: 'Weekly:' })).toBeDefined()
  const [line, one] = painted((await footer.find(GLYPHS))?.children[0])
  expect(line).toMatchObject({ color: 'subtle', hover: { color: 'userMessageBackground', backgroundColor: 'inactive' } })
  expect(one).toMatchObject({ color: roomColor(80), hover: { color: 'userMessageBackground', backgroundColor: roomColor(80, true) } })
  await footer.unmount()
})

test('Rotate now moves to the login with the most room; it says switching at the right end until the move is seen to land, then in use', async ($, on) => {
  const w = fresh()
  const SLOT3 = '/Users/tester/.claude/accounts/3'
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.keychain[await keychainItem(SLOT3)] = blob('tok-3')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [60, 30]
  w.usage['tok-3'] = [40, 50]
  w.owners = { 'tok-1': 'one@example.com', 'tok-2': 'two@example.com', 'tok-3': 'three@example.com' }
  const three = { accounts: [...TWO_LOGINS.accounts, { id: '3', slot: SLOT3, email: 'three@example.com' }] }
  const clock = world(on, w, three)
  await start($, clock)
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  await pane.press({ key: 'rotate' })
  await clock.settle()
  expect(w.envSets).toEqual([{ name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: SLOT3 }])
  await pane.redraw()
  expect((await pane.find({ key: 'account-3' }))?.text).toMatch(/◌ switching…/)
  expect(await pane.find({ type: 'Text', text: '● in use' })).toBeUndefined()
  await clock.advance(35_000)
  await pane.redraw()
  expect((await pane.find({ type: 'Text', text: /^● in use$/ }))?.props).toMatchObject({ color: 'warning' })
  expect(await pane.find({ text: /switching/ })).toBeUndefined()
  // Each line ends in its use, rightmost: Remove, where a login has one, stands before it.
  const ends = (await pane.findAll({ text: /^(Remove|Use now|● in use)$/ })).filter(e => e.type !== 'Box')
  expect(ends.map(e => e.text)).toEqual(['Use now', 'Remove', 'Use now', 'Remove', '● in use'])
  await pane.unmount()
})

test('with next in list picked, Rotate now moves to the login after the one in use, not the one with the most room', async ($, on) => {
  const w = fresh()
  const SLOT3 = '/Users/tester/.claude/accounts/3'
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.keychain[await keychainItem(SLOT3)] = blob('tok-3')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [60, 30]
  w.usage['tok-3'] = [40, 50]
  const three = { accounts: [...TWO_LOGINS.accounts, { id: '3', slot: SLOT3, email: 'three@example.com' }] }
  const clock = world(on, w, three)
  await start($, clock)
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  expect(await pickedIn(pane, 'rotate-to')).toBe('reset')
  await pane.press({ key: 'rotate-to-order' })
  await clock.settle()
  await pane.redraw()
  expect(await pickedIn(pane, 'rotate-to')).toBe('order')
  await pane.press({ key: 'rotate' })
  await clock.settle()
  expect(w.envSets).toEqual([{ name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: SLOT2 }])
  await pane.unmount()
})

test('a switch held back for a token about to refresh is said once and made once, when the refresh lands', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1', NOW + 5 * 60_000)
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
  w.owners = { 'tok-1': 'one@example.com', 'tok-2': 'two@example.com' }
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  await pane.press({ key: 'rotate' })
  await clock.settle()
  await clock.advance(2 * 60_000)
  expect(w.envSets).toEqual([])
  expect(w.toasts.filter(t => /Switching to Claude account 2/.test(t))).toHaveLength(1)
  // Claude Code refreshes the token: the next try goes through, once.
  w.keychain['Claude Code-credentials'] = blob('tok-1', NOW + 8 * HOUR)
  await clock.advance(3 * 60_000)
  expect(w.envSets).toEqual([{ name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: SLOT2 }])
  // Told once the switch lands.
  await clock.advance(35_000)
  expect(w.toasts.filter(t => /Switched to Claude account 2/.test(t))).toHaveLength(1)
  await pane.unmount()
})

test('a login whose plan reports no weekly limit leaves its week blank in the footer', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, null]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  const footer = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'SessionMode', props: { modes: [] } })
  // Login 1, in use, has no week: blank below its braille, and no week percent at the right.
  expect((await footer.find(GLYPHS))?.text).toBe('│⣷│⣷   80% \n│ │▆       ')
  await footer.unmount()
})

test('with no weekly limit on any login, the footer leaves the week row out', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, null]
  w.usage['tok-2'] = [10, null]
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  const footer = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'SessionMode', props: { modes: [] } })
  expect((await footer.find(GLYPHS))?.text).toBe('│⣷│⣷   80% ')
  await footer.unmount()
})

test('the pane picks each footer row\'s style for every session, and previews it with demo values', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  const footer = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'SessionMode', props: { modes: [] } })
  expect((await footer.find(GLYPHS))?.text).toBe('│⣷│⣷   80% \n│▆│▆   70% ')
  await pane.press({ key: 'footer-session-bars' })
  await pane.press({ key: 'footer-week-none' })
  await clock.settle()
  await footer.redraw()
  // The week's glyphs are off but its percent is still on: the row keeps just that, under the other's.
  expect((await footer.find(GLYPHS))?.text).toBe('│▇│▇   80% \n│ │    70% ')
  // Kept in the store every session reads: the next sync from it keeps the picks.
  await clock.advance(61_000)
  await footer.redraw()
  expect((await footer.find(GLYPHS))?.text).toBe('│▇│▇   80% \n│ │    70% ')
  // The demo draws imitated usage (login 1: 85% now, 70% of its week; login 2: 60%, 40%), this session only.
  await pane.press({ key: 'footer-preview-demo' })
  await pane.press({ key: 'footer-week-pie' })
  await clock.settle()
  await footer.redraw()
  expect((await footer.find(GLYPHS))?.text).toBe('│▇│▅   85% \n│◕│◑   70% ')
  // Each row's percent switches off on its own; a row with no glyphs keeps just its percent.
  await pane.press({ key: 'footer-percent-week' })
  await pane.press({ key: 'footer-session-none' })
  await clock.settle()
  await footer.redraw()
  expect((await footer.find(GLYPHS))?.text).toBe('│ │    85% \n│◕│◑       ')
  // 'tile': the column in use on the theme's dim gray, padded half a cell each side, kept under the pointer.
  await pane.press({ key: 'footer-active-tile' })
  await clock.settle()
  await footer.redraw()
  expect((await footer.find(GLYPHS))?.text).toBe('▐ ▌    85% \n▐◕▌◑       ')
  const [padBefore, tiledOne, padAfter, untiled] = painted((await footer.find(GLYPHS))?.children[2])
  expect(padBefore).toMatchObject({ color: 'subtle', hover: { color: 'userMessageBackground', backgroundColor: 'subtle' } })
  expect(tiledOne).toMatchObject({ color: roomColor(70), backgroundColor: 'subtle', hover: { color: 'subtle', backgroundColor: roomColor(70, true) } })
  expect(padAfter).toMatchObject({ color: 'subtle' })
  expect(untiled).toMatchObject({ color: roomColor(40), hover: { color: 'userMessageBackground' } })
  expect(untiled?.backgroundColor).toBeUndefined()
  // 'dim the rest': no marks beside the columns, the logins not in use dimmed.
  await pane.press({ key: 'footer-active-dim' })
  await clock.settle()
  await footer.redraw()
  expect((await footer.find(GLYPHS))?.text).toBe('       85% \n ◕ ◑       ')
  const [brightOne, dimTwo] = painted((await footer.find(GLYPHS))?.children[2])
  expect(brightOne?.dimColor).toBeUndefined()
  expect(dimTwo).toMatchObject({ color: roomColor(40), dimColor: true })
  // Showing what is used fills by it, in the footer and the pane; the colors still follow the room left.
  await pane.press({ key: 'footer-fill-used' })
  await clock.settle()
  await footer.redraw()
  await pane.redraw()
  expect((await footer.find(GLYPHS))?.text).toBe('       15% \n ◔ ◑       ')
  const [usedOne, usedTwo] = painted((await footer.find(GLYPHS))?.children[2])
  expect(usedOne).toMatchObject({ color: roomColor(70) })
  expect(usedTwo).toMatchObject({ color: roomColor(40) })
  expect(await pane.find({ text: /^▰{2}▱{8} 20% used$/ })).toBeDefined()
  await pane.unmount()
  await footer.unmount()
})

test('in Terminal.app, which draws block characters from its font, the tile pads its column with whole cells', async ($, on) => {
  const w = fresh()
  w.env.TERM_PROGRAM = 'Apple_Terminal'
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, { ...TWO_LOGINS, footer: { active: 'tile' } })
  await start($, clock)
  const footer = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'SessionMode', props: { modes: [] } })
  expect((await footer.find(GLYPHS))?.text).toBe(' ⣷ ⣷   80% \n ▆ ▆   70% ')
  const [padBefore, tiled, padAfter, untiled] = painted((await footer.find(GLYPHS))?.children[0])
  expect(padBefore).toMatchObject({ backgroundColor: 'subtle', hover: { color: 'subtle' } })
  expect(tiled).toMatchObject({ color: roomColor(80), backgroundColor: 'subtle' })
  expect(padAfter).toMatchObject({ backgroundColor: 'subtle', hover: { color: 'subtle' } })
  expect(untiled).toMatchObject({ color: roomColor(90) })
  expect(untiled?.backgroundColor).toBeUndefined()
  await footer.unmount()
})

const SLOT3 = `${HOME}/.claude/accounts/3`
const THREE_LOGINS = { accounts: [...TWO_LOGINS.accounts, { id: '3', slot: SLOT3, email: 'three@example.com' }] }
/** The person types /login at the prompt. */
const LOGIN = { command: 'login', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } } as const

/** Three logins, each signed in as its own account; the session on login 3, as the mod leaves it after a switch. */
async function onThree(w: World): Promise<void> {
  w.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = SLOT3
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.keychain[await keychainItem(SLOT3)] = blob('tok-3')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
  w.usage['tok-3'] = [40, 50]
  w.owners = { 'tok-1': 'one@example.com', 'tok-2': 'two@example.com', 'tok-3': 'three@example.com' }
}

test('a /login in a session on login 3 that signs in login 2\'s account leaves 3 needing its own sign-in, and the session moves to 2', async ($, on) => {
  const w = fresh()
  await onThree(w)
  const clock = world(on, w, THREE_LOGINS)
  await start($, clock)
  expect(w.envSets).toEqual([])
  // The browser was signed in to claude.ai as login 2's account.
  w.loginToken = 'tok-2b'
  w.usage['tok-2b'] = [10, 30]
  w.owners['tok-2b'] = 'two@example.com'
  await $.command.run(LOGIN)
  await clock.settle()
  const band = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 9 }, view: {} } })
  expect(await band.find({ text: /account 3 \(three@example.com\) needs a sign-in \(signed in as account 2 now\)/ })).toBeDefined()
  await band.unmount()
  // The session moves off it, to the login the rotation picks: 2, with the most room.
  expect(w.envSets).toEqual([{ name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: SLOT2 }])
  await clock.advance(35_000)
  expect(w.toasts.filter(t => /^Switched to Claude account 2 .*: account 3 needs a sign-in\.$/.test(t))).toHaveLength(1)
  // A later check, its token run out, keeps 3 needing a sign-in: the sign-in it holds is still 2's.
  w.keychain[await keychainItem(SLOT3)] = blob('tok-2b', NOW + 30 * 60_000)
  await clock.advance(41 * 60_000)
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  expect(await pane.find({ text: /^⚠ signed in as account 2 now$/ })).toBeDefined()
  await pane.unmount()
  expect(w.envSets).toHaveLength(1)
})

test('a /login in a session on login 3 that signs in an account not on the list makes 3 that account, and says /login signs in the account the session is on', async ($, on) => {
  const w = fresh()
  await onThree(w)
  const clock = world(on, w, THREE_LOGINS)
  await start($, clock)
  w.loginToken = 'tok-x'
  w.usage['tok-x'] = [5, 10]
  w.owners['tok-x'] = 'x@example.com'
  await $.command.run(LOGIN)
  await clock.settle()
  expect(w.toasts.filter(t => /^Claude account 3 is x@example.com · Org now: a \/login in a session on account 3 signs in there, not Claude Code's login\.$/.test(t))).toHaveLength(1)
  expect(w.envSets).toEqual([])
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  expect(await pane.find({ text: 'x@example.com' })).toBeDefined()
  expect(await pane.find({ text: 'three@example.com' })).toBeUndefined()
  await pane.unmount()
})

test('a /login in a session on login 3 as its own account again, as a new token is, changes nothing', async ($, on) => {
  const w = fresh()
  await onThree(w)
  const clock = world(on, w, THREE_LOGINS)
  await start($, clock)
  w.loginToken = 'tok-3b'
  w.usage['tok-3b'] = [40, 50]
  w.owners['tok-3b'] = 'three@example.com'
  await $.command.run(LOGIN)
  await clock.settle()
  expect(w.toasts).toEqual([])
  expect(w.envSets).toEqual([])
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  expect(await pane.find({ text: /^⚠/ })).toBeUndefined()
  expect(await pane.find({ text: 'three@example.com' })).toBeDefined()
  await pane.unmount()
})

test('for a personal login the pane draws no prose above the accounts: On startup names Claude Code\'s login by its number, on any account', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2', NOW + 6 * HOUR, 'team')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
  w.owners = { 'tok-1': 'one@example.com', 'tok-2': 'two@example.com' }
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  expect((await pane.findAll({ type: 'Button' })).filter(b => b.key?.startsWith('start-on-')).map(b => b.text)).toEqual([
    "● stay on Claude Code's login, account 1",
    '○ move to an account with a fresh session',
  ])
  expect(await pane.find({ type: 'Text', text: /^Claude Code's login|New sessions start|Once the account in use/ })).toBeUndefined()
  await pane.press({ key: 'rotate' })
  await clock.settle()
  await pane.redraw()
  expect(await pickedIn(pane, 'start-on')).toBe('login')
  expect(await pane.find({ type: 'Text', text: /^Claude Code's login|\/login in this session/ })).toBeUndefined()
  await pane.unmount()
})

test('a Team seat as Claude Code\'s own login is told in the pane: new sessions start on it, and can\'t switch', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1', NOW + 6 * HOUR, 'team')
  w.usage['tok-1'] = [20, 30]
  w.owners = { 'tok-1': 'one@example.com' }
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  const line = await pane.find({ type: 'Text', text: /^Claude Code's login, account 1, is a Team seat: new sessions start on it and can't switch accounts\. \/login with your personal / })
  expect(line?.props).toMatchObject({ color: 'warning' })
  await pane.unmount()
})

test('a /login on Claude Code\'s login that signs in a Team seat on the list leaves login 1 needing its own sign-in, and the pane names the seat as Claude Code\'s login', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2', NOW + 6 * HOUR, 'team')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
  w.owners = { 'tok-1': 'one@example.com', 'tok-2': 'two@example.com' }
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  w.loginToken = 'tok-2b'
  w.loginPlan = 'team'
  w.usage['tok-2b'] = [10, 30]
  w.owners['tok-2b'] = 'two@example.com'
  await $.command.run(LOGIN)
  await clock.settle()
  expect(w.toasts.filter(t => /^Claude account 1 \(one@example.com · Org\) needs a sign-in \(signed in as account 2 now\)/.test(t))).toHaveLength(1)
  expect(w.envSets).toEqual([{ name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: SLOT2 }])
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  const line = await pane.find({ type: 'Text', text: /^Claude Code's login, account 1, is a Team seat: new sessions start on it and can't switch accounts\./ })
  expect(line?.props).toMatchObject({ color: 'warning' })
  await pane.unmount()
})

test('a view kept from the code before a hot reload, which lacks what this code added, still draws and checks', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.usage['tok-1'] = [20, 30]
  w.owners = { 'tok-1': 'one@example.com' }
  const clock = world(on, w, TWO_LOGINS)
  // A hot reload keeps the view as the version before this one wrote it, with no `holders` or `leaveAt`: the first read finds that.
  const before ={ accounts: TWO_LOGINS.accounts, readings: {}, health: {}, activeId: '1', footer: DEFAULT_FOOTER, rotateTo: 'reset', hasFontBlocks: false }
  let isKept = false
  on('state.get', async (_$, e, next) => {
    const read = await next(e)
    if (isKept || e.plugin !== 'account-rotator' || e.key !== 'view') return read
    isKept = true
    return { value: { value: before, version: read.value?.version ?? 0 } }
  })
  await start($, clock)
  const pane = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
  expect(await pickedIn(pane, 'start-on')).toBe('login')
  expect(await pickedIn(pane, 'leave-week')).toBe('1')
  await pane.unmount()
})

const BAND_PROPS = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 160, scroll: { offset: 0, bodyRows: 9 }, view: {} } as const

/**
 * A call to one of Claude in Chrome's tools, as Claude makes one: its input
 * typed loosely, as the type root lists only the MCP tools this machine has.
 */
const browse = ($: Engine, tool: string, args: Record<string, unknown> = {}) =>
  $.tool.call({ tool: `mcp__claude-in-chrome__${tool}`, ...args } as unknown as ToolCallArgs)

/** Logins 1 and 2 signed in, both with room. */
async function bothRoomy(w: World): Promise<void> {
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
}

/** What Claude reads of a browser call the mod held back: Claude Code's refusal, then the mod's words. */
const refusal = (called: { text?: string; isError?: boolean }) =>
  called.isError === true ? called.text?.replace(/^Permission to use \S+ denied by plugin account-rotator: /, '') : undefined

const HELD_AS_TWO = /^The account-rotator mod is connecting Claude in Chrome as Claude account 2 \(two@example\.com\).* End your turn now/

/** Login 1 spent and login 2 with room, both signed in. */
async function spentOne(w: World): Promise<void> {
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [92, 40]
  w.usage['tok-2'] = [10, 30]
}

/** Login 1 with room and login 2 spent, both signed in. */
async function spentTwo(w: World): Promise<void> {
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [100, 30]
}

/** A session with no person at it, as `claude -p` runs. */
async function startHeadless($: Engine, clock: MockClock): Promise<void> {
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: false })
  await clock.settle()
}

const mountPane = ($: Engine) =>
  $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'Pane', requestId: 'claude-accounts', props: PANE_PROPS })
const mountBand = ($: Engine) => $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'AbovePrompt', props: BAND_PROPS })
const slots = (w: World) => w.envSets.map(e => e.value ?? '')

test('before the rotation moves the session off Claude Code\'s login, Claude in Chrome connects there, where the extension answers, and goes on answering as the session moves', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [''] }
  w.emails = { '': 'one@example.com', [SLOT2]: 'two@example.com' }
  await spentOne(w)
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  // Asked once, on login 1, and only then moved to login 2.
  expect(w.chromeAsked).toEqual([''])
  expect(slots(w)).toEqual([SLOT2])
  const learned = /^Claude in Chrome connects as Claude account 1 \(one@example\.com[^)]*\): your Chrome extension is signed in to it\.$/
  expect(w.toasts.filter(t => learned.test(t))).toHaveLength(1)
  // On login 2 a browser call is answered, the connection still login 1's, and Claude is told nothing more.
  const called = await browse($, 'tabs_context_mcp')
  expect(called.isError).toBeUndefined()
  expect(called.context).toBeUndefined()
  // Kept in the store every session reads: the next sync from it keeps it.
  await clock.advance(61_000)
  const pane = await mountPane($)
  expect(await pane.find({ type: 'Text', text: 'Org · max · Chrome' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: 'Active Claude extension accounts from your Chrome windows:' })).toBeDefined()
  expect((await pane.find({ key: 'chrome-row-1' }))?.text).toMatch(/● in use$/)
  expect(await pane.find({ key: 'chrome-use-1' })).toBeUndefined()
  // No Chrome extension has answered as login 2: it waits behind Other accounts.
  expect(await pane.find({ key: 'chrome-row-2' })).toBeUndefined()
  expect((await pane.find({ key: 'chrome-others' }))?.text).toBe('▸ Other accounts')
  await pane.unmount()
})

test('a Chrome opened later on an account the box hasn\'t listed is a press away: Other accounts lists the rest, and Try to connect connects there and lists it, the one before with Use for Chrome', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [''] }
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 40]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '1' })
  await start($, clock)
  // As it opened: connected on login 1, where the session is, and a browser answered there.
  expect(w.chromeAsked).toEqual([''])
  const pane = await mountPane($)
  expect((await pane.find({ key: 'chrome-row-1' }))?.text).toMatch(/● in use$/)
  expect(await pane.find({ key: 'chrome-row-2' })).toBeUndefined()
  // Chrome opens in a second profile, signed in to login 2's account.
  w.chrome.extensions.push(SLOT2)
  await pane.press({ key: 'chrome-others' })
  await clock.settle()
  await pane.redraw()
  expect((await pane.find({ key: 'chrome-others' }))?.text).toBe('▾ Other accounts')
  expect((await pane.find({ key: 'chrome-try-2' }))?.text).toBe('Try to connect')
  await pane.press({ key: 'chrome-try-2' })
  await clock.settle()
  expect(slots(w)).toEqual([SLOT2])
  await clock.advance(36_000)
  expect(w.commands).toEqual(['/mcp reconnect claude-in-chrome'])
  expect(w.chromeAsked).toEqual(['', SLOT2])
  expect(w.toasts).toContain('Claude in Chrome is connected as Claude account 2 (two@example.com).')
  expect(slots(w)).toEqual([SLOT2, ''])
  // Kept in the store every session reads: both listed from now on, login 2 in use, none left behind the press.
  await clock.advance(61_000)
  await pane.redraw()
  expect((await pane.find({ key: 'chrome-row-2' }))?.text).toMatch(/● in use$/)
  expect((await pane.find({ key: 'chrome-use-1' }))?.text).toBe('Use for Chrome')
  expect(await pane.find({ key: 'chrome-others' })).toBeUndefined()
  await pane.unmount()
})

test('Try to connect as an account no Chrome answers as changes nothing: the box keeps the accounts that answered, lists none that didn\'t as active, and Claude in Chrome goes back to the one picked before', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [''] }
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 40]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '1' })
  await start($, clock)
  const pane = await mountPane($)
  await pane.press({ key: 'chrome-others' })
  await clock.settle()
  await pane.redraw()
  expect(await pane.find({ type: 'Text', text: 'No Chrome extension is known to answer as these:' })).toBeDefined()
  await pane.press({ key: 'chrome-try-2' })
  await clock.settle()
  expect(slots(w)).toEqual([SLOT2])
  await clock.advance(36_000)
  expect(w.chromeAsked).toEqual(['', SLOT2])
  expect(w.toasts).toContain(
    'No Chrome extension answers as Claude account 2 (two@example.com). Open Chrome and check its Claude extension is signed in with that email; if it is, restart Chrome and try again. ' +
      'Claude in Chrome goes back to account 1 (one@example.com).',
  )
  // Back on login 1, Claude in Chrome connects there again once the move lands.
  expect(slots(w)).toEqual([SLOT2, ''])
  await clock.advance(36_000)
  expect(w.commands).toEqual(['/mcp reconnect claude-in-chrome', '/mcp reconnect claude-in-chrome'])
  expect(w.chromeAsked).toEqual(['', SLOT2, ''])
  expect(w.toasts).toContain('Claude in Chrome is connected as Claude account 1 (one@example.com).')
  // Kept in the store every session reads: login 1 still picked, listed and in use; login 2 only behind Other accounts.
  await clock.advance(61_000)
  await pane.redraw()
  expect((await pane.find({ key: 'chrome-row-1' }))?.text).toMatch(/● in use$/)
  expect(await pane.find({ key: 'chrome-try-2' })).toBeDefined()
  await pane.press({ key: 'chrome-others' })
  await clock.settle()
  await pane.redraw()
  expect(await pane.find({ key: 'chrome-row-2' })).toBeUndefined()
  expect((await pane.find({ key: 'account-1' }))?.text).toMatch(/one@example\.com.*Chrome/)
  expect((await pane.find({ key: 'account-2' }))?.text).toMatch(/two@example\.com/)
  expect((await pane.find({ key: 'account-2' }))?.text).not.toMatch(/Chrome/)
  await pane.unmount()
})

test('Use for Chrome on a listed account whose Chrome has closed since finds no browser: the box lists it no more, Try to connect under Other accounts, and Claude in Chrome goes back to the one picked before', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: ['', SLOT2] }
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 40]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '1', 'chrome-accounts': ['1', '2'] })
  await start($, clock)
  const pane = await mountPane($)
  expect((await pane.find({ key: 'chrome-row-1' }))?.text).toMatch(/● in use$/)
  expect((await pane.find({ key: 'chrome-use-2' }))?.text).toBe('Use for Chrome')
  expect(await pane.find({ key: 'chrome-others' })).toBeUndefined()
  // The Chrome profile signed in to login 2's account closes.
  w.chrome.extensions = ['']
  await pane.press({ key: 'chrome-use-2' })
  await clock.settle()
  expect(slots(w)).toEqual([SLOT2])
  await clock.advance(36_000)
  expect(w.chromeAsked).toEqual(['', SLOT2])
  expect(w.toasts).toContain(
    'No Chrome extension answers as Claude account 2 (two@example.com). Open Chrome and check its Claude extension is signed in with that email; if it is, restart Chrome and try again. ' +
      'Claude in Chrome goes back to account 1 (one@example.com).',
  )
  expect(slots(w)).toEqual([SLOT2, ''])
  await clock.advance(36_000)
  expect(w.chromeAsked).toEqual(['', SLOT2, ''])
  // Kept in the store every session reads: login 1 picked and in use, login 2 behind Other accounts, to try again.
  await clock.advance(61_000)
  await pane.redraw()
  expect((await pane.find({ key: 'chrome-row-1' }))?.text).toMatch(/● in use$/)
  expect(await pane.find({ key: 'chrome-row-2' })).toBeUndefined()
  await pane.press({ key: 'chrome-others' })
  await clock.settle()
  await pane.redraw()
  expect((await pane.find({ key: 'chrome-try-2' }))?.text).toBe('Try to connect')
  await pane.unmount()
})

test('a window opening while the picked account\'s Chrome is closed lists that account no more, and a browser call answered there lists it in use again', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [] }
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 40]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '1', 'chrome-accounts': ['1', '2'] })
  await start($, clock)
  expect(w.chromeAsked).toEqual([''])
  // Kept in the store every session reads: login 2, not checked, still listed.
  await clock.advance(61_000)
  const pane = await mountPane($)
  expect(await pane.find({ key: 'chrome-row-1' })).toBeUndefined()
  expect((await pane.find({ key: 'chrome-use-2' }))?.text).toBe('Use for Chrome')
  expect((await pane.find({ key: 'chrome-others' }))?.text).toBe('▸ Other accounts')
  expect(
    await pane.find({
      type: 'Text',
      text: '⚠ No Chrome extension answers as account 1 (one@example.com). Open Chrome and check its Claude extension is signed in with that email; if it is, restart Chrome.',
    }),
  ).toBeDefined()
  // Chrome opens, signed in to login 1's account.
  w.chrome.extensions.push('')
  expect((await browse($, 'tabs_context_mcp')).isError).toBeUndefined()
  await clock.advance(61_000)
  await pane.redraw()
  expect((await pane.find({ key: 'chrome-row-1' }))?.text).toMatch(/● in use$/)
  expect(await pane.find({ type: 'Text', text: /^⚠/ })).toBeUndefined()
  await pane.unmount()
})

test('as a session opens it visits the extension\'s account, which has room, to connect Claude in Chrome there, and comes back; browser calls wait meanwhile', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [SLOT2] }
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [40, 30]
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '2', 'chrome-accounts': ['2'] })
  await start($, clock)
  expect(slots(w)).toEqual([SLOT2])
  // Not asked before Claude Code reads login 2's sign-in, which a call would connect as.
  expect(w.chromeAsked).toEqual([])
  const band = await mountBand($)
  expect(await band.find({ type: 'Text', text: '◌ Connecting Chrome as account 2 (two@example.com)…' })).toBeDefined()
  await band.unmount()
  // The visit is no switch: login 2's line says so, not "in use".
  const visiting = await mountPane($)
  expect(await visiting.find({ type: 'Text', text: '◌ Connecting Chrome…' })).toBeDefined()
  expect(await visiting.find({ type: 'Text', text: '● in use' })).toBeUndefined()
  // A move now would have Connect ask as another account, and its way back undo the move: none is offered.
  expect(await visiting.find({ key: 'use-1' })).toBeUndefined()
  expect(await visiting.find({ key: 'rotate' })).toBeUndefined()
  await visiting.unmount()
  // The footer's mark on login 2 blinks while the visit's sign-in is not yet seen in use.
  const footer = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'SessionMode', props: { modes: [] } })
  const lines = [(await footer.find(GLYPHS))?.text.split('\n')[0]]
  await clock.advance(500)
  await footer.redraw()
  lines.push((await footer.find(GLYPHS))?.text.split('\n')[0])
  expect(lines.sort()).toEqual([' ⣷ ⣦   60% ', ' ⣷│⣦│  60% '])
  await footer.unmount()
  expect(refusal(await browse($, 'navigate', { url: 'https://example.com' }))).toMatch(HELD_AS_TWO)
  // Asked by a plugin, not Claude: refused, with nothing to wait for.
  const asked = await $.tool.check({ tool: 'mcp__claude-in-chrome__navigate', input: { url: 'https://example.com' } })
  expect(asked.decision).toBe('deny')
  expect(asked.reason).toBe("Claude in Chrome isn't connected as Claude account 2 (two@example.com) yet: the account-rotator mod is connecting it now, in under a minute.")
  await clock.advance(36_000)
  // A first connection, nothing to reconnect; then back on login 1, which has room. No switch was told: the visit is the band's.
  expect(w.chromeAsked).toEqual([SLOT2])
  expect(w.commands).toEqual([])
  expect(slots(w)).toEqual([SLOT2, ''])
  expect(w.toasts.filter(t => /^Switched to/.test(t))).toEqual([])
  expect((await $.tool.check({ tool: 'mcp__claude-in-chrome__navigate', input: {} })).decision).toBe('allow')
  const pane = await mountPane($)
  expect((await pane.find({ key: 'chrome-row-2' }))?.text).toMatch(/● in use$/)
  await pane.unmount()
  // The connection stays login 2's on login 1.
  expect((await browse($, 'navigate', { url: 'https://example.com' })).isError).toBeUndefined()
})

test('as a session opens it leaves a spent extension account be; the first browser call waits while the mod connects there, comes back, and tells Claude to carry on', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [SLOT2] }
  await spentTwo(w)
  const spent = { fiveHour: { pct: 100, resetsAt: '2026-10-12T12:00:00Z' }, at: NOW - 60_000 }
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '2', 'chrome-accounts': ['2'], 'reading:2': spent })
  await start($, clock)
  await clock.advance(36_000)
  // A prompt sent now goes out as login 1, which has room: the window stays there.
  expect(slots(w)).toEqual([])
  expect(w.chromeAsked).toEqual([])
  // A call now would connect Claude in Chrome as login 1: it waits, and the mod visits login 2.
  const called = await browse($, 'navigate', { url: 'https://example.com' })
  expect(refusal(called)).toMatch(HELD_AS_TWO)
  await clock.settle()
  expect(slots(w)).toEqual([SLOT2])
  await clock.advance(36_000)
  // A first connection: nothing to reconnect.
  expect(w.commands).toEqual([])
  expect(w.chromeAsked).toEqual([SLOT2])
  expect(slots(w)).toEqual([SLOT2, ''])
  await clock.advance(36_000)
  expect(w.submitted).toEqual(['Claude in Chrome is connected as Claude account 2 (two@example.com). Continue where you left off.'])
  expect((await browse($, 'navigate', { url: 'https://example.com' })).isError).toBeUndefined()
})

test('as a session opens it leaves be an extension account no browser answered as last time, while one did as another; the first browser call still uses only the account picked, and finding none there, has Claude ask the person', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [''] }
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '2', 'chrome-accounts': ['1'] })
  await start($, clock)
  await clock.advance(36_000)
  expect(slots(w)).toEqual([])
  expect(w.chromeAsked).toEqual([])
  // A Chrome answers as login 1, the one in use, but login 2 is the one picked: the call waits while the mod tries there.
  expect(refusal(await browse($, 'tabs_context_mcp'))).toMatch(HELD_AS_TWO)
  await clock.settle()
  await clock.advance(36_000)
  expect(w.chromeAsked).toEqual([SLOT2])
  expect(w.toasts).toContain(
    'No Chrome extension answers as Claude account 2 (two@example.com). Open Chrome and check its Claude extension is signed in with that email; if it is, restart Chrome.',
  )
  expect(slots(w)).toEqual([SLOT2, ''])
  await clock.advance(36_000)
  expect(w.submitted).toEqual([])
  // Connected as login 2 with no browser there: Claude asks the person, who can pick login 1's Chrome instead.
  const called = await browse($, 'tabs_context_mcp')
  expect(called.context?.[0]).toMatch(/^No Chrome extension answers as Claude account 2 \(two@example\.com\).*If it is another account, they press Use for Chrome or Try to connect next to it/)
})

test('a turn that hits the usage limit while the session visits an extension account it didn\'t know was spent carries on once it is back', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [SLOT2] }
  await spentTwo(w)
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '2' })
  await start($, clock)
  await $.classic.StopFailure({ error: 'rate_limit' })
  await clock.settle()
  await clock.advance(36_000)
  expect(slots(w)).toEqual([SLOT2, ''])
  expect(w.submitted).toEqual([])
  await clock.advance(36_000)
  expect(w.submitted).toHaveLength(1)
  expect(w.submitted[0]).toMatch(/Continue where you left off/)
})

test('when the connection drops and comes back as the account in use, the next browser call has the mod reconnect it as the extension\'s account, not /login, and tell Claude to carry on once one answers', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [''] }
  w.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = SLOT2
  await spentOne(w)
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '1' })
  await start($, clock)
  // As it opened: on login 1 to connect there, spent as it is, then back on login 2.
  await clock.advance(36_000)
  expect(w.chromeAsked).toEqual([''])
  expect(slots(w)).toEqual(['', SLOT2])
  await clock.advance(36_000)
  // The connection drops and comes back as login 2, which the extension doesn't answer.
  w.chrome.as = SLOT2
  const called = await browse($, 'navigate', { url: 'https://example.com' })
  expect(called.isError).toBe(true)
  expect(called.context?.[0]).toBe(
    'Claude in Chrome connected as Claude account 1 (one@example.com) and found no browser. ' +
      "The account-rotator mod is now reconnecting it as Claude account 1 (one@example.com), the account the user's Chrome extension is signed in to, which takes under a minute. " +
      "End your turn now: you'll get a message once it's connected. Don't suggest /login: it doesn't fix this.",
  )
  await clock.settle()
  expect(slots(w)).toEqual(['', SLOT2, ''])
  const band = await mountBand($)
  expect(await band.find({ type: 'Text', text: '◌ Connecting Chrome as account 1 (one@example.com)…' })).toBeDefined()
  await band.unmount()
  await clock.advance(36_000)
  expect(w.commands).toEqual(['/mcp reconnect claude-in-chrome'])
  expect(w.chromeAsked).toEqual(['', ''])
  expect(w.toasts).toContain('Claude in Chrome is connected as Claude account 1 (one@example.com).')
  // Back on login 2, and Claude is told to carry on once that lands.
  expect(slots(w)).toEqual(['', SLOT2, '', SLOT2])
  expect(w.submitted).toEqual([])
  await clock.advance(36_000)
  expect(w.submitted).toEqual(['Claude in Chrome is connected as Claude account 1 (one@example.com). Continue where you left off.'])
  expect((await browse($, 'navigate', { url: 'https://example.com' })).isError).toBeUndefined()
  expect(w.toasts.filter(t => /Something went wrong/.test(t))).toEqual([])
})

test('a session Claude Code stops from switching, on another account than the extension\'s, can\'t connect Claude in Chrome: its browser calls are refused, and Claude and the band give the command that brings the conversation back connected', async ($, on) => {
  const w = fresh()
  // A Chrome answers as login 2 too: not the one picked, so Claude doesn't use it.
  w.chrome = { extensions: ['', SLOT2] }
  w.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = SLOT2
  w.refuseEnv = true
  await spentOne(w)
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '1', 'chrome-accounts': ['1'] })
  await start($, clock)
  const called = await browse($, 'tabs_context_mcp')
  expect(called.text).toMatch(
    /Tell the user that to use Chrome, they quit Claude Code \(in a background session, with \/stop: \/exit only detaches\) and run `claude --resume session-1` in a terminal/,
  )
  expect(w.chrome.as).toBeUndefined()
  const band = await mountBand($)
  expect(
    await band.find({
      type: 'Text',
      text: "⚠ This session can't switch to account 1 (one@example.com). Quit (in a background session, /stop: /exit only detaches), then run: claude --resume session-1",
    }),
  ).toBeDefined()
  expect(await band.find({ key: 'chrome-connect-band' })).toBeUndefined()
  await band.unmount()
  expect(w.envSets).toEqual([])
  expect(w.commands).toEqual([])
  // The box says so too, and offers no press on the extension's account.
  const pane = await mountPane($)
  expect(await pane.find({ key: 'chrome-row-1' })).toBeDefined()
  expect(await pane.find({ key: 'chrome-use-1' })).toBeUndefined()
  expect(
    await pane.find({
      type: 'Text',
      text: "⚠ This session can't switch to account 1 (one@example.com). Quit (in a background session, /stop: /exit only detaches), then run: claude --resume session-1",
    }),
  ).toBeDefined()
  await pane.unmount()
})

test('a session Claude Code stops from switching, on the extension\'s account, uses Chrome there, and its box says why the other accounts can\'t be tried here', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: ['', SLOT2] }
  w.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = SLOT2
  w.refuseEnv = true
  await bothRoomy(w)
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '2', 'chrome-accounts': ['2'] })
  await start($, clock)
  expect(w.chromeAsked).toEqual([SLOT2])
  expect((await browse($, 'tabs_context_mcp')).isError).toBeUndefined()
  const pane = await mountPane($)
  expect((await pane.find({ key: 'chrome-row-2' }))?.text).toMatch(/● in use$/)
  await pane.press({ key: 'chrome-others' })
  await clock.settle()
  await pane.redraw()
  expect(await pane.find({ key: 'chrome-row-1' })).toBeDefined()
  expect(await pane.find({ key: 'chrome-try-1' })).toBeUndefined()
  expect(
    await pane.find({
      type: 'Text',
      text: "⚠ This session can't switch accounts, so Chrome can't move to another one here. Quit (in a background session, /stop: /exit only detaches), then run: claude --resume session-1",
    }),
  ).toBeDefined()
  await pane.unmount()
})

test('with no account named for the Chrome extension, a browser call that finds no browser has Claude ask which it is; picked in the pane, Connect connects there, comes back, and tells Claude to carry on', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [''] }
  w.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = SLOT2
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 40]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  const called = await browse($, 'tabs_context_mcp')
  expect(called.context?.[0]).toMatch(/^Claude in Chrome connected as Claude account 2 \(two@example\.com\) and found no browser\. .* Ask the user to press Use for Chrome or Try to connect next to it under Chrome in the Claude accounts panel/)
  const band = await mountBand($)
  expect(await band.find({ type: 'Text', text: '⚠ Claude in Chrome: which account is your Chrome extension signed in to?' })).toBeDefined()
  await band.press({ key: 'chrome-pick' })
  await clock.settle()
  expect(w.panes).toEqual(['claude-accounts'])
  await band.unmount()
  const pane = await mountPane($)
  expect(await pane.find({ type: 'Text', text: 'No Chrome extension found yet. Which account is yours signed in to?' })).toBeDefined()
  expect(await pane.find({ key: 'chrome-try-2' })).toBeDefined()
  await pane.press({ key: 'chrome-try-1' })
  await clock.settle()
  expect(slots(w)).toEqual([''])
  await clock.advance(36_000)
  await pane.redraw()
  expect((await pane.find({ key: 'chrome-row-1' }))?.text).toMatch(/● in use$/)
  expect(await pane.find({ key: 'chrome-row-2' })).toBeUndefined()
  await pane.unmount()
  // Back on login 2, where the session was; Claude is told once that lands.
  expect(slots(w)).toEqual(['', SLOT2])
  await clock.advance(36_000)
  expect(w.submitted).toEqual(['Claude in Chrome is connected as Claude account 1 (one@example.com). Continue where you left off.'])
})

test('a Connect that finds no browser says to check Chrome and its extension\'s email, and a call that finds none then asks the person instead of connecting again', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: ['a browser signed in elsewhere'] }
  w.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = SLOT2
  await spentOne(w)
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '1' })
  await start($, clock)
  // As it opened: no browser as login 1, quietly, and back on login 2.
  await clock.advance(36_000)
  expect(w.chromeAsked).toEqual([''])
  expect(slots(w)).toEqual(['', SLOT2])
  expect(w.toasts.filter(t => /Chrome extension answers/.test(t))).toEqual([])
  const called = await browse($, 'tabs_context_mcp')
  expect(called.context?.[0]).toMatch(
    /^No Chrome extension answers as Claude account 1 \(one@example\.com\).*Ask the user to open Chrome and check the email its Claude extension is signed in with\..*press Connect above the prompt/,
  )
  await clock.settle()
  expect(slots(w)).toEqual(['', SLOT2])
  const band = await mountBand($)
  const noBrowser = '⚠ No Chrome extension answers as account 1 (one@example.com). Open Chrome and check its Claude extension is signed in with that email; if it is, restart Chrome.'
  expect(await band.find({ type: 'Text', text: noBrowser })).toBeDefined()
  await band.press({ key: 'chrome-connect-band' })
  await clock.settle()
  await band.unmount()
  await clock.advance(36_000)
  expect(w.commands).toEqual(['/mcp reconnect claude-in-chrome'])
  expect(w.toasts).toContain('No Chrome extension answers as Claude account 1 (one@example.com). Open Chrome and check its Claude extension is signed in with that email; if it is, restart Chrome.')
  expect(slots(w)).toEqual(['', SLOT2, '', SLOT2])
  await clock.advance(36_000)
  expect(w.submitted).toEqual([])
})

test('a browser answering as another account than the one picked for the extension lists that account in use, and leaves the pick as it is', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [''] }
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 40]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '2' })
  // With no person at it, the session doesn't connect as it opens: the first browser call connects as login 1.
  await startHeadless($, clock)
  expect(w.envSets).toEqual([])
  expect((await browse($, 'tabs_context_mcp')).isError).toBeUndefined()
  await clock.advance(61_000)
  const pane = await mountPane($)
  expect((await pane.find({ key: 'chrome-row-1' }))?.text).toMatch(/● in use$/)
  // Login 2, picked but never answered as, isn't listed as active: it waits behind Other accounts.
  expect(await pane.find({ key: 'chrome-row-2' })).toBeUndefined()
  expect((await pane.find({ key: 'chrome-others' }))?.text).toBe('▸ Other accounts')
  // Still the account new sessions connect as.
  expect(await pane.find({ type: 'Text', text: 'Chrome' })).toBeDefined()
  await pane.unmount()
})

test('a guess at Claude Code\'s login that finds no browser leaves the extension\'s account to be picked, and is not tried again', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [SLOT2] }
  await spentOne(w)
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  expect(w.chromeAsked).toEqual([''])
  expect(w.toasts.filter(t => /^Claude in Chrome connects as/.test(t))).toEqual([])
  const pane = await mountPane($)
  expect(await pane.find({ type: 'Text', text: 'No Chrome extension found yet. Which account is yours signed in to?' })).toBeDefined()
  // Back on login 1 and off it again: no second guess.
  await pane.press({ key: 'use-1' })
  await clock.settle()
  await clock.advance(36_000)
  await pane.press({ key: 'use-2' })
  await clock.settle()
  expect(w.envSets).toHaveLength(3)
  expect(w.chromeAsked).toEqual([''])
  await pane.unmount()
})

test('a session that a guess at Claude Code\'s login found no browser for before does not guess it again', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [SLOT2] }
  await spentOne(w)
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-miss': '1' })
  await start($, clock)
  expect(slots(w)).toEqual([SLOT2])
  expect(w.chromeAsked).toEqual([])
})

test('a session without Claude in Chrome is asked once, and its pane has no Chrome box', async ($, on) => {
  const w = fresh()
  await spentOne(w)
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  expect(w.chromeAsked).toEqual([''])
  const pane = await mountPane($)
  await pane.press({ key: 'use-1' })
  await clock.settle()
  await clock.advance(36_000)
  await pane.press({ key: 'use-2' })
  await clock.settle()
  expect(w.envSets).toHaveLength(3)
  expect(w.chromeAsked).toEqual([''])
  await pane.redraw()
  expect(await pane.find({ key: 'chrome-row-1' })).toBeUndefined()
  expect(await pane.find({ text: /Chrome/ })).toBeUndefined()
  await pane.unmount()
})

test('a sign-in Claude Code ends with no result, as it does after Cancel, ends as not finished and offers Sign in again', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.usage['tok-1'] = [20, 30]
  const clock = world(on, w, TWO_LOGINS)
  // After Cancel's return(), Claude Code fulfills the spawn's result with undefined; the kit rejects it instead.
  on('process.spawn', async function* () {
    yield { stream: 'stdout' as const, text: 'Opening browser to sign in…\n' }
    return { value: undefined as never }
  })
  await start($, clock)
  const band = await $.ui.mount({
    plugin: 'account-rotator',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 9 }, view: {} },
  })
  await band.press({ key: 'sign-in-all' })
  await clock.settle()
  expect(w.toasts.at(-1)).toBe('Sign-in for Claude account 2 did not finish.')
  await band.redraw()
  expect(await band.find({ key: 'cancel-sign-in' })).toBeUndefined()
  expect(await band.find({ key: 'sign-in-all' })).toBeDefined()
  await band.unmount()
})

test('a dropped connection that Claude Code reports as an ordinary result, not an error, has the mod reconnect it all the same', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [''], asText: true }
  w.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = SLOT2
  await spentOne(w)
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '1' })
  await start($, clock)
  await clock.advance(36_000)
  await clock.advance(36_000)
  expect(slots(w)).toEqual(['', SLOT2])
  w.chrome.as = SLOT2
  const called = await browse($, 'tabs_context_mcp', { createIfEmpty: true })
  expect(called.isError).toBeUndefined()
  expect(called.context?.[0]).toMatch(/^Claude in Chrome connected as Claude account 1 \(one@example\.com\) and found no browser\. The account-rotator mod is now reconnecting it/)
  await clock.settle()
  await clock.advance(36_000)
  expect(w.commands).toEqual(['/mcp reconnect claude-in-chrome'])
  expect(w.toasts).toContain('Claude in Chrome is connected as Claude account 1 (one@example.com).')
  expect(slots(w)).toEqual(['', SLOT2, '', SLOT2])
})

test('list_connected_browsers listing none counts as a dropped connection, and has the mod reconnect it', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [''] }
  w.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = SLOT2
  await spentOne(w)
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '1' })
  await start($, clock)
  await clock.advance(36_000)
  await clock.advance(36_000)
  w.chrome.as = SLOT2
  const called = await browse($, 'list_connected_browsers')
  expect(called.text).toBe('[]')
  expect(called.context?.[0]).toMatch(/The account-rotator mod is now reconnecting it/)
  await clock.settle()
  await clock.advance(36_000)
  expect(w.commands).toEqual(['/mcp reconnect claude-in-chrome'])
  // Once connected, a list with a browser in it is no drop.
  expect((await browse($, 'list_connected_browsers')).context).toBeUndefined()
})

test('a window on another account than the extension\'s holds its first browser call, though a Chrome answers there, connects Claude in Chrome as the extension\'s account, and tells Claude to carry on', async ($, on) => {
  const w = fresh()
  // Two Chrome profiles: one signed in to each account.
  w.chrome = { extensions: ['', SLOT2] }
  await bothRoomy(w)
  // No browser answered as login 2 last time: the window doesn't visit it as it opens.
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '2', 'chrome-accounts': ['1'] })
  await start($, clock)
  await clock.advance(36_000)
  expect(w.chromeAsked).toEqual([])
  const called = await browse($, 'navigate', { url: 'https://example.com' })
  expect(refusal(called)).toMatch(HELD_AS_TWO)
  await clock.settle()
  expect(slots(w)).toEqual([SLOT2])
  await clock.advance(36_000)
  // A first connection, made as login 2: login 1's Chrome was never reached.
  expect(w.chromeAsked).toEqual([SLOT2])
  expect(w.chrome.as).toBe(SLOT2)
  expect(w.commands).toEqual([])
  expect(slots(w)).toEqual([SLOT2, ''])
  await clock.advance(36_000)
  expect(w.submitted).toEqual(['Claude in Chrome is connected as Claude account 2 (two@example.com). Continue where you left off.'])
  const after = await browse($, 'navigate', { url: 'https://example.com' })
  expect(after.isError).toBeUndefined()
})

test('a browser call made as a window opens waits for the window\'s own Connect, which still ends on the account the session starts on', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [30, 40, LATER_WEEK], '2': [20, 30, LATER_WEEK], '3': [0, 20, SOON] })
  w.chrome = { extensions: ['', SLOT2] }
  const clock = world(on, w, { ...store, 'start-on': 'fresh', 'chrome-account': '2', 'chrome-accounts': ['1', '2'] })
  // Claude's first browser call comes while the window still checks its accounts.
  const opening = $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const called = await browse($, 'navigate', { url: 'https://example.com' })
  await opening
  await clock.settle()
  expect(refusal(called)).toMatch(HELD_AS_TWO)
  expect(slots(w)).toEqual([SLOT2])
  await clock.advance(36_000)
  await clock.advance(36_000)
  expect(w.chromeAsked).toEqual([SLOT2])
  expect(slots(w)).toEqual([SLOT2, SLOT3])
  expect(w.submitted).toEqual(['Claude in Chrome is connected as Claude account 2 (two@example.com). Continue where you left off.'])
})

test('a reconnect Claude Code doesn\'t run, as after Esc, claims no account: Claude in Chrome stays unclaimed, nothing tells Claude to carry on, and the next browser call connects it', async ($, on) => {
  const w = fresh()
  w.shared = {}
  w.chrome = { extensions: ['', SLOT2] }
  await bothRoomy(w)
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '1', 'chrome-accounts': ['1', '2'] })
  await start($, clock)
  // As it opened: connected on login 1, where the session is.
  expect(w.chromeAsked).toEqual([''])
  const pane = await mountPane($)
  w.chrome.reconnect = 'refused'
  await pane.press({ key: 'chrome-use-2' })
  await clock.settle()
  expect(slots(w)).toEqual([SLOT2])
  // While it is tried, a browser call is told the account being tried.
  expect(refusal(await browse($, 'navigate'))).toMatch(HELD_AS_TWO)
  await clock.advance(36_000)
  // Claude Code refused the reconnect: nothing was asked over the connection before, and nothing claimed.
  expect(w.commands).toEqual(['/mcp reconnect claude-in-chrome'])
  expect(w.chromeAsked).toEqual([''])
  expect(w.toasts.filter(t => /is connected as/.test(t))).toEqual([])
  expect(w.toasts).toContain(
    "Claude in Chrome didn't connect as Claude account 2 (two@example.com): Claude Code didn't run its reconnect, as after you press Esc. Try again.",
  )
  expect(slots(w)).toEqual([SLOT2, ''])
  await clock.advance(36_000)
  expect(w.submitted).toEqual([])
  await clock.advance(61_000)
  await pane.redraw()
  expect((await pane.find({ key: 'chrome-row-1' }))?.text).not.toMatch(/in use/)
  expect((await pane.find({ key: 'chrome-row-2' }))?.text).not.toMatch(/in use/)
  await pane.unmount()
  // Login 1 is still the extension's account, in every session.
  expect(w.shared['chrome-account']).toBe('1')
  // The person sends a message, and Claude's next browser call is held while Claude in Chrome connects as login 1 again.
  w.chrome.reconnect = undefined
  const called = await browse($, 'navigate', { url: 'https://example.com' })
  expect(refusal(called)).toMatch(/^The account-rotator mod is connecting Claude in Chrome as Claude account 1 \(one@example\.com\)/)
  await clock.settle()
  await clock.advance(36_000)
  expect(w.commands).toEqual(['/mcp reconnect claude-in-chrome', '/mcp reconnect claude-in-chrome'])
  expect(w.chromeAsked).toEqual(['', ''])
  expect(w.submitted).toEqual(['Claude in Chrome is connected as Claude account 1 (one@example.com). Continue where you left off.'])
})

test('a reconnect that runs and fails says so and tells Claude nothing; Claude in Chrome is tried once more in the turn, then Claude asks the person, and the next turn tries again', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [''] }
  await bothRoomy(w)
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '1', 'chrome-accounts': ['1'] })
  await start($, clock)
  expect(w.chromeAsked).toEqual([''])
  // Chrome closes, and its connection with it; the reconnect that follows fails.
  w.chrome.extensions = []
  w.chrome.reconnect = 'failed'
  const first = await browse($, 'navigate')
  expect(first.context?.[0]).toMatch(/The account-rotator mod is now reconnecting it/)
  await clock.settle()
  await clock.advance(36_000)
  expect(w.commands).toHaveLength(1)
  expect(w.toasts).toContain("Claude in Chrome didn't answer as Claude account 1 (one@example.com). Press Connect to try again.")
  expect(w.toasts.filter(t => /is connected as/.test(t))).toEqual([])
  await clock.advance(36_000)
  expect(w.submitted).toEqual([])
  const pane = await mountPane($)
  expect((await pane.find({ key: 'chrome-row-1' }))?.text).not.toMatch(/in use/)
  await pane.unmount()
  // Not known to be connected as login 1 now: the next call is held, and Connect runs once more.
  const second = await browse($, 'navigate')
  expect(refusal(second)).toMatch(/^The account-rotator mod is connecting Claude in Chrome as Claude account 1/)
  await clock.settle()
  await clock.advance(36_000)
  expect(w.commands).toHaveLength(2)
  // Within the same turn, no third visit: Claude asks the person, and the band offers Connect.
  const third = await browse($, 'navigate')
  expect(refusal(third)).toMatch(/^Claude in Chrome isn't connected as Claude account 1 \(one@example\.com\).*Ask the user to press Connect above the prompt/)
  await clock.settle()
  await clock.advance(36_000)
  expect(w.commands).toHaveLength(2)
  const band = await mountBand($)
  expect(await band.find({ key: 'chrome-connect-band' })).toBeDefined()
  await band.unmount()
  // A turn the mod's own prompt starts is no new try: nobody is at the session to see it fail again.
  await $.turn.start({ text: CONTINUE, turnId: 'turn-continue' })
  expect(refusal(await browse($, 'navigate'))).toMatch(/^Claude in Chrome isn't connected as Claude account 1/)
  await clock.settle()
  await clock.advance(36_000)
  expect(w.commands).toHaveLength(2)
  // A new turn of the person's tries again.
  w.chrome.extensions = ['']
  w.chrome.reconnect = undefined
  await $.turn.start({ text: 'try now', turnId: 'turn-2' })
  const fourth = await browse($, 'navigate')
  expect(refusal(fourth)).toMatch(/^The account-rotator mod is connecting Claude in Chrome as Claude account 1/)
  await clock.settle()
  await clock.advance(36_000)
  expect(w.commands).toHaveLength(3)
  expect(w.toasts).toContain('Claude in Chrome is connected as Claude account 1 (one@example.com).')
})

test('a Stop leaves no stopped turn to carry on: a Connect that lands after it says so in a toast, and tells Claude nothing', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [''] }
  w.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = SLOT2
  await spentOne(w)
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '1' })
  await start($, clock)
  await clock.advance(72_000)
  expect(slots(w)).toEqual(['', SLOT2])
  w.chrome.as = SLOT2
  await browse($, 'navigate')
  await clock.settle()
  await $.session.stop({ isTurnRunning: true })
  await clock.advance(36_000)
  expect(w.toasts).toContain('Claude in Chrome is connected as Claude account 1 (one@example.com).')
  await clock.advance(36_000)
  expect(w.submitted).toEqual([])
})

test('two Chromes signed in to the extension\'s account answer as one connection: Claude in Chrome is connected, not failed', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: ['', ''] }
  await bothRoomy(w)
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '1', 'chrome-accounts': ['1'] })
  await start($, clock)
  expect(w.chromeAsked).toEqual([''])
  await clock.advance(61_000)
  const pane = await mountPane($)
  expect((await pane.find({ key: 'chrome-row-1' }))?.text).toMatch(/● in use$/)
  await pane.unmount()
})

test('a browser call whose Chrome account needs a sign-in is refused with what to do, and the window doesn\'t visit an account it can\'t use', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: ['', SLOT2] }
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.usage['tok-1'] = [20, 30]
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '2', 'chrome-accounts': ['2'], 'health:2': { kind: 'login-needed', why: 'signed out' } })
  await start($, clock)
  await clock.advance(36_000)
  expect(slots(w)).toEqual([])
  const called = await browse($, 'navigate')
  expect(refusal(called)).toMatch(/^Claude in Chrome connects only as Claude account 2 \(two@example\.com\).* needs a sign-in first\. Ask the user to press Sign in above the prompt/)
  await clock.settle()
  await clock.advance(36_000)
  expect(slots(w)).toEqual([])
  expect(w.chromeAsked).toEqual([])
  const band = await mountBand($)
  expect(await band.find({ key: 'sign-in-all' })).toBeDefined()
  await band.unmount()
  const pane = await mountPane($)
  expect(
    await pane.find({ type: 'Text', text: '⚠ Chrome connects only as account 2 (two@example.com), which needs a sign-in: press Sign in above the prompt.' }),
  ).toBeDefined()
  await pane.unmount()
})

test('a browser call held for the window\'s opening Connect, which finds no browser, isn\'t left waiting unsaid: a toast and the line above the prompt say why', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [30, 40, LATER_WEEK], '2': [20, 30, LATER_WEEK], '3': [0, 20, SOON] })
  w.chrome = { extensions: [''] }
  const clock = world(on, w, { ...store, 'start-on': 'fresh', 'chrome-account': '2', 'chrome-accounts': ['2'] })
  const opening = $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const called = await browse($, 'navigate')
  await opening
  await clock.settle()
  expect(refusal(called)).toMatch(HELD_AS_TWO)
  await clock.advance(36_000)
  await clock.advance(36_000)
  expect(w.chromeAsked).toEqual([SLOT2])
  const none = 'No Chrome extension answers as Claude account 2 (two@example.com). Open Chrome and check its Claude extension is signed in with that email; if it is, restart Chrome.'
  expect(w.toasts).toContain(none)
  expect(w.submitted).toEqual([])
  const band = await mountBand($)
  expect(
    await band.find({ type: 'Text', text: '⚠ No Chrome extension answers as account 2 (two@example.com). Open Chrome and check its Claude extension is signed in with that email; if it is, restart Chrome.' }),
  ).toBeDefined()
  await band.unmount()
})

test('browser calls Claude makes together all wait for one Connect', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: ['', SLOT2] }
  await bothRoomy(w)
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '2', 'chrome-accounts': ['1'] })
  await start($, clock)
  await clock.advance(36_000)
  const [first, second] = await Promise.all([browse($, 'tabs_context_mcp'), browse($, 'navigate', { url: 'https://example.com' })])
  expect(refusal(first)).toMatch(HELD_AS_TWO)
  expect(refusal(second)).toMatch(HELD_AS_TWO)
  await clock.settle()
  await clock.advance(36_000)
  expect(slots(w)).toEqual([SLOT2, ''])
  expect(w.chromeAsked).toEqual([SLOT2])
  await clock.advance(36_000)
  expect(w.submitted).toEqual(['Claude in Chrome is connected as Claude account 2 (two@example.com). Continue where you left off.'])
})

test('a subagent\'s browser call waits too, told to try again in a minute: the message once it\'s connected would reach the main loop, not it', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: ['', SLOT2] }
  await bothRoomy(w)
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '2', 'chrome-accounts': ['1'] })
  await start($, clock)
  await clock.advance(36_000)
  const called = await browse($, 'navigate', { agentId: 'agent-1' })
  expect(refusal(called)).toMatch(/^The account-rotator mod is connecting Claude in Chrome as Claude account 2 \(two@example\.com\).* Wait a minute, then make the browser call again\.$/)
  await clock.settle()
  await clock.advance(72_000)
  expect(w.chromeAsked).toEqual([SLOT2])
  expect(w.submitted).toEqual([])
  expect((await browse($, 'navigate', { agentId: 'agent-1' })).isError).toBeUndefined()
})

test('a plugin asking about a browser call in a window not connected as the extension\'s account is told so, and starts no visit', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: ['', SLOT2] }
  await bothRoomy(w)
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '2', 'chrome-accounts': ['1'] })
  await start($, clock)
  await clock.advance(36_000)
  const asked = await $.tool.check({ tool: 'mcp__claude-in-chrome__navigate', input: {} })
  expect(asked.decision).toBe('deny')
  expect(asked.reason).toBe("Claude in Chrome isn't connected as Claude account 2 (two@example.com) in this session yet: the account-rotator mod connects it at Claude's next browser call.")
  await clock.advance(36_000)
  expect(slots(w)).toEqual([])
  expect(w.submitted).toEqual([])
})

test('Use now pressed on a pane drawn before Connect began waits it out: the visit isn\'t moved, nor the press undone', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: ['', SLOT2] }
  await bothRoomy(w)
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '2', 'chrome-accounts': ['1'] })
  await start($, clock)
  await clock.advance(36_000)
  const pane = await mountPane($)
  expect(await pane.find({ key: 'use-2' })).toBeDefined()
  // Claude's browser call has Connect run; the pane is as drawn before.
  await browse($, 'navigate')
  await pane.press({ key: 'use-2' })
  await clock.settle()
  expect(w.toasts).toContain('Claude in Chrome is connecting, which takes under a minute: press again once it is done.')
  await clock.advance(36_000)
  await clock.advance(36_000)
  // One visit, there and back: the press moved nothing.
  expect(slots(w)).toEqual([SLOT2, ''])
  await pane.unmount()
})

test('a Stop at the prompt, with no turn running, leaves Claude waiting on Chrome to carry on once it\'s connected', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: ['', SLOT2] }
  await bothRoomy(w)
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '2', 'chrome-accounts': ['1'] })
  await start($, clock)
  await clock.advance(36_000)
  expect(refusal(await browse($, 'navigate'))).toMatch(HELD_AS_TWO)
  await clock.settle()
  await $.session.stop({ isTurnRunning: false })
  await clock.advance(72_000)
  expect(w.submitted).toEqual(['Claude in Chrome is connected as Claude account 2 (two@example.com). Continue where you left off.'])
})

// Fable has a week of its own inside the account's week: Fable use counts toward both, other models toward the week alone.

/** Account 1, Claude Code's login, with 20% of its week left but its Fable week at 99%; account 2 has room in both. */
async function fableWorld(on: Parameters<typeof world>[0], model: string): Promise<{ w: World; clock: MockClock; slot2: string }> {
  const w = fresh()
  const slot2 = `${HOME}/.claude/accounts/2`
  w.model = model
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(slot2)] = blob('tok-2')
  w.usage['tok-1'] = [null, 80, '2026-10-13T03:00:00Z']
  w.usage['tok-2'] = [null, 10, '2026-10-18T03:00:00Z']
  w.fable = { 'tok-1': 99, 'tok-2': 5 }
  const clock = world(on, w, { accounts: [{ id: '1', slot: '', email: '1@example.com' }, { id: '2', slot: slot2, email: '2@example.com' }] })
  return { w, clock, slot2 }
}

/** A model request of the main loop, or of a subagent, on `model`. */
async function requestOn($: Engine, clock: MockClock, model: string, agentId?: string): Promise<void> {
  const stream = $.turn.step({ turnId: 'turn-1', index: 0, model, messageCount: 1, ...(agentId === undefined ? {} : { agentId }) })
  for await (const _ of stream) {
    // The chunks say nothing here.
  }
  await stream.result
  await clock.settle()
}

test('a Fable session moves once its account\'s Fable week reaches 99%, though its week has room', async ($, on) => {
  const { w, clock, slot2 } = await fableWorld(on, 'claude-fable-5-2')
  await start($, clock)
  expect(w.envSets).toEqual([{ name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: slot2 }])
  await clock.advance(36_000)
  expect(w.toasts.filter(t => /^Switched to Claude account 2 .*: account 1 has 1% of its Fable week left\.$/.test(t))).toHaveLength(1)
})

test('an Opus session stays on an account whose Fable week is spent while its week has room', async ($, on) => {
  const { w, clock } = await fableWorld(on, 'claude-opus-5-5')
  await start($, clock)
  await clock.advance(6 * 60_000)
  expect(w.envSets).toEqual([])
})

test('a subagent on Fable leaves an Opus session be; a /model to Fable in the main loop moves it on', async ($, on) => {
  const { w, clock, slot2 } = await fableWorld(on, 'claude-opus-5-5')
  await start($, clock)
  await requestOn($, clock, 'claude-fable-5-2', 'agent-1')
  expect(w.envSets).toEqual([])
  await requestOn($, clock, 'claude-fable-5-2')
  expect(w.envSets).toEqual([{ name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: slot2 }])
})

test('a /model to Fable moves the session as it is made, before its next request, where the account\'s Fable week is spent', async ($, on) => {
  const { w, clock, slot2 } = await fableWorld(on, 'claude-opus-5-5')
  await start($, clock)
  expect(w.envSets).toEqual([])
  await $.classic.PostModelSwitch({
    from_model: 'claude-opus-5-5',
    to_model: 'claude-fable-5-2',
    requested_model: 'fable',
    source: 'command',
    context_tokens: 0,
    prompt_cache_warm: false,
    cache_ttl: '5m',
    estimated_cache_write_usd: 0,
    pricing: 'default',
  })
  await clock.settle()
  expect(w.envSets).toEqual([{ name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: slot2 }])
})

test('a Fable session at work, its responses reporting the week all along, still has its Fable week read, and moves once that reaches 99%', async ($, on) => {
  const { w, clock, slot2 } = await fableWorld(on, 'claude-fable-5-2')
  w.keychain['Claude Code-credentials'] = blob('tok-1', NOW + 24 * HOUR)
  w.keychain[await keychainItem(slot2)] = blob('tok-2', NOW + 24 * HOUR)
  w.fable = { 'tok-1': 60, 'tok-2': 5 }
  await start($, clock)
  expect(w.envSets).toEqual([])
  // Responses report the 5-hour window and the week, never the Fable week: only the usage endpoint has that.
  const work = async (minutes: number) => {
    for (let i = 0; i < minutes; i += 2) {
      await clock.advance(2 * 60_000)
      w.limits = [{ kind: 'seven_day', percentUsed: 80 + i / 100, resetsAt: '2026-10-13T03:00:00Z' }]
      await $.session.measure({ context: { window: 200_000 }, rateLimits: w.limits, changed: ['rateLimits'] })
      await clock.settle()
    }
  }
  await work(12)
  expect(w.envSets).toEqual([])
  w.fable = { 'tok-1': 99, 'tok-2': 5 }
  await work(12)
  expect(w.envSets).toEqual([{ name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: slot2 }])
})

test('a response\'s reading keeps the Fable week another window read since: saved with the week this window last saw, it would put the older one back', async ($, on) => {
  const w = fresh()
  w.model = 'claude-fable-5-2'
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [null, 80, '2026-10-13T03:00:00Z']
  w.usage['tok-2'] = [null, 10]
  w.fable = { 'tok-1': 60, 'tok-2': 5 }
  const shared: Record<string, unknown> = {}
  w.shared = shared
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  expect(shared['usage:1']).toMatchObject({ models: { Fable: { pct: 60 } }, usageAt: NOW })
  // Another window's usage check, 20 seconds on, finds the Fable week at 99%.
  await clock.advance(20_000)
  const week = { pct: 80, resetsAt: '2026-10-13T03:00:00Z' }
  const read = { models: { Fable: { pct: 99, resetsAt: '2026-10-13T03:00:00Z' } }, usageAt: NOW + 20_000 }
  shared['usage:1'] = read
  shared['reading:1'] = { sevenDay: week, ...read, at: NOW + 20_000 }
  // This window's next response reports the week alone, before the minute's sync brought the other's reading in.
  w.limits = [{ kind: 'seven_day', percentUsed: 80, resetsAt: '2026-10-13T03:00:00Z' }]
  await $.session.measure({ context: { window: 200_000 }, rateLimits: w.limits, changed: ['rateLimits'] })
  await clock.settle()
  expect(shared['usage:1']).toEqual(read)
  expect(shared['reading:1']).toMatchObject({ ...read, at: NOW + 20_000 })
  // And the session goes by it at once.
  expect(w.envSets).toEqual([{ name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: SLOT2 }])
})

test('a reading a window on an older version stored, without the Fable week, doesn\'t lose the one kept beside it: a Fable session still moves by it, with no new usage check', async ($, on) => {
  const w = fresh()
  w.model = 'claude-fable-5-2'
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [null, 80, '2026-10-13T03:00:00Z']
  w.usage['tok-2'] = [null, 10]
  w.fable = { 'tok-1': 60, 'tok-2': 5 }
  const clock = world(on, w, {
    ...TWO_LOGINS,
    // The older window's, a moment ago; beside it what the usage endpoint last told a window on this version.
    'reading:1': { sevenDay: { pct: 80, resetsAt: '2026-10-13T03:00:00Z' }, at: NOW - 10_000 },
    'usage:1': { models: { Fable: { pct: 99, resetsAt: '2026-10-13T03:00:00Z' } }, usageAt: NOW - 60_000 },
  })
  await start($, clock)
  expect(w.usageAsked).toEqual(['tok-2'])
  expect(w.envSets).toEqual([{ name: 'CLAUDE_SECURESTORAGE_CONFIG_DIR', value: SLOT2 }])
})

test('a window opening a minute after another asks the usage endpoint nothing: the other\'s answers, Fable weeks included, are in the store', async ($, on) => {
  const { w, clock } = await fableWorld(on, 'claude-opus-5-5')
  await start($, clock)
  expect(w.usageAsked).toEqual(['tok-1', 'tok-2'])
  await clock.advance(60_000)
  await start($, clock)
  expect(w.usageAsked).toEqual(['tok-1', 'tok-2'])
})

test('a reading from before the mod noted the usage endpoint\'s answers is asked for once, fresh as it is', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1', NOW + 24 * HOUR)
  w.usage['tok-1'] = [20, 30]
  w.fable = { 'tok-1': 40 }
  const clock = world(on, w, { accounts: [{ id: '1', slot: '', email: 'one@example.com' }], 'reading:1': { sevenDay: { pct: 30 }, at: NOW - 10_000 } })
  await start($, clock)
  expect(w.usageAsked).toEqual(['tok-1'])
  const pane = await mountPane($)
  expect((await pane.find({ key: 'account-1' }))?.text).toMatch(/Fable▰{6}▱{4} 60% left/)
  await pane.unmount()
})

test('a response keeps the Fable week the usage check read, and the pane shows it under the week', async ($, on) => {
  const w = fresh()
  w.model = 'claude-fable-5-2'
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.usage['tok-1'] = [null, 40, '2026-10-13T03:00:00Z']
  w.fable = { 'tok-1': 60 }
  const clock = world(on, w, { accounts: [{ id: '1', slot: '', email: 'one@example.com' }] })
  await start($, clock)
  w.limits = [{ kind: 'seven_day', percentUsed: 41, resetsAt: '2026-10-13T03:00:00Z' }]
  await $.session.measure({ context: { window: 200_000 }, rateLimits: w.limits, changed: ['rateLimits'] })
  await clock.settle()
  const pane = await mountPane($)
  const row = (await pane.find({ key: 'account-1' }))?.text ?? ''
  expect(row).toMatch(/week▰{6}▱{4} 59% left.*Fable▰{4}▱{6} 40% left/)
  // The week's leave mark covers the Fable week too, as this session uses Fable.
  expect(await pane.find({ type: 'Text', text: 'left, its Fable week too' })).toBeDefined()
  await pane.unmount()
})

test('a Fable session\'s footer shows each account\'s fuller week, and with every Fable week spent the band says so', async ($, on) => {
  const { w, clock } = await fableWorld(on, 'claude-fable-5-2')
  w.fable = { 'tok-1': 99, 'tok-2': 99.5 }
  await start($, clock)
  expect(w.envSets).toEqual([])
  const footer = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'SessionMode', props: { modes: [] } })
  // Account 1's week has 20% left, its Fable week 1%: the footer shows 1%.
  expect((await footer.find(GLYPHS))?.text).toMatch(/ 1% $/)
  await footer.unmount()
  const band = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'AbovePrompt', props: BAND_PROPS })
  expect((await band.find({ text: /^Every Claude account is near its/ }))?.text).toMatch(/^Every Claude account is near its Fable limit; the next frees up in /)
  await band.unmount()
})

test('a Fable session\'s footer shows nothing to serve right now on an account whose Fable week is spent, as the rotation counts it', async ($, on) => {
  const w = fresh()
  w.model = 'claude-fable-5-2'
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [30, 50]
  w.usage['tok-2'] = [20, 30]
  w.fable = { 'tok-1': 99, 'tok-2': 99.5 }
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  expect(w.envSets).toEqual([])
  const footer = await $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'SessionMode', props: { modes: [] } })
  // Account 1 has 70% of its 5-hour window left, but its Fable week is spent: none right now, over the Fable week's 1%.
  expect((await footer.find(GLYPHS))?.text).toMatch(/ 0% \n.* 1% $/)
  await footer.unmount()
})

// Start on "a fresh 5-hour window": a new session on Claude Code's login moves to an account whose 5-hour window hasn't started.

/** Three signed-in logins and their usage, read and checked before by another session too: [5-hour %, week %, week resets]. */
async function threeLogins(usage: Record<'1' | '2' | '3', [number, number, string]>): Promise<{ w: World; store: Record<string, unknown> }> {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.keychain[await keychainItem(SLOT3)] = blob('tok-3')
  const store: Record<string, unknown> = { ...THREE_LOGINS }
  for (const id of ['1', '2', '3'] as const) {
    const [five, week, resetsAt] = usage[id]
    w.usage[`tok-${id}`] = [five, week, resetsAt]
    store[`reading:${id}`] = {
      fiveHour: { pct: five, ...(five > 0 ? { resetsAt: '2026-10-12T12:00:00Z' } : {}) },
      sevenDay: { pct: week, resetsAt },
      at: NOW - 60_000,
    }
    store[`health:${id}`] = { kind: 'ok' }
  }
  return { w, store }
}

const SOON = '2026-10-14T03:00:00Z'
const LATER_WEEK = '2026-10-17T03:00:00Z'

test('with Claude Code\'s login picked to start on, the default, a new session stays there though another account\'s 5-hour window hasn\'t started', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [30, 40, LATER_WEEK], '2': [0, 10, SOON], '3': [0, 20, LATER_WEEK] })
  const clock = world(on, w, store)
  await start($, clock)
  await clock.advance(36_000)
  expect(w.envSets).toEqual([])
  const pane = await mountPane($)
  expect(await pickedIn(pane, 'start-on')).toBe('login')
  await pane.unmount()
})

test('with a fresh 5-hour window picked, a new session moves where one hasn\'t started, the week resetting soonest, and says why; the next new session starts on another', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [30, 40, LATER_WEEK], '2': [0, 10, SOON], '3': [0, 20, LATER_WEEK] })
  const clock = world(on, w, { ...store, 'start-on': 'fresh' })
  await start($, clock)
  expect(slots(w)).toEqual([SLOT2])
  await clock.advance(36_000)
  expect(w.toasts.filter(t => /^Switched to/.test(t))).toEqual([expect.stringMatching(/^Switched to Claude account 2 .*: its 5-hour window hadn't started\.$/)])
  const pane = await mountPane($)
  expect(await pickedIn(pane, 'start-on')).toBe('fresh')
  await pane.unmount()
})

test('with a fresh 5-hour window picked, a new session passes over the account another new session started on minutes ago', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [30, 40, LATER_WEEK], '2': [0, 10, SOON], '3': [0, 20, LATER_WEEK] })
  // Account 2's usage doesn't show the other window's start yet: its claim does.
  const shared: Record<string, unknown> = {}
  w.shared = shared
  const clock = world(on, w, { ...store, 'start-on': 'fresh', 'start-claim:2': NOW - 60_000 })
  await start($, clock)
  expect(slots(w)).toEqual([SLOT3])
  // Its own claim goes under account 3's key: the one on account 2 stays as the other window made it.
  expect(shared['start-claim:3']).toBe(NOW)
  expect(shared['start-claim:2']).toBe(NOW - 60_000)
})

test('with a fresh 5-hour window picked, a claim made more than ten minutes ago holds no new session back: by then usage shows a window that started', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [30, 40, LATER_WEEK], '2': [0, 10, SOON], '3': [0, 20, LATER_WEEK] })
  const clock = world(on, w, { ...store, 'start-on': 'fresh', 'start-claim:2': NOW - 11 * 60_000 })
  await start($, clock)
  expect(slots(w)).toEqual([SLOT2])
})

test('with a fresh 5-hour window picked, a reload of the mod leaves a session at work where it is: only a window opening starts elsewhere', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [0, 40, LATER_WEEK], '2': [0, 10, SOON], '3': [0, 20, LATER_WEEK] })
  const clock = world(on, w, { ...store, 'start-on': 'fresh' })
  await start($, clock)
  expect(slots(w)).toEqual([])
  // Twenty minutes of work on Claude Code's login, then the mod's code reloads: it starts again, in the same session.
  w.usage['tok-1'] = [40, 45, LATER_WEEK]
  await clock.advance(20 * 60_000)
  await start($, clock)
  await clock.advance(36_000)
  expect(slots(w)).toEqual([])
})

test('with a fresh 5-hour window picked, a new session goes by readings taken as it opens, not by what the store held', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [30, 40, LATER_WEEK], '2': [0, 10, SOON], '3': [0, 20, LATER_WEEK] })
  // Account 2 has been used since its reading, from where the mod doesn't see: its 5-hour window is nearly spent.
  w.usage['tok-2'] = [92, 10, SOON]
  const clock = world(on, w, { ...store, 'start-on': 'fresh' })
  await start($, clock)
  expect(slots(w)).toEqual([SLOT3])
})

test('with a fresh 5-hour window picked, a move to an account that can\'t be read says how old its reading is', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [30, 40, LATER_WEEK], '2': [0, 10, SOON], '3': [20, 20, LATER_WEEK] })
  // Account 2's token ran out an hour ago: no session has used it since, and its usage was last read three hours ago.
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2', NOW - HOUR)
  const old = { fiveHour: { pct: 0 }, sevenDay: { pct: 10, resetsAt: SOON }, at: NOW - 3 * HOUR }
  const clock = world(on, w, { ...store, 'start-on': 'fresh', 'reading:2': old })
  await start($, clock)
  expect(slots(w)).toEqual([SLOT2])
  await clock.advance(36_000)
  expect(w.toasts.filter(t => /^Switched to/.test(t))).toEqual([expect.stringMatching(/^Switched to Claude account 2 .*: its 5-hour window hadn't started when read 3h 0m ago\.$/)])
})

test('with a fresh 5-hour window picked, a start that fails leaves the session on Claude Code\'s login, and the accounts still named', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [30, 40, LATER_WEEK], '2': [0, 10, SOON], '3': [0, 20, LATER_WEEK] })
  w.emails = { '': 'one@example.com', [SLOT2]: 'two@example.com', [SLOT3]: 'three@example.com' }
  w.envFails = true
  const clock = world(on, w, { ...store, 'start-on': 'fresh' })
  await start($, clock)
  expect(slots(w)).toEqual([])
  // The pass after the start, which names each account's organization, still ran.
  const pane = await mountPane($)
  expect((await pane.find({ key: 'account-3' }))?.text).toMatch(/Org/)
  await pane.unmount()
})

test('with a fresh 5-hour window picked, a new session stays on Claude Code\'s login while its own window hasn\'t started', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [0, 40, LATER_WEEK], '2': [0, 10, SOON], '3': [0, 20, LATER_WEEK] })
  const clock = world(on, w, { ...store, 'start-on': 'fresh' })
  await start($, clock)
  await clock.advance(36_000)
  expect(w.envSets).toEqual([])
})

test('with a fresh 5-hour window picked and Claude in Chrome connecting as a window opens, the visit ends on the account the session starts on', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [30, 40, LATER_WEEK], '2': [20, 30, LATER_WEEK], '3': [0, 20, SOON] })
  w.chrome = { extensions: [SLOT2] }
  const clock = world(on, w, { ...store, 'start-on': 'fresh', 'chrome-account': '2', 'chrome-accounts': ['2'] })
  await start($, clock)
  expect(slots(w)).toEqual([SLOT2])
  await clock.advance(36_000)
  await clock.advance(36_000)
  expect(w.chromeAsked).toEqual([SLOT2])
  // Straight on from the visit to account 3, not back to account 1 first.
  expect(slots(w)).toEqual([SLOT2, SLOT3])
  expect(w.toasts.filter(t => /^Switched to/.test(t))).toEqual([expect.stringMatching(/^Switched to Claude account 3 .*: its 5-hour window hadn't started\.$/)])
})

test('with a fresh 5-hour window picked on the Chrome extension\'s account, the visit to connect Claude in Chrome is where the session stays', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [30, 40, LATER_WEEK], '2': [0, 10, SOON], '3': [0, 20, LATER_WEEK] })
  w.chrome = { extensions: [SLOT2] }
  const clock = world(on, w, { ...store, 'start-on': 'fresh', 'chrome-account': '2', 'chrome-accounts': ['2'] })
  await start($, clock)
  await clock.advance(36_000)
  await clock.advance(36_000)
  expect(slots(w)).toEqual([SLOT2])
  expect(w.toasts.filter(t => /^Switched to/.test(t))).toEqual([expect.stringMatching(/^Switched to Claude account 2 .*: its 5-hour window hadn't started\.$/)])
})

test('with a fresh 5-hour window picked, where Connect can\'t run as the window opens, the session still moves to its start, once it may', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [30, 40, LATER_WEEK], '2': [20, 30, LATER_WEEK], '3': [0, 20, SOON] })
  // Account 1's token refreshes in a few minutes: no switch off it until then, Connect's visit included.
  w.keychain['Claude Code-credentials'] = blob('tok-1', NOW + 5 * 60_000)
  w.chrome = { extensions: [SLOT2] }
  const clock = world(on, w, { ...store, 'start-on': 'fresh', 'chrome-account': '2', 'chrome-accounts': ['2'] })
  await start($, clock)
  expect(slots(w)).toEqual([])
  expect(w.toasts).toContain("Switching to Claude account 3 in a few minutes, once account 1's token has refreshed.")
})

test('with a fresh 5-hour window picked, a new session whose login\'s token ran out overnight moves once its first request has refreshed it', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [30, 40, LATER_WEEK], '2': [0, 10, SOON], '3': [0, 20, LATER_WEEK] })
  // Claude Code refreshes a token that has run out at the session's first request, perhaps while its read of account 1
  // is still cached: a move made before that could land account 1's new token on the account moved to.
  w.keychain['Claude Code-credentials'] = blob('tok-1', NOW - HOUR)
  const clock = world(on, w, { ...store, 'start-on': 'fresh' })
  await start($, clock)
  expect(slots(w)).toEqual([])
  expect(w.toasts).toContain("Switching to Claude account 2 once account 1's token has refreshed, as this session's first request does.")
  await clock.advance(60_000)
  expect(slots(w)).toEqual([])
  w.keychain['Claude Code-credentials'] = blob('tok-1', NOW + 8 * HOUR)
  await clock.advance(60_000)
  expect(slots(w)).toEqual([SLOT2])
})

test('the rotation doesn\'t wait for a token that has run out: a session on a spent account whose token ran out moves at once', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [92, 40, LATER_WEEK], '2': [10, 10, SOON], '3': [50, 20, LATER_WEEK] })
  w.keychain['Claude Code-credentials'] = blob('tok-1', NOW - HOUR)
  const clock = world(on, w, store)
  await start($, clock)
  expect(slots(w)).toEqual([SLOT2])
})

test('with a fresh 5-hour window picked, a session that isn\'t interactive stays where it starts', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [30, 40, LATER_WEEK], '2': [0, 10, SOON], '3': [0, 20, LATER_WEEK] })
  const clock = world(on, w, { ...store, 'start-on': 'fresh' })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: false })
  await clock.settle()
  await clock.advance(36_000)
  expect(w.envSets).toEqual([])
})

test('with a fresh 5-hour window picked, a session started on another account\'s slot stays there', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [0, 40, LATER_WEEK], '2': [30, 10, LATER_WEEK], '3': [0, 20, SOON] })
  w.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = SLOT2
  const clock = world(on, w, { ...store, 'start-on': 'fresh' })
  await start($, clock)
  await clock.advance(36_000)
  expect(slots(w)).toEqual([])
})

test('with a fresh 5-hour window picked, a session Claude Code won\'t let switch stays on its login', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [30, 40, LATER_WEEK], '2': [0, 10, SOON], '3': [0, 20, LATER_WEEK] })
  w.refuseEnv = true
  const clock = world(on, w, { ...store, 'start-on': 'fresh' })
  await start($, clock)
  await clock.advance(36_000)
  expect(slots(w)).toEqual([])
})

test('the pane says how old a reading is once it is older than 20 minutes, and why it isn\'t read where no session has used the account lately', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  // Login 2's token ran out an hour ago: no session has used it since, and its usage isn't read until one does.
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2', NOW - HOUR)
  w.usage['tok-1'] = [20, 30]
  const old = { fiveHour: { pct: 30, resetsAt: '2026-10-12T12:00:00Z' }, sevenDay: { pct: 40, resetsAt: '2026-10-18T03:00:00Z' }, at: NOW - 2 * HOUR }
  const clock = world(on, w, { ...TWO_LOGINS, 'reading:2': old })
  await start($, clock)
  const pane = await mountPane($)
  expect((await pane.find({ key: 'account-2' }))?.text).toMatch(/read 2h 0m ago; read again once a session uses the account$/)
  expect((await pane.find({ key: 'account-1' }))?.text).not.toMatch(/read .* ago/)
  await pane.unmount()
})

test('a Fable week older than the reading it sits in says its own age: responses keep the week current, never the Fable week', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1', NOW + 24 * HOUR)
  w.usage['tok-1'] = [20, 30]
  // Anthropic rate limits the usage checks, so nothing reads the Fable week again; a response reported the rest a minute ago.
  w.isUsageLimited = true
  const week = { pct: 40, resetsAt: '2026-10-18T03:00:00Z' }
  const reading = { fiveHour: { pct: 30, resetsAt: '2026-10-12T12:00:00Z' }, sevenDay: week, models: { Fable: week }, usageAt: NOW - 25 * 60_000, at: NOW - 60_000 }
  const clock = world(on, w, { accounts: [{ id: '1', slot: '', email: 'one@example.com' }], 'reading:1': reading })
  await start($, clock)
  const pane = await mountPane($)
  expect((await pane.find({ key: 'account-1' }))?.text).toMatch(/Fable read 25m ago$/)
  await pane.unmount()
})

test('a reading Anthropic\'s rate limit keeps old says its age, with no word of an idle sign-in', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1', NOW + 24 * HOUR)
  w.usage['tok-1'] = [20, 30]
  w.isUsageLimited = true
  const old = { fiveHour: { pct: 30, resetsAt: '2026-10-12T12:00:00Z' }, sevenDay: { pct: 40, resetsAt: '2026-10-18T03:00:00Z' }, at: NOW - 25 * 60_000 }
  const clock = world(on, w, { accounts: [{ id: '1', slot: '', email: 'one@example.com' }], 'reading:1': old })
  await start($, clock)
  const pane = await mountPane($)
  expect(await pane.find({ text: /^Anthropic is rate limiting usage checks/ })).toBeDefined()
  expect((await pane.find({ key: 'account-1' }))?.text).toMatch(/read 25m ago$/)
  await pane.unmount()
})

// ---------------------------------------------------------------- a fresh session in the window; reloads; races

/**
 * Claude Code empties every plugin's state when a /clear, /resume or /branch
 * ends the window's session, and goes on under the new one with no
 * session.start: the view reads as never written until the mod writes it.
 */
function wipeable(on: On): () => void {
  let isWiped = false
  on('state.get', { plugin: 'account-rotator' }, (_$, e, next) => {
    if (!isWiped || e.key !== 'view') return next(e)
    return Promise.resolve(next(e)).then(stored => (stored.value === undefined ? stored : { value: { ...stored.value, value: undefined } }))
  })
  on('state.set', { plugin: 'account-rotator' }, (_$, e, next) => {
    if (e.key === 'view') isWiped = false
    return next(e)
  })
  return () => {
    isWiped = true
  }
}

const mountFooter = ($: Engine) => $.ui.mount({ plugin: 'account-rotator', surface: 'terminal', component: 'SessionMode', props: { modes: [] } })

/** A session end for each way a window starts a fresh session, and the SessionStart that follows. */
async function restartAs($: Engine, source: 'clear' | 'resume' | 'fork', wipe: () => void): Promise<void> {
  await $.session.end({ reason: source === 'clear' ? 'clear' : 'resume', sessionId: 'session-1', resume: { id: 'session-1' } })
  wipe()
  await $.classic.SessionStart({ source, session_id: 'session-2' })
}

for (const source of ['clear', 'resume', 'fork'] as const) {
  test(`a /${source === 'fork' ? 'branch' : source}, which empties the mod's state and starts no session, leaves the window's footer drawn and its account in use: a response's usage lands under it, and the window stays put`, async ($, on) => {
    const w = fresh()
    w.keychain['Claude Code-credentials'] = blob('tok-1')
    w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
    w.usage['tok-1'] = [92, 40]
    w.usage['tok-2'] = [10, 30]
    w.owners = { 'tok-1': 'one@example.com', 'tok-2': 'two@example.com' }
    const shared: Record<string, unknown> = {}
    w.shared = shared
    const clock = world(on, w, TWO_LOGINS)
    const wipe = wipeable(on)
    await start($, clock)
    await clock.advance(36_000)
    expect(slots(w)).toEqual([SLOT2])
    await restartAs($, source, wipe)
    await clock.settle()
    const footer = await mountFooter($)
    const drawn = (await footer.find(GLYPHS))?.text
    await footer.unmount()
    w.limits = [
      { kind: 'five_hour', percentUsed: 15, resetsAt: '2026-10-12T12:00:00Z' },
      { kind: 'seven_day', percentUsed: 31, resetsAt: '2026-10-18T03:00:00Z' },
    ]
    await request($, clock)
    await $.session.measure({ context: { window: 200_000 }, rateLimits: w.limits, changed: ['rateLimits'] })
    await clock.settle()
    const fives = { one: (shared['reading:1'] as { fiveHour?: { pct: number } } | undefined)?.fiveHour?.pct, two: (shared['reading:2'] as { fiveHour?: { pct: number } } | undefined)?.fiveHour?.pct }
    await clock.advance(70_000)
    const later = await mountFooter($)
    const drawnLater = (await later.find(GLYPHS))?.text
    await later.unmount()
    expect({ drawn, fives, drawnLater, slots: slots(w) }).toEqual({
      drawn: ' ⣀│⣷│  90% \n ▅│▆│  70% ',
      fives: { one: 92, two: 15 },
      drawnLater: ' ⣀│⣷│  85% \n ▅│▆│  69% ',
      slots: [SLOT2],
    })
  })
}

test('a window Claude Code stopped from switching stays stopped through a /clear while Claude Code still refuses, told once; once the new session may switch, the rotation moves it again', async ($, on) => {
  const w = fresh()
  w.refuseEnv = true
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 40]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, TWO_LOGINS)
  const wipe = wipeable(on)
  await start($, clock)
  const notice = (t: string) => /^Can't switch accounts in this session/.test(t)
  expect(w.toasts.filter(notice)).toHaveLength(1)
  w.sessionId = 'session-2'
  await restartAs($, 'clear', wipe)
  await clock.advance(60_000)
  const blocked = await mountFooter($)
  expect(await blocked.find({ key: 'switch-blocked' })).toBeDefined()
  await blocked.unmount()
  expect(w.toasts.filter(notice)).toHaveLength(1)
  // The way back it names is the new conversation's.
  const pane = await mountPane($)
  expect(await pane.find({ type: 'Text', text: /claude --resume session-2\./ })).toBeDefined()
  await pane.unmount()
  w.refuseEnv = false
  await restartAs($, 'clear', wipe)
  await clock.advance(60_000)
  const free = await mountFooter($)
  expect(await free.find({ key: 'switch-blocked' })).toBeUndefined()
  await free.unmount()
  w.usage['tok-1'] = [95, 41]
  await clock.advance(10 * 60_000)
  expect(slots(w)).toEqual([SLOT2])
})

test('a reload of the mod leaves Claude in Chrome connected as it was: no second visit, no reconnect', async ($, on) => {
  const w = fresh()
  w.chrome = { extensions: [SLOT2] }
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [40, 30]
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '2', 'chrome-accounts': ['2'] })
  await start($, clock)
  await clock.advance(36_000)
  expect(slots(w)).toEqual([SLOT2, ''])
  expect(w.chromeAsked).toEqual([SLOT2])
  await start($, clock)
  await clock.advance(36_000)
  expect({ slots: slots(w), commands: w.commands, asked: w.chromeAsked }).toEqual({ slots: [SLOT2, ''], commands: [], asked: [SLOT2] })
})

test('a reload in the middle of Connect\'s visit, which ends the visit, leaves no Connecting mark', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [40, 30]
  const clock = world(on, w, TWO_LOGINS)
  // The code before the reload had set the mark; its visit went with it.
  let isLeft = false
  on('state.get', { plugin: 'account-rotator' }, (_$, e, next) => {
    if (!isLeft || e.key !== 'view') return next(e)
    return Promise.resolve(next(e)).then(stored => (stored.value === undefined ? stored : { value: { ...stored.value, value: { ...(stored.value.value as Record<string, unknown>), chromeConnecting: '2' } } }))
  })
  on('state.set', { plugin: 'account-rotator' }, (_$, e, next) => {
    if (e.key === 'view') isLeft = false
    return next(e)
  })
  await start($, clock)
  isLeft = true
  await start($, clock)
  const band = await mountBand($)
  expect(await band.find({ type: 'Text', text: /Connecting Chrome/ })).toBeUndefined()
  await band.unmount()
})

test('a /clear while the switch for a turn cut by the usage limit lands sends no Continue into the fresh conversation', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [60, 40]
  w.usage['tok-2'] = [10, 30]
  const clock = world(on, w, TWO_LOGINS)
  const wipe = wipeable(on)
  await start($, clock)
  w.usage['tok-1'] = [100, 41]
  await $.classic.StopFailure({ error: 'rate_limit' })
  await clock.settle()
  expect(slots(w)).toEqual([SLOT2])
  await clock.advance(10_000)
  await restartAs($, 'clear', wipe)
  await clock.advance(36_000)
  expect(w.submitted).toEqual([])
})

/** A switch that doesn't take, Claude Code still sending login 1's sign-in, and pointing back fails. */
async function stuckOnOne(on: On, $: Engine, w: World): Promise<MockClock> {
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [93, 40]
  w.usage['tok-2'] = [10, 30]
  w.owners = { 'tok-1': 'one@example.com', 'tok-2': 'two@example.com' }
  w.isCacheStuck = true
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  expect(slots(w)).toEqual([SLOT2])
  w.limits = [
    { kind: 'five_hour', percentUsed: 93, resetsAt: '2026-10-12T12:00:00Z' },
    { kind: 'seven_day', percentUsed: 40, resetsAt: '2026-10-18T03:00:00Z' },
  ]
  return clock
}

for (const how of ['fails', 'is refused'] as const) {
  test(`a switch that does not take, where pointing the session back ${how} too, says it could not point it back, and shows in use the account responses still come from`, async ($, on) => {
    const w = fresh()
    const clock = await stuckOnOne(on, $, w)
    if (how === 'fails') w.envFails = true
    else w.refuseEnv = true
    await clock.advance(5 * 60_000)
    await request($, clock)
    await $.session.measure({ context: { window: 200_000 }, rateLimits: w.limits, changed: ['rateLimits'] })
    await clock.settle()
    const pane = await mountPane($)
    const one = (await pane.find({ key: 'account-1' }))?.text
    await pane.unmount()
    expect({
      slots: slots(w),
      saidBack: w.toasts.filter(t => /shows in use again/.test(t)).length,
      saidNotBack: w.toasts.filter(t => /could not be pointed back/.test(t)).length,
      saidBlocked: w.toasts.filter(t => /^Can't switch accounts in this session/.test(t)).length,
      oneInUse: /● in use/.test(one ?? ''),
    }).toEqual({ slots: [SLOT2], saidBack: 0, saidNotBack: 1, saidBlocked: how === 'fails' ? 0 : 1, oneInUse: true })
  })
}

test('the check at a start that a session may switch does not undo a switch asked for meanwhile', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
  w.owners = { 'tok-1': 'one@example.com', 'tok-2': 'two@example.com' }
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  const pane = await mountPane($)
  let isHolding = true
  let reach = () => {}
  let release = () => {}
  const reached = new Promise<void>(resolve => (reach = resolve))
  const released = new Promise<void>(resolve => (release = resolve))
  w.envGate = value => {
    if (!isHolding || value !== '') return undefined
    isHolding = false
    reach()
    return released
  }
  const restart = $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  await reached
  const press = pane.press({ key: 'use-2' })
  for (let turn = 0; turn < 2000; turn++) await Promise.resolve()
  release()
  await restart
  await press
  await clock.settle()
  await clock.advance(36_000)
  await pane.redraw()
  const two = (await pane.find({ key: 'account-2' }))?.text
  await pane.unmount()
  expect({ slots: slots(w), twoInUse: /● in use/.test(two ?? '') }).toEqual({ slots: [SLOT2], twoInUse: true })
})

test('a start that runs while a switch is made shows the account the session ends on', async ($, on) => {
  const w = fresh()
  w.keychain['Claude Code-credentials'] = blob('tok-1')
  w.keychain[await keychainItem(SLOT2)] = blob('tok-2')
  w.usage['tok-1'] = [20, 30]
  w.usage['tok-2'] = [10, 30]
  w.owners = { 'tok-1': 'one@example.com', 'tok-2': 'two@example.com' }
  w.shared = {}
  const clock = world(on, w, TWO_LOGINS)
  let isHolding = false
  let reach = () => {}
  let release = () => {}
  const reached = new Promise<void>(resolve => (reach = resolve))
  const released = new Promise<void>(resolve => (release = resolve))
  w.storeGate = key => {
    if (!isHolding || key !== 'footer') return undefined
    isHolding = false
    reach()
    return released
  }
  await start($, clock)
  const pane = await mountPane($)
  isHolding = true
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  await reached
  await pane.press({ key: 'use-2' })
  expect(slots(w)).toEqual([SLOT2])
  release()
  await clock.settle()
  await clock.advance(36_000)
  await pane.redraw()
  const one = (await pane.find({ key: 'account-1' }))?.text
  const two = (await pane.find({ key: 'account-2' }))?.text
  await pane.unmount()
  expect({ slots: slots(w), oneInUse: /● in use/.test(one ?? ''), twoInUse: /● in use/.test(two ?? '') }).toEqual({ slots: [SLOT2], oneInUse: false, twoInUse: true })
})

// Claude Code's account question: from 2.1.339 on, Claude Code can ask the person before a conversation goes on as
// another account than the one it started on, unless CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG was on as it started. It
// sends nothing ("This session belongs to another account"), and at the next message asks, Exit Claude Code first.

/** Claude Code's StopFailure as it sends nothing, asking before the conversation goes on as the account in use. */
const OWNER_REFUSAL = {
  error: 'invalid_request',
  last_assistant_message: 'This session belongs to another account, so nothing was sent. Send a message to choose which account to use.',
} as const

/** What a window where Claude Code can ask says above the prompt, and as a toast as it opens: one short sentence, and the README's section on it. */
const MAY_ASK_TEXT = 'Account rotator can\'t switch accounts automatically until CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1 is set.'
const MAY_ASK = `${MAY_ASK_TEXT} See https://github.com/ivokund/claude-account-rotator#claude-codes-account-question`

test('without CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG, on Claude Code 2.1.339 or later, a window says in one short line that the rotation needs it, the pane says how, and the rotation still tries', async ($, on) => {
  const w = fresh()
  w.asksAccount = true
  await spentOne(w)
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  expect(w.toasts.filter(t => t === MAY_ASK)).toHaveLength(1)
  expect(w.notified).toEqual([])
  // Claude Code may not ask here: its rollout turns the question on account by account.
  expect(slots(w)).toEqual([SLOT2])
  const band = await mountBand($)
  expect(await band.find({ type: 'Text', text: `⚠ ${MAY_ASK}` })).toBeDefined()
  await band.unmount()
  const footer = await mountFooter($)
  expect((await footer.find({ type: 'Text', text: '⚠' }))?.props).toMatchObject({ color: 'warning' })
  await footer.press({ key: 'switch-asks' })
  await clock.settle()
  expect(w.panes).toEqual(['claude-accounts'])
  await footer.unmount()
  // The pane's box: the problem in a sentence, the README's section, the line to add and where, and the restart.
  const pane = await mountPane($)
  expect(await pane.find({ type: 'Text', text: ' ⚠ Account switching ' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: "Since 2.1.339, Claude Code asks before a conversation goes on as another account, and sends nothing until you answer, so the rotation can't switch accounts automatically." })).toBeDefined()
  expect((await pane.find({ type: 'Link' }))?.props).toMatchObject({ href: 'https://github.com/ivokund/claude-account-rotator#claude-codes-account-question' })
  expect(await pane.find({ type: 'Text', text: 'To fix it, add this line under "env" in ~/.claude/settings.json:' })).toBeDefined()
  expect((await pane.findAll({ type: 'Code' })).map(c => c.props.source)).toEqual(['"CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG": "1"', 'claude --resume session-1'])
  // The rotation still tries: its settings stand as they were.
  expect(await pickedIn(pane, 'rotate-to')).toBe('reset')
  await pane.unmount()
})

test('with the variable in the settings since the window started, the line above the prompt says a restart is all that\'s left, from the next minute on', async ($, on) => {
  const w = fresh()
  w.asksAccount = true
  await bothRoomy(w)
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  w.settings = { env: { CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG: '1' } }
  await clock.advance(61_000)
  const band = await mountBand($)
  expect(
    await band.find({
      type: 'Text',
      text: '⚠ Account rotator can\'t switch accounts automatically in this window until it restarts (quit, then claude --resume session-1). See https://github.com/ivokund/claude-account-rotator#claude-codes-account-question',
    }),
  ).toBeDefined()
  await band.unmount()
  const pane = await mountPane($)
  expect(await pane.find({ type: 'Text', text: 'Your settings have CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG now.' })).toBeDefined()
  expect((await pane.findAll({ type: 'Code' })).map(c => c.props.source)).toEqual(['claude --resume session-1'])
  await pane.unmount()
})

test('with CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG on as Claude Code reads its switches (true counts), the window rotates and says nothing of the question', async ($, on) => {
  const w = fresh()
  w.asksAccount = true
  w.env.CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG = 'true'
  await spentOne(w)
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  expect(slots(w)).toEqual([SLOT2])
  expect(w.toasts.filter(t => /CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG/.test(t))).toEqual([])
  const footer = await mountFooter($)
  expect(await footer.find({ key: 'switch-asks' })).toBeUndefined()
  await footer.unmount()
})

test('a value Claude Code doesn\'t read as on, as 0, leaves the question on', async ($, on) => {
  const w = fresh()
  w.asksAccount = true
  w.env.CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG = '0'
  await bothRoomy(w)
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  expect(w.toasts.filter(t => t === MAY_ASK)).toHaveLength(1)
})

test('Claude Code before 2.1.339 doesn\'t ask: the window rotates and says nothing of the question', async ($, on) => {
  const w = fresh()
  w.asksAccount = true
  w.version = '2.1.338'
  await spentOne(w)
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  expect(slots(w)).toEqual([SLOT2])
  expect(w.toasts.filter(t => /CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG/.test(t))).toEqual([])
})

test('a session with nobody at it, as claude -p, rotates and says nothing of the question', async ($, on) => {
  const w = fresh()
  w.asksAccount = true
  await spentOne(w)
  const clock = world(on, w, TWO_LOGINS)
  await startHeadless($, clock)
  expect(slots(w)).toEqual([SLOT2])
  expect(w.toasts.filter(t => /CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG/.test(t))).toEqual([])
})

test('where Claude Code sends nothing after a switch the rotation made, the window goes back and Claude carries on once that lands; the rotation leaves that window be after, and says so once it runs out', async ($, on) => {
  const w = fresh()
  w.asksAccount = true
  await spentOne(w)
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  expect(slots(w)).toEqual([SLOT2])
  await clock.advance(36_000)
  await request($, clock)
  await $.classic.StopFailure(OWNER_REFUSAL)
  await clock.settle()
  expect(slots(w)).toEqual([SLOT2, ''])
  const back =
    'Account rotator: Claude Code sent nothing as account 2, as it asks first, so this window is back on account 1 and Claude carries on in about 30 seconds. The rotation won\'t switch it again.'
  expect(w.toasts.filter(t => t === back)).toHaveLength(1)
  expect(w.notified.filter(t => t === back)).toHaveLength(1)
  // A subagent's request made before the move back lands is refused too: that only waits.
  await clock.advance(5_000)
  await $.classic.StopFailure(OWNER_REFUSAL)
  await clock.settle()
  expect(slots(w)).toEqual([SLOT2, ''])
  expect(w.submitted).toEqual([])
  await clock.advance(31_000)
  expect(w.submitted).toEqual([CONTINUE_OWNER])
  // Claude's carrying on isn't the person's: account 1, spent, stays in use, said once.
  await $.turn.start({ turnId: 'turn-2', text: CONTINUE_OWNER })
  await clock.advance(21 * 60_000)
  expect(slots(w)).toEqual([SLOT2, ''])
  const stuck = 'Account rotator: account 1 is out of usage, and Claude Code asks before this conversation goes on as another. Use now next to account 2 and send a message, then pick "Copy to … and continue".'
  expect(w.toasts.filter(t => t === stuck)).toHaveLength(1)
  expect(w.notified.filter(t => t === stuck)).toHaveLength(1)
  const band = await mountBand($)
  expect(await band.find({ type: 'Text', text: `⚠ ${stuck}` })).toBeDefined()
  await band.unmount()
  // The box says it asked, and how Use now still moves it; the rotation's rule, which no longer holds here, is gone.
  const pane = await mountPane($)
  expect(await pane.find({ type: 'Text', text: 'Claude Code asked before this conversation went on as another account, so the rotation leaves this window where it is.' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: 'Use now still moves it: send a message, then pick "Copy to … and continue".' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /^Once the account in use has/ })).toBeUndefined()
  await pane.unmount()
})

test('where Claude Code asks though the variable was on as it started, the window goes back the same, and says nothing to set', async ($, on) => {
  const w = fresh()
  await spentOne(w)
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  await clock.advance(36_000)
  await request($, clock)
  await $.classic.StopFailure(OWNER_REFUSAL)
  await clock.settle()
  expect(slots(w)).toEqual([SLOT2, ''])
  await clock.advance(36_000)
  expect(w.submitted).toEqual([CONTINUE_OWNER])
  const pane = await mountPane($)
  expect(await pane.find({ type: 'Text', text: /^Claude Code asked before this conversation went on as another account, though CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG was set as it started/ })).toBeDefined()
  expect(await pane.findAll({ type: 'Code' })).toEqual([])
  await pane.unmount()
})

test('where Claude Code can ask, Start on a fresh 5-hour window still moves a new window, before its first message', async ($, on) => {
  const { w, store } = await threeLogins({ '1': [30, 40, LATER_WEEK], '2': [0, 10, SOON], '3': [0, 20, LATER_WEEK] })
  w.asksAccount = true
  const clock = world(on, w, { ...store, 'start-on': 'fresh' })
  await start($, clock)
  expect(slots(w)).toEqual([SLOT2])
})

test('where Claude Code can ask, Use now moves the window and says which answer goes on; the turn Claude Code sends nothing for leaves it there', async ($, on) => {
  const w = fresh()
  w.asksAccount = true
  await bothRoomy(w)
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  const pane = await mountPane($)
  await pane.press({ key: 'use-2' })
  await clock.settle()
  await pane.unmount()
  expect(slots(w)).toEqual([SLOT2])
  const picked = 'Account rotator: if Claude Code asks at your next message, "Copy to … and continue" goes on as account 2. Exit Claude Code, its first answer, and Esc close the window.'
  expect(w.toasts.filter(t => t === picked)).toHaveLength(1)
  await clock.advance(36_000)
  await $.classic.StopFailure(OWNER_REFUSAL)
  await clock.settle()
  await clock.advance(36_000)
  expect(slots(w)).toEqual([SLOT2])
  expect(w.submitted).toEqual([])
  expect(w.toasts.filter(t => /sent nothing/.test(t))).toEqual([])
})

test('a turn Claude Code sends nothing for after Use now, though the variable is on and the switch was seen to land, leaves the pick where it is and says what to pick', async ($, on) => {
  const w = fresh()
  await bothRoomy(w)
  w.owners = { 'tok-1': 'one@example.com', 'tok-2': 'two@example.com' }
  const clock = world(on, w, TWO_LOGINS)
  await start($, clock)
  const pane = await mountPane($)
  await pane.press({ key: 'use-2' })
  await clock.settle()
  await pane.unmount()
  expect(slots(w)).toEqual([SLOT2])
  // Claude Code is seen sending account 2's sign-in: the switch has landed, and nothing is pending any more.
  await clock.advance(36_000)
  await request($, clock)
  await $.session.measure({ context: { window: 200_000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 11, resetsAt: '2026-10-12T12:00:00Z' }], changed: ['rateLimits'] })
  await clock.settle()
  expect(w.toasts).toContainEqual(expect.stringMatching(/^Switched to Claude account 2/))
  await $.classic.StopFailure(OWNER_REFUSAL)
  await clock.settle()
  await clock.advance(36_000)
  expect(slots(w)).toEqual([SLOT2])
  expect(w.submitted).toEqual([])
  expect(w.toasts).toContainEqual(
    'Account rotator: Claude Code sent nothing as account 2, as it asks first. At your next message, "Copy to … and continue" goes on as account 2. Exit Claude Code, its first answer, and Esc close the window.',
  )
})

test('in a window where Claude Code asked, a browser call off the Chrome extension\'s account says how to have it connected, and nothing moves', async ($, on) => {
  const w = fresh()
  w.asksAccount = true
  w.chrome = { extensions: [SLOT2] }
  // Account 2 spent, as another session read it: the window doesn't visit it as it opens.
  await spentTwo(w)
  const spent = { fiveHour: { pct: 100, resetsAt: '2026-10-12T12:00:00Z' }, sevenDay: { pct: 30, resetsAt: '2026-10-18T03:00:00Z' }, at: NOW - 60_000 }
  const clock = world(on, w, { ...TWO_LOGINS, 'chrome-account': '2', 'chrome-accounts': ['2'], 'reading:2': spent, 'health:2': { kind: 'ok' } })
  await start($, clock)
  await clock.advance(36_000)
  expect(w.chromeAsked).toEqual([])
  await $.classic.StopFailure(OWNER_REFUSAL)
  await clock.settle()
  const called = await browse($, 'tabs_context_mcp')
  expect(refusal(called) ?? called.text).toMatch(
    /Claude Code asks the user before this conversation goes on as another account\. Tell the user: To let the rotation switch this window, add "CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG": "1" under "env" in ~\/\.claude\/settings\.json, then quit .*, then run: claude --resume session-1\. That brings this conversation back with Chrome connected\./,
  )
  expect(slots(w)).toEqual([])
  const pane = await mountPane($)
  expect(await pane.find({ key: 'chrome-use-2' })).toBeUndefined()
  expect(await pane.find({ type: 'Text', text: "⚠ The mod doesn't move this window to account 2 (two@example.com): Claude Code asks first, as the box at the top says." })).toBeDefined()
  await pane.unmount()
})
