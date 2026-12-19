import { expect, test } from 'claude-code/testing'

import type { Reading, RotateTo, View } from '../types'
import { DEFAULT_FOOTER, DEFAULT_LEAVE_AT, isAtLimit, leaveAtFrom, pickMove, pickReserve, accountsDir, asksAccount, canConnectChrome, canMove, dialogProblem, dialogText, isEnvOn, isOwnerRefusal, refusedText, unconnectableKind, agoText, availableNow, blockedAdvice, braille, browsersFrom, browsersIn, chromeNote, credentialFrom, credentialsFile, footerStyleFrom, healthOf, identityFromProfile, isChromeOnPick, isNoBrowser, isPolicyRefusal, isUnansweredCall, isSpent, keychainItem, nextReset, pickStart, pickTarget, pie, roomOf, readingAge, readingFromUsage, restartSteps, retryAfter, scopeOf, rotateToFrom, shouldLeave, slotFromEnv, spentReading, roomColor, startWhy, storageDir, stuckText, usageReadAt, windowPct, withModelWeeks } from './model'

const NOW = Date.parse('2026-10-12T10:00:00Z')
const LATER = '2026-10-12T12:00:00Z'
const WEEK_END = '2026-10-18T03:00:00Z'
/** The leave marks most tests here were written against: 10% of the 5-hour window, 5% of the week. */
const LEAVE = { session: 10, week: 5 }

function view(
  readings: Record<string, [number, number]>,
  health: Record<string, View['health'][string]> = {},
  rotateTo: RotateTo = 'room',
): View {
  const ids = Object.keys(readings)
  return {
    accounts: ids.map(id => ({ id, slot: id === '1' ? '' : `/h/.claude/accounts/${id}` })),
    readings: Object.fromEntries(
      ids.map(id => {
        const [five, week] = readings[id] ?? [0, 0]
        return [id, { fiveHour: { pct: five, resetsAt: LATER }, sevenDay: { pct: week, resetsAt: WEEK_END }, at: NOW }]
      }),
    ),
    health: Object.fromEntries(ids.map(id => [id, health[id] ?? { kind: 'ok' as const }])),
    holders: {},
    activeId: '1',
    footer: DEFAULT_FOOTER,
    rotateTo,
    startOn: 'login',
    leaveAt: LEAVE,
    hasFontBlocks: false,
  }
}

test('leaves at 90% of the 5-hour window or 95% of the week, and not before', () => {
  expect(shouldLeave(view({ '1': [89, 94] }), NOW)).toBe(false)
  expect(shouldLeave(view({ '1': [90, 10] }), NOW)).toBe(true)
  expect(shouldLeave(view({ '1': [10, 95] }), NOW)).toBe(true)
  expect(shouldLeave(view({ '1': [0, 0] }, { '1': { kind: 'login-needed', why: 'x' } }), NOW)).toBe(true)
})

test('by default leaves at 10% of the 5-hour window or 1% of the week left; the marks are the pane\'s to pick', () => {
  const v = (five: number, week: number) => ({ ...view({ '1': [five, week] }), leaveAt: DEFAULT_LEAVE_AT })
  expect(shouldLeave(v(89, 98.9), NOW)).toBe(false)
  expect(shouldLeave(v(90, 10), NOW)).toBe(true)
  expect(shouldLeave(v(10, 99), NOW)).toBe(true)
  expect(shouldLeave({ ...v(96, 10), leaveAt: { session: 1, week: 1 } }, NOW)).toBe(false)
  expect(shouldLeave({ ...v(10, 91), leaveAt: { session: 1, week: 10 } }, NOW)).toBe(true)
  expect(leaveAtFrom(undefined)).toEqual({ session: 10, week: 1 })
  expect(leaveAtFrom({ session: 5, week: 10 })).toEqual({ session: 5, week: 10 })
  // A part that is none of the choices is the default's.
  expect(leaveAtFrom({ session: 50, week: '5' })).toEqual({ session: 10, week: 1 })
})

test('with every login past its marks the session moves only once its own is at its limit, to the one with the most room before its limit', () => {
  const all = view({ '1': [93, 40], '2': [30, 99.5], '3': [96, 50], '4': [100, 20] })
  expect(pickTarget(all, NOW)).toBeUndefined()
  // Past its mark but short of its limit: the session stays, and uses this login's room first.
  expect(pickMove(all, NOW)).toBeUndefined()
  expect(pickReserve(all, NOW)?.id).toBe('3')
  // At its limit, read or marked by a hit: on to 3, with 4% left, not 2 with half a percent of its week, nor 4 at its limit.
  const hit = { ...all, readings: { ...all.readings, '1': spentReading(all.readings['1'], NOW) } }
  expect(isAtLimit(hit.readings['1'], NOW)).toBe(true)
  expect(pickMove(hit, NOW)?.id).toBe('3')
  // Out of its sign-in, the same.
  expect(pickMove({ ...all, health: { ...all.health, '1': { kind: 'login-needed', why: 'x' } } }, NOW)?.id).toBe('3')
  // A press, Rotate now, moves on once the login in use is past its mark.
  expect(pickMove(all, NOW, true)?.id).toBe('3')
  expect(pickMove(view({ '1': [50, 40], '2': [95, 40] }), NOW, true)).toBeUndefined()
  // A login with room comes first, reserve or not.
  expect(pickMove({ ...hit, readings: { ...hit.readings, '2': { fiveHour: { pct: 10, resetsAt: LATER }, sevenDay: { pct: 20, resetsAt: WEEK_END }, at: NOW } } }, NOW)?.id).toBe('2')
  // None left before its limit: none.
  expect(pickMove(view({ '1': [100, 40], '2': [100, 30] }), NOW)).toBeUndefined()
})

test('a limit hit fills the week where its room, weighed as five times the 5-hour window\'s, is the less: the turn more likely ran out of week', () => {
  const r = (five: number, week: number) => ({ fiveHour: { pct: five, resetsAt: LATER }, sevenDay: { pct: week, resetsAt: WEEK_END }, at: NOW - 1 })
  expect(spentReading(r(30, 99.5), NOW)).toMatchObject({ fiveHour: { pct: 30 }, sevenDay: { pct: 100 } })
  expect(spentReading(r(40, 60), NOW)).toMatchObject({ fiveHour: { pct: 100 }, sevenDay: { pct: 60 } })
  expect(spentReading(r(97, 99.5), NOW)).toMatchObject({ fiveHour: { pct: 100 }, sevenDay: { pct: 99.5 } })
})

test('picks the signed-in login with the most room, never a spent or locked one', () => {
  const v = view(
    { '1': [95, 50], '2': [40, 80], '3': [10, 20], '4': [5, 5] },
    { '4': { kind: 'login-needed', why: 'sign-in expired' } },
  )
  expect(pickTarget(v, NOW)?.id).toBe('3')
  expect(pickTarget(view({ '1': [95, 50], '2': [91, 10] }), NOW)).toBeUndefined()
})

test('ranks logins by what they can serve now: the 5-hour room, nothing once the week is spent', () => {
  // A fresh session with a busy week beats a half-used session with a fresh week.
  expect(pickTarget(view({ '1': [95, 50], '2': [10, 80], '3': [50, 0] }), NOW)?.id).toBe('2')
  expect(availableNow({ fiveHour: { pct: 10, resetsAt: LATER }, sevenDay: { pct: 80, resetsAt: WEEK_END }, at: NOW }, NOW, LEAVE)).toBe(90)
  expect(availableNow({ fiveHour: { pct: 10, resetsAt: LATER }, sevenDay: { pct: 96, resetsAt: WEEK_END }, at: NOW }, NOW, LEAVE)).toBe(0)
  // Nor once the Fable week is spent, for a session on Fable; one on another model has the 5-hour room.
  const fableSpent = { fiveHour: { pct: 10, resetsAt: LATER }, sevenDay: { pct: 50, resetsAt: WEEK_END }, models: { Fable: { pct: 96, resetsAt: WEEK_END } }, at: NOW }
  expect(availableNow(fableSpent, NOW, LEAVE, 'Fable')).toBe(0)
  expect(availableNow(fableSpent, NOW, LEAVE)).toBe(90)
  // Reset since it was read: unknown, which the rotation counts as fresh.
  expect(availableNow({ fiveHour: { pct: 97, resetsAt: LATER }, at: NOW }, Date.parse(LATER) + 1, LEAVE)).toBeUndefined()
  expect(pickTarget(view({ '1': [95, 50], '2': [97, 10] }), NOW + 3 * 3600_000)?.id).toBe('2')
})

test('soonest reset moves to the login whose 5-hour window resets first, never a spent one; one with no window running comes last', () => {
  const resetsAt = (v: View, id: string, at: string | undefined) => {
    const r = v.readings[id]
    if (r?.fiveHour) r.fiveHour = { pct: r.fiveHour.pct, ...(at ? { resetsAt: at } : {}) }
  }
  const v = view({ '1': [95, 50], '2': [10, 10], '3': [60, 10], '4': [91, 10] }, {}, 'reset')
  resetsAt(v, '2', '2026-10-12T14:00:00Z')
  resetsAt(v, '3', '2026-10-12T11:00:00Z')
  resetsAt(v, '4', '2026-10-12T10:30:00Z')
  expect(pickTarget(v, NOW)?.id).toBe('3')
  // Login 3's window resets before the switch: no window is running, so it comes last.
  expect(pickTarget(v, Date.parse('2026-10-12T11:00:00Z') + 1)?.id).toBe('2')
  // Two resets at once: the more room wins.
  resetsAt(v, '2', '2026-10-12T11:00:00Z')
  expect(pickTarget(v, NOW)?.id).toBe('2')
})

test('a login whose plan reports no 5-hour window is ranked by its week: its room, and when it resets', () => {
  const weekOnly = (pct: number, resetsAt = WEEK_END): Reading => ({ sevenDay: { pct, resetsAt }, at: NOW })
  const v = view({ '1': [95, 50], '2': [0, 0], '3': [0, 0] })
  v.readings['2'] = weekOnly(60, '2026-10-16T03:00:00Z')
  v.readings['3'] = weekOnly(20, '2026-10-14T03:00:00Z')
  // Not 100% free each, which left the first on the list.
  expect(roomOf(v.readings['2'], NOW, LEAVE)).toBe(40)
  expect(pickTarget(v, NOW)?.id).toBe('3')
  v.readings['3'] = weekOnly(80, '2026-10-14T03:00:00Z')
  expect(pickTarget(v, NOW)?.id).toBe('2')
  // Soonest reset goes by when each week resets.
  expect(pickTarget({ ...v, rotateTo: 'reset' }, NOW)?.id).toBe('3')
  v.readings['3'] = weekOnly(95, '2026-10-14T03:00:00Z')
  expect(pickTarget({ ...v, rotateTo: 'reset' }, NOW)?.id).toBe('2')
  // Beside a login with a 5-hour window, each by its own limit.
  const mixed = view({ '1': [95, 50], '2': [0, 0], '3': [50, 10] })
  mixed.readings['2'] = weekOnly(70)
  expect(pickTarget(mixed, NOW)?.id).toBe('3')
  // A 5-hour window that reset since its reading stays fresh, not its week's room.
  expect(roomOf({ fiveHour: { pct: 97, resetsAt: LATER }, sevenDay: { pct: 60, resetsAt: WEEK_END }, at: NOW }, Date.parse(LATER) + 1, LEAVE)).toBeUndefined()
})

test('a limit hit before the usage shows it fills the window that limits the login, keeping its reset', () => {
  const five = { fiveHour: { pct: 40, resetsAt: LATER }, sevenDay: { pct: 60, resetsAt: WEEK_END }, at: NOW - 1 }
  expect(spentReading(five, NOW)).toEqual({ fiveHour: { pct: 100, resetsAt: LATER }, sevenDay: { pct: 60, resetsAt: WEEK_END }, at: NOW })
  expect(spentReading({ sevenDay: { pct: 60, resetsAt: WEEK_END }, at: NOW - 1 }, NOW)).toEqual({ sevenDay: { pct: 100, resetsAt: WEEK_END }, at: NOW })
  // No reading yet: the 5-hour window, as before.
  expect(spentReading(undefined, NOW)).toEqual({ fiveHour: { pct: 100 }, at: NOW })
})

test('reads each model\'s own week from the usage body\'s limits, and which one a session\'s model falls under', () => {
  const body = {
    five_hour: null,
    seven_day: { utilization: 80, resets_at: WEEK_END },
    limits: [
      { kind: 'weekly_all', group: 'weekly', percent: 80, resets_at: WEEK_END, scope: null },
      { kind: 'weekly_scoped', group: 'weekly', percent: 100, resets_at: WEEK_END, scope: { model: { id: null, display_name: 'Fable' }, surface: null } },
      // A limit on a surface, not a model, is not a model's week.
      { kind: 'weekly_scoped', group: 'weekly', percent: 50, resets_at: WEEK_END, scope: { model: null, surface: 'cowork' } },
    ],
  }
  const reading = readingFromUsage(body, NOW)
  expect(reading).toEqual({ sevenDay: { pct: 80, resetsAt: WEEK_END }, models: { Fable: { pct: 100, resetsAt: WEEK_END } }, at: NOW })
  const readings = { '1': reading ?? { at: NOW } }
  expect(scopeOf('claude-fable-5-2', readings)).toBe('Fable')
  expect(scopeOf('Fable 5.2', readings)).toBe('Fable')
  expect(scopeOf('claude-opus-5-5', readings)).toBeUndefined()
  expect(scopeOf(undefined, readings)).toBeUndefined()
  // By whole words: a week named with a version or the maker's name is still the model's; another version's is not.
  const named = (...names: string[]) => ({ '1': { models: Object.fromEntries(names.map(name => [name, { pct: 10 }])), at: NOW } })
  expect(scopeOf('claude-fable-5-2', named('Fable 5'))).toBe('Fable 5')
  expect(scopeOf('claude-fable-5-2', named('Claude Fable'))).toBe('Claude Fable')
  expect(scopeOf('claude-fable-5-2', named('Fable 4'))).toBeUndefined()
  expect(scopeOf('claude-fabled-1', named('Fable'))).toBeUndefined()
  expect(scopeOf('claude-fable-5-2', named('Fable', 'Fable 5'))).toBe('Fable 5')
})

test('a Fable session leaves at 95% of the Fable week and picks by the smaller room; an Opus session goes by the week alone', () => {
  const v = view({ '1': [0, 80], '2': [0, 10], '3': [0, 30] })
  const fable = (pct: number) => ({ Fable: { pct, resetsAt: WEEK_END } })
  const readings: Record<string, Reading> = {
    '1': { sevenDay: { pct: 80, resetsAt: WEEK_END }, models: fable(95), at: NOW },
    '2': { sevenDay: { pct: 10, resetsAt: WEEK_END }, models: fable(94), at: NOW },
    '3': { sevenDay: { pct: 30, resetsAt: WEEK_END }, models: fable(20), at: NOW },
  }
  const opus = { ...v, readings, model: 'claude-opus-5-5' }
  const onFable = { ...opus, model: 'claude-fable-5-2' }
  expect(shouldLeave(opus, NOW)).toBe(false)
  expect(shouldLeave(onFable, NOW)).toBe(true)
  // Account 2 has the most week left, but only 6% of its Fable week.
  expect(pickTarget(onFable, NOW)?.id).toBe('3')
  expect(pickTarget(opus, NOW)?.id).toBe('2')
  expect(roomOf(readings['2'], NOW, LEAVE, 'Fable')).toBe(6)
  expect(roomOf(readings['2'], NOW, LEAVE)).toBe(90)
  // With a 5-hour window, the smaller of what it can serve now and the Fable week.
  expect(roomOf({ fiveHour: { pct: 10, resetsAt: LATER }, sevenDay: { pct: 30, resetsAt: WEEK_END }, models: fable(70), at: NOW }, NOW, LEAVE, 'Fable')).toBe(30)
})

test('the next account frees up once the last of its spent windows resets: a window with room, soon as it resets, frees nothing', () => {
  // Both spent by the week; their 5-hour windows, a third used, reset in two hours.
  expect(nextReset(view({ '1': [30, 96], '2': [20, 97] }), NOW)).toBe(Date.parse(WEEK_END))
  // Spent by the 5-hour window alone: that one's reset.
  expect(nextReset(view({ '1': [95, 50], '2': [91, 10] }), NOW)).toBe(Date.parse(LATER))
  // An account with both windows spent frees up at the later reset; another's sooner one is the next.
  expect(nextReset(view({ '1': [95, 96] }), NOW)).toBe(Date.parse(WEEK_END))
  expect(nextReset(view({ '1': [95, 96], '2': [91, 10] }), NOW)).toBe(Date.parse(LATER))
  // A Fable session's Fable week counts, for it alone; nothing spent, nothing to wait for.
  const v = view({ '1': [30, 50] })
  const fable: View = { ...v, readings: { '1': { ...v.readings['1'], models: { Fable: { pct: 96, resetsAt: WEEK_END } }, at: NOW } }, model: 'claude-fable-5-2' }
  expect(nextReset(fable, NOW)).toBe(Date.parse(WEEK_END))
  expect(nextReset({ ...fable, model: 'claude-opus-5-5' }, NOW)).toBeUndefined()
  // A spent window that doesn't say when it resets: unknown.
  expect(nextReset({ ...v, readings: { '1': { fiveHour: { pct: 95 }, at: NOW } } }, NOW)).toBeUndefined()
})

test('a turn on Fable that hits a limit fills the Fable week where it is the fullest window, else the window that limits the login', () => {
  const r = { sevenDay: { pct: 80, resetsAt: WEEK_END }, models: { Fable: { pct: 96, resetsAt: WEEK_END } }, usageAt: NOW - 60_000, at: NOW - 1 }
  // Noted as a usage check's answer is, so a response another session reports doesn't put the older week back.
  expect(spentReading(r, NOW, 'Fable')).toEqual({ sevenDay: { pct: 80, resetsAt: WEEK_END }, models: { Fable: { pct: 100, resetsAt: WEEK_END } }, usageAt: NOW, at: NOW })
  expect(spentReading(r, NOW)).toEqual({ sevenDay: { pct: 100, resetsAt: WEEK_END }, models: { Fable: { pct: 96, resetsAt: WEEK_END } }, usageAt: NOW - 60_000, at: NOW })
  const five = { fiveHour: { pct: 85, resetsAt: LATER }, sevenDay: { pct: 30, resetsAt: WEEK_END }, models: { Fable: { pct: 40, resetsAt: WEEK_END } }, at: NOW }
  expect(spentReading(five, NOW, 'Fable')).toEqual({ ...five, fiveHour: { pct: 100, resetsAt: LATER } })
  // The week fuller than the Fable week: the turn more likely ran out of week, which sessions on other models must see too.
  const week = { fiveHour: { pct: 20, resetsAt: LATER }, sevenDay: { pct: 94, resetsAt: WEEK_END }, models: { Fable: { pct: 30, resetsAt: WEEK_END } }, at: NOW }
  expect(spentReading(week, NOW, 'Fable')).toEqual({ ...week, sevenDay: { pct: 100, resetsAt: WEEK_END } })
  expect(isSpent(spentReading(week, NOW, 'Fable'), NOW, LEAVE)).toBe(true)
  // Level, as all are once the windows reset: no reason to single the Fable week out.
  const level = { fiveHour: { pct: 0 }, sevenDay: { pct: 0, resetsAt: WEEK_END }, models: { Fable: { pct: 0, resetsAt: WEEK_END } }, at: NOW }
  expect(spentReading(level, NOW, 'Fable')).toEqual({ ...level, fiveHour: { pct: 100 } })
})

test('a new session starts where a 5-hour window hasn\'t started: Claude Code\'s login if it qualifies, else the week resetting soonest; claimed, short of week, or locked ones are passed over', () => {
  const soon = '2026-10-14T03:00:00Z'
  const later = '2026-10-16T03:00:00Z'
  const at = (v: View, id: string, five: number, week: number, weekResets: string) => {
    v.readings[id] = { fiveHour: { pct: five, ...(five > 0 ? { resetsAt: LATER } : {}) }, sevenDay: { pct: week, resetsAt: weekResets }, at: NOW }
  }
  const v = view({ '1': [0, 0], '2': [0, 0], '3': [0, 0], '4': [0, 0] })
  at(v, '1', 30, 40, later)
  at(v, '2', 0, 50, later)
  at(v, '3', 0, 20, soon)
  at(v, '4', 10, 5, soon)
  // Account 4's window is running; of 2 and 3, 3's week resets first.
  expect(pickStart(v, NOW, {})?.id).toBe('3')
  // Another new session claimed 3 a minute ago; ten minutes on, the claim has lapsed.
  expect(pickStart(v, NOW, { '3': NOW - 60_000 })?.id).toBe('2')
  expect(pickStart(v, NOW, { '3': NOW - 11 * 60_000 })?.id).toBe('3')
  // Too little of its week left: it would soon move on.
  at(v, '3', 0, 90, soon)
  expect(pickStart(v, NOW, {})?.id).toBe('2')
  // A login that needs a sign-in is no start.
  expect(pickStart({ ...v, health: { ...v.health, '2': { kind: 'login-needed', why: 'x' } } }, NOW, {})).toBeUndefined()
  // Claude Code's login, its own window not started, needs no switch.
  at(v, '1', 0, 40, later)
  expect(pickStart(v, NOW, {})?.id).toBe('1')
  // A window that reset since its reading hasn't started again as far as is known: once 1's and 4's have, 1 is the start.
  at(v, '1', 30, 40, later)
  expect(pickStart(v, NOW, { '2': NOW })).toBeUndefined()
  expect(pickStart(v, Date.parse(LATER) + 1, { '2': NOW })?.id).toBe('1')
  // A week-only plan has no 5-hour window to start.
  v.readings['3'] = { sevenDay: { pct: 20, resetsAt: soon }, at: NOW }
  expect(pickStart(v, NOW, {})?.id).toBe('3')
})

test('a new Fable session starts only where the Fable week has room too', () => {
  const v = view({ '1': [30, 40], '2': [0, 10], '3': [0, 20] })
  v.readings['2'] = { ...v.readings['2']!, sevenDay: { pct: 10, resetsAt: '2026-10-14T03:00:00Z' }, models: { Fable: { pct: 90, resetsAt: WEEK_END } } }
  expect(pickStart(v, NOW, {})?.id).toBe('2')
  expect(pickStart({ ...v, model: 'claude-fable-5-2' }, NOW, {})?.id).toBe('3')
})

test('a new session\'s move says what its reading tells: how old, where it isn\'t from now', () => {
  const at = NOW - 60_000
  expect(startWhy(undefined, NOW)).toBe('it had no usage reading yet')
  expect(startWhy({ sevenDay: { pct: 10, resetsAt: WEEK_END }, at }, NOW)).toBe('its week resets soonest')
  expect(startWhy({ fiveHour: { pct: 0 }, sevenDay: { pct: 10, resetsAt: WEEK_END }, at }, NOW)).toBe("its 5-hour window hadn't started")
  expect(startWhy({ fiveHour: { pct: 0 }, at: NOW - 125 * 60_000 }, NOW)).toBe("its 5-hour window hadn't started when read 2h 5m ago")
  // Read while a window ran that has ended since: what the account did after is not known.
  expect(startWhy({ fiveHour: { pct: 60, resetsAt: LATER }, at }, Date.parse(LATER) + 60_000)).toBe('its 5-hour window had reset since it was read 2h 2m ago')
})

test('a reading says its age once it is old, and of its Fable week alone where responses keep the rest current', () => {
  const week = { pct: 40, resetsAt: WEEK_END }
  expect(readingAge(undefined, false, NOW)).toBeUndefined()
  expect(readingAge({ sevenDay: week, at: NOW - 19 * 60_000 }, false, NOW)).toBeUndefined()
  expect(readingAge({ sevenDay: week, at: NOW - 25 * 60_000 }, false, NOW)).toBe('read 25m ago')
  // An idle account's: what is known is when it was read, not when a session last used it.
  expect(readingAge({ sevenDay: week, at: NOW - 2 * 3600_000 }, true, NOW)).toBe('read 2h 0m ago; read again once a session uses the account')
  // In use while Anthropic rate limits the usage checks: responses report the week, and the Fable week stays as read.
  const fable = { Fable: { pct: 60, resetsAt: WEEK_END } }
  expect(readingAge({ sevenDay: week, models: fable, usageAt: NOW - 40 * 60_000, at: NOW - 5_000 }, false, NOW)).toBe('Fable read 40m ago')
  expect(readingAge({ sevenDay: week, models: fable, usageAt: NOW - 60_000, at: NOW - 5_000 }, false, NOW)).toBeUndefined()
  expect(readingAge({ sevenDay: week, usageAt: NOW - 40 * 60_000, at: NOW - 5_000 }, false, NOW)).toBeUndefined()
})

test('says how long ago, in minutes, hours or days', () => {
  expect(agoText(NOW - 40 * 60_000, NOW)).toBe('40m ago')
  expect(agoText(NOW - 125 * 60_000, NOW)).toBe('2h 5m ago')
  expect(agoText(NOW - 76 * 3600_000, NOW)).toBe('3d 4h ago')
  expect(agoText(NOW + 60_000, NOW)).toBe('0m ago')
})

test('a reading keeps the model weeks of whichever reading asked the usage endpoint last, and says when it last told all that endpoint tells', () => {
  const fable = (pct: number) => ({ Fable: { pct, resetsAt: WEEK_END } })
  const asked: Reading = { sevenDay: { pct: 40, resetsAt: WEEK_END }, models: fable(60), usageAt: NOW - 600_000, at: NOW - 600_000 }
  // A response's report, or an older version's reading: the week as it is now, the Fable week as last asked.
  const report: Reading = { sevenDay: { pct: 45, resetsAt: WEEK_END }, at: NOW }
  expect(withModelWeeks(report, asked)).toEqual({ sevenDay: { pct: 45, resetsAt: WEEK_END }, models: fable(60), usageAt: NOW - 600_000, at: NOW })
  expect(withModelWeeks(report, undefined)).toBe(report)
  // The later answer wins, whichever side has it, and one with no model weeks takes them away.
  const later: Reading = { sevenDay: { pct: 45, resetsAt: WEEK_END }, models: fable(70), usageAt: NOW, at: NOW }
  expect(withModelWeeks(later, asked)).toBe(later)
  expect(withModelWeeks(asked, { sevenDay: { pct: 50 }, usageAt: NOW, at: NOW })).toEqual({ sevenDay: { pct: 40, resetsAt: WEEK_END }, usageAt: NOW, at: NOW - 600_000 })
  // Never asked: unknown. With a model week: when asked. Without: when read, a response's report serving.
  expect(usageReadAt(report)).toBeUndefined()
  expect(usageReadAt(withModelWeeks(report, asked))).toBe(NOW - 600_000)
  expect(usageReadAt({ sevenDay: { pct: 45 }, usageAt: NOW - 600_000, at: NOW })).toBe(NOW)
})

test('next in list moves to the login after the one in use, wrapping, past spent and locked ones', () => {
  const at = (activeId: string, v: View) => pickTarget({ ...v, activeId }, NOW)?.id
  const v = view({ '1': [10, 10], '2': [95, 10], '3': [20, 10], '4': [80, 10] }, {}, 'order')
  expect(at('2', v)).toBe('3')
  expect(at('4', v)).toBe('1')
  expect(at('3', v)).toBe('4')
  expect(at('2', view({ '1': [10, 10], '2': [95, 10], '3': [91, 10], '4': [80, 10] }, {}, 'order'))).toBe('4')
  expect(at('2', view({ '1': [10, 10], '2': [95, 10], '3': [20, 10], '4': [0, 0] }, { '3': { kind: 'login-needed', why: 'x' } }, 'order'))).toBe('4')
})

test('a stored rotation choice is kept when known, else the soonest reset', () => {
  expect(rotateToFrom('order')).toBe('order')
  expect(rotateToFrom('off')).toBe('off')
  expect(rotateToFrom('room')).toBe('room')
  expect(rotateToFrom('nope')).toBe('reset')
  expect(rotateToFrom(undefined)).toBe('reset')
})

test('a window whose reset time has passed since its reading is unknown, and not spent', () => {
  expect(windowPct({ pct: 97, resetsAt: LATER }, Date.parse(LATER) + 1)).toBeUndefined()
  expect(windowPct({ pct: 97, resetsAt: LATER }, NOW)).toBe(97)
  expect(isSpent({ fiveHour: { pct: 97, resetsAt: LATER }, at: NOW }, Date.parse(LATER) + 1, LEAVE)).toBe(false)
})

test('reads the usage endpoint body as /usage serves it', () => {
  const body = {
    five_hour: { utilization: 39.0, resets_at: '2026-10-12T12:10:00.246761+00:00', locked_reason: null },
    seven_day: { utilization: 55.0, resets_at: '2026-10-18T03:00:00.246781+00:00', locked_reason: null },
    seven_day_opus: null,
  }
  expect(readingFromUsage(body, NOW)).toEqual({
    fiveHour: { pct: 39, resetsAt: '2026-10-12T12:10:00.246761+00:00' },
    sevenDay: { pct: 55, resetsAt: '2026-10-18T03:00:00.246781+00:00' },
    at: NOW,
  })
})

test('a stored login whose refresh token ran out needs a sign-in', () => {
  const blob = (refreshTokenExpiresAt: number) =>
    JSON.stringify({ claudeAiOauth: { accessToken: 't', refreshToken: 'r', expiresAt: NOW + 1000, refreshTokenExpiresAt } })
  expect(healthOf(credentialFrom(blob(NOW - 1)), NOW)).toEqual({ kind: 'login-needed', why: 'sign-in expired' })
  expect(healthOf(credentialFrom(blob(NOW + 1000)), NOW).kind).toBe('ok')
  expect(healthOf(credentialFrom('not json'), NOW)).toEqual({ kind: 'login-needed', why: 'not signed in' })
})

test('reads who a token signs in from the profile endpoint body: its email and organization', () => {
  const body = {
    account: { uuid: 'a-1', email: 'you@example.com', full_name: 'You' },
    organization: { uuid: 'o-1', name: 'Acme', organization_type: 'claude_team', rate_limit_tier: 'default_raven', seat_tier: 'team_standard' },
  }
  expect(identityFromProfile(body)).toEqual({ email: 'you@example.com', orgId: 'o-1', orgName: 'Acme' })
  expect(identityFromProfile({ account: { email: 'you@example.com' } })).toEqual({ email: 'you@example.com' })
  expect(identityFromProfile({ organization: { uuid: 'o-1' } })).toBeUndefined()
  expect(identityFromProfile(null)).toBeUndefined()
})

test('a stored sign-in carries its plan, which Claude Code reads to tell a Team seat, and the refresh token a new sign-in replaces', () => {
  const text = JSON.stringify({ claudeAiOauth: { accessToken: 't', refreshToken: 'r', expiresAt: NOW, subscriptionType: 'team' } })
  expect(credentialFrom(text)).toEqual({ accessToken: 't', expiresAt: NOW, refreshToken: 'r', plan: 'team' })
})

test('names keychain entries as Claude Code does', async () => {
  expect(await keychainItem('')).toBe('Claude Code-credentials')
  // sha256("/Users/tester/.claude/accounts/2") starts with these 8 hex digits.
  expect(await keychainItem('/Users/tester/.claude/accounts/2')).toBe(`Claude Code-credentials-${EXPECTED_SLOT2_HASH}`)
})

const EXPECTED_SLOT2_HASH = 'a296c876'

test('names credentials files as Claude Code does where there is no keychain', () => {
  expect(credentialsFile('', '/home/tester')).toBe('/home/tester/.claude/.credentials.json')
  expect(credentialsFile('', undefined)).toBeUndefined()
  expect(credentialsFile('', '')).toBeUndefined()
  expect(credentialsFile('/home/tester/.claude/accounts/2', undefined)).toBe('/home/tester/.claude/accounts/2/.credentials.json')
  // Claude Code keeps it in the directory's NFC spelling, which Linux tells apart from others.
  expect(credentialsFile('/home/rene\u0301/.claude/accounts/2', undefined)).toBe('/home/ren\u00e9/.claude/accounts/2/.credentials.json')
})

test('the normal login lives in the session\'s CLAUDE_CONFIG_DIR when one is set, as Claude Code keeps it', async () => {
  expect(storageDir('', undefined)).toBe('')
  expect(storageDir('', '')).toBe('')
  expect(storageDir('', '/home/tester/.claude-work')).toBe('/home/tester/.claude-work')
  expect(storageDir('/home/tester/.claude/accounts/2', '/home/tester/.claude-work')).toBe('/home/tester/.claude/accounts/2')
  expect(credentialsFile(storageDir('', '/home/tester/.claude-work'), '/home/tester')).toBe('/home/tester/.claude-work/.credentials.json')
  expect(await keychainItem(storageDir('', '/Users/tester/.claude/accounts/2'))).toBe(`Claude Code-credentials-${EXPECTED_SLOT2_HASH}`)
})

test('a session started with its own config directory as the secure storage one is on the normal login', () => {
  expect(slotFromEnv(undefined, undefined)).toBe('')
  expect(slotFromEnv('', '/home/tester/.claude-work')).toBe('')
  expect(slotFromEnv('/home/tester/.claude-work', '/home/tester/.claude-work')).toBe('')
  expect(slotFromEnv('/home/tester/.claude-work/accounts/2', '/home/tester/.claude-work')).toBe('/home/tester/.claude-work/accounts/2')
  expect(slotFromEnv('/home/tester/.claude/accounts/2', undefined)).toBe('/home/tester/.claude/accounts/2')
})

test('each config directory keeps its added accounts in a folder of its own', () => {
  expect(accountsDir(undefined, '/home/tester')).toBe('/home/tester/.claude/accounts')
  expect(accountsDir('', '/home/tester')).toBe('/home/tester/.claude/accounts')
  expect(accountsDir('/home/tester/.claude-work', '/home/tester')).toBe('/home/tester/.claude-work/accounts')
  expect(accountsDir('C:\\Users\\tester\\.claude-work', undefined)).toBe('C:\\Users\\tester\\.claude-work/accounts')
  expect(accountsDir(undefined, undefined)).toBeUndefined()
})

test('room left is colored green with all of it, through yellow, to red with none', () => {
  expect(roomColor(100)).toBe('#36e236')
  expect(roomColor(50)).toBe('#e2e236')
  expect(roomColor(0)).toBe('#e23636')
})

test('a pie fills by quarters', () => {
  expect([0, 12, 13, 50, 87, 88, 100].map(pie)).toEqual(['○', '○', '◔', '◑', '◕', '●', '●'])
  expect(pie(undefined)).toBe('·')
})

test('a braille cell fills from one dot to eight', () => {
  expect([0, 14, 50, 93, 100].map(braille)).toEqual(['⡀', '⣀', '⣦', '⣿', '⣿'])
})

test('a stored footer look keeps what it knows and defaults the rest', () => {
  expect(footerStyleFrom({ session: 'pie', week: 'nope', weekPercent: false, active: 'bright', fill: 'used' })).toEqual({
    session: 'pie',
    week: 'bars',
    sessionPercent: true,
    weekPercent: false,
    active: 'lines',
    fill: 'used',
  })
  expect(footerStyleFrom(undefined)).toEqual({ session: 'braille', week: 'bars', sessionPercent: true, weekPercent: true, active: 'lines', fill: 'left' })
})

test('a switch Claude Code\'s security policy refuses is told from any other failure', () => {
  const refused = 'HooksError: account-rotator: $.env.set: env (managed): CLAUDE_SECURESTORAGE_CONFIG_DIR is not for plugins outside policy to change'
  expect(isPolicyRefusal(new Error(refused))).toBe(true)
  expect(isPolicyRefusal(refused)).toBe(true)
  expect(isPolicyRefusal(new Error('HooksError: account-rotator: $.env.set: timed out'))).toBe(false)
  expect(isPolicyRefusal(undefined)).toBe(false)
})

test('a session that can\'t switch says to stop a background session, which /exit leaves running, and to resume this conversation by its id', () => {
  const onSeat = { ...view({ '1': [10, 10], '2': [100, 30] }), activeId: '2', sessionId: 'session-1', isSwitchBlocked: true }
  expect(restartSteps(onSeat)).toBe('Quit (in a background session, /stop: /exit only detaches), then run: claude --resume session-1')
  expect(restartSteps({ ...onSeat, sessionId: undefined })).toMatch(/then run: claude --continue$/)
  expect(blockedAdvice(onSeat)).toMatch(/keeps a session on a Team or Enterprise seat once it has used it\. To move on: Quit \(in a background session, \/stop: \/exit only detaches\), then run: claude --resume session-1\. Not \/restart/)
  expect(blockedAdvice(onSeat)).not.toMatch(/\/login/)
  // Started on a seat as Claude Code's login: a personal sign-in there first, or the new session starts on the seat again.
  const onLogin = { ...view({ '1': [100, 30], '2': [10, 10] }), sessionId: 'session-1', isSwitchBlocked: true }
  expect(blockedAdvice(onLogin)).toMatch(/Fix: \/login with your personal \(Pro or Max\) account\. Quit .*claude --resume session-1\.$/)
  // Spent where it can't leave, while another login has room: what to do.
  expect(stuckText(onSeat, NOW)).toBe(
    "Account 2 is out of usage, and this session can't switch accounts. Quit (in a background session, /stop: /exit only detaches), then run: claude --resume session-1",
  )
  expect(stuckText(onLogin, NOW)).toMatch(/^Account 1 is out of usage, and this session can't switch accounts\. \/login with your personal \(Pro or Max\) account\. Quit /)
  // Free to switch, with room, or with nowhere to go: nothing to say.
  expect(stuckText({ ...onSeat, isSwitchBlocked: false }, NOW)).toBeUndefined()
  expect(stuckText({ ...onSeat, activeId: '1' }, NOW)).toBeUndefined()
  expect(stuckText({ ...view({ '1': [95, 30], '2': [100, 30] }), activeId: '2', isSwitchBlocked: true }, NOW)).toBeUndefined()
})

test('a browser call found no browser when Claude Code says so as an error or as a whole result, or the list of browsers is empty; not when a page mentions it', () => {
  const words = 'Browser extension is not connected: the OAuth token Claude Code is using belongs to a different claude.ai account.'
  expect(isUnansweredCall('mcp__claude-in-chrome__tabs_context_mcp', words, true)).toBe(true)
  expect(isUnansweredCall('mcp__claude-in-chrome__tabs_context_mcp', words, false)).toBe(true)
  expect(isUnansweredCall('mcp__claude-in-chrome__tabs_context_mcp', `Error: ${words}`, false)).toBe(true)
  expect(isUnansweredCall('mcp__claude-in-chrome__get_page_text', `Troubleshooting\n\nIf you see "${words}", sign in again.`, false)).toBe(false)
  expect(isUnansweredCall('mcp__claude-in-chrome__list_connected_browsers', '[]', false)).toBe(true)
  expect(isUnansweredCall('mcp__claude-in-chrome__list_connected_browsers', '[{"deviceId":"d"}]', false)).toBe(false)
  expect(isUnansweredCall('mcp__claude-in-chrome__get_page_text', '[]', false)).toBe(false)
})

test('reads a Retry-After header as seconds or an HTTP date, from now', () => {
  expect(retryAfter('120', NOW)).toBe(120_000)
  expect(retryAfter(new Date(NOW + 30 * 60_000).toUTCString(), NOW)).toBe(30 * 60_000)
  expect(retryAfter(new Date(NOW - 60_000).toUTCString(), NOW)).toBe(0)
  expect(retryAfter('soon', NOW)).toBeUndefined()
  expect(retryAfter('', NOW)).toBeUndefined()
  expect(retryAfter(undefined, NOW)).toBeUndefined()
})

test('counts the browsers Claude in Chrome lists, and knows its words for none answering', () => {
  // With several, Claude Code adds words of its own: the list is whichever block is one.
  const two = '[{"deviceId":"a"},{"deviceId":"b"}]'
  expect(browsersIn([{ text: two }, { text: '2 browsers are connected. Use select_browser to pick one.' }])).toBe(2)
  expect(browsersIn([{ text: '2 browsers are connected. Use select_browser to pick one.' }, { text: two }])).toBe(2)
  expect(browsersIn([{ text: 'Browser extension is not connected.' }])).toBeUndefined()
  expect(browsersIn([])).toBeUndefined()
  expect(browsersFrom('[{"deviceId":"d","name":"Browser 1","osPlatform":"macOS","isLocal":true}]')).toBe(1)
  expect(browsersFrom('[]')).toBe(0)
  expect(browsersFrom('Browser extension is not connected.')).toBeUndefined()
  expect(isNoBrowser('Browser extension is not connected. Please ensure the Claude browser extension is installed and running')).toBe(true)
  expect(isNoBrowser("[Claude in Chrome] Claude in Chrome isn't paired with your browser (reported by the extension, unverified: account_mismatch)")).toBe(true)
  expect(isNoBrowser('Tab 12 no longer exists')).toBe(false)
})

test('the notes about Claude in Chrome say what the mod does now and what to tell the user, never /login', () => {
  const accounts = [
    { id: '1', slot: '', email: 'one@example.com' },
    { id: '2', slot: '/h/.claude/accounts/2', email: 'two@example.com' },
  ]
  const base = { ...view({ '1': [10, 10], '2': [10, 10] }), accounts, chromeAccountId: '1', activeId: '2', sessionId: 'session-1' }
  const onTwo = { ...base, chrome: { as: '2', isPaired: false, hasFailed: true } }
  expect(chromeNote(onTwo, 'connecting')).toBe(
    'Claude in Chrome connected as Claude account 2 (two@example.com) and found no browser. ' +
      "The account-rotator mod is now connecting it as Claude account 1 (one@example.com), the account the user's Chrome extension is signed in to, which takes under a minute. " +
      "End your turn now: you'll get a message once it's connected. Don't suggest /login: it doesn't fix this.",
  )
  expect(chromeNote(base, 'held')).toMatch(/^The account-rotator mod is connecting Claude in Chrome as Claude account 1 \(one@example\.com\).* End your turn now/)
  // Tried for the extension, the account it connects as is the one being tried.
  expect(chromeNote({ ...base, chromeConnecting: '2' }, 'held')).toMatch(/^The account-rotator mod is connecting Claude in Chrome as Claude account 2 \(two@example\.com\)/)
  // A subagent tries again itself: the message once it's connected goes to the main loop.
  expect(chromeNote(base, 'held', true)).toMatch(/ Wait a minute, then make the browser call again\.$/)
  expect(chromeNote(onTwo, 'unconnected', true)).toMatch(/Say in your report that the user press Connect above the prompt\. Don't suggest/)
  expect(chromeNote(onTwo, 'unconnected')).toBe(
    "Claude in Chrome isn't connected as Claude account 1 (one@example.com), the account the user's Chrome extension is signed in to, and the account-rotator mod couldn't connect it just now. " +
      "Ask the user to press Connect above the prompt. You'll get a message once it's connected. Don't suggest /login: it doesn't fix this.",
  )
  expect(chromeNote(onTwo, 'no-browser')).toMatch(/^No Chrome extension answers as Claude account 1 \(one@example\.com\), the account picked for it in the Claude accounts panel: .* If it is another account, they press Use for Chrome or Try to connect next to it .* If it matches, they restart Chrome and press Connect above the prompt\./)
  const blocked = { ...onTwo, isSwitchBlocked: true }
  expect(chromeNote(blocked, 'blocked')).toMatch(
    /Claude Code doesn't let this session switch accounts\. Tell the user that to use Chrome, they quit Claude Code \(in a background session, with \/stop: \/exit only detaches\) and run `claude --resume session-1` in a terminal/,
  )
  // Connected as the extension's account in a session that can't move: no Connect to press, Chrome to open.
  expect(chromeNote({ ...blocked, chrome: { as: '1', isPaired: false } }, 'no-browser')).toMatch(/If it matches, they restart Chrome, then you try again\./)
  expect(chromeNote({ ...onTwo, chromeAccountId: undefined }, 'unset')).toMatch(/doesn't know which one that is\. Ask the user to press Use for Chrome or Try to connect next to it under Chrome in the Claude accounts panel/)
  for (const kind of ['held', 'connecting', 'no-browser', 'blocked', 'unset', 'unconnected', 'signed-out', 'unready'] as const) expect(chromeNote(onTwo, kind)).not.toMatch(/Run \/login|run \/login/)
})

test('Claude in Chrome is on the account picked for the extension only where its connection was made as it, or the first one will be', () => {
  const base = { ...view({ '1': [10, 10], '2': [10, 10] }), chromeAccountId: '2', activeId: '1' }
  // None picked, or no Claude in Chrome: nothing to hold to.
  expect(isChromeOnPick({ ...base, chromeAccountId: undefined }, true)).toBe(true)
  expect(isChromeOnPick({ ...base, hasChrome: false }, true)).toBe(true)
  // Connected: as the account picked, or not.
  expect(isChromeOnPick({ ...base, chrome: { as: '2', isPaired: true } }, true)).toBe(true)
  expect(isChromeOnPick({ ...base, chrome: { as: '2', isPaired: false, hasFailed: true } }, true)).toBe(true)
  expect(isChromeOnPick({ ...base, chrome: { as: '1', isPaired: true } }, true)).toBe(false)
  // A connection reconnected, or made over a move, is no one's until Connect asks.
  expect(isChromeOnPick({ ...base, activeId: '2', chrome: { isPaired: false } }, true)).toBe(false)
  // Not connected yet: the first call connects as the account the session is on, once a move has landed.
  expect(isChromeOnPick({ ...base, activeId: '2' }, true)).toBe(true)
  expect(isChromeOnPick({ ...base, activeId: '2' }, false)).toBe(false)
  expect(isChromeOnPick(base, true)).toBe(false)
})

test('Claude Code takes the account question\'s variable as on as it reads its own switches: 1, true, yes or on, in any case', () => {
  for (const on of ['1', 'true', 'TRUE', ' yes ', 'on']) expect(isEnvOn(on)).toBe(true)
  for (const off of [undefined, '', '0', 'false', 'off', 'no', '2']) expect(isEnvOn(off)).toBe(false)
})

test('Claude Code asks before a conversation goes on as another account from 2.1.339 on; a version that can\'t be read is taken not to', () => {
  expect(asksAccount('2.1.338')).toBe(false)
  expect(asksAccount('2.1.339')).toBe(true)
  expect(asksAccount('2.1.346-dev.20261214.t101500.sha1a2b3c4')).toBe(true)
  expect(asksAccount('2.2.0')).toBe(true)
  expect(asksAccount('3.0.1')).toBe(true)
  expect(asksAccount('2.0.999')).toBe(false)
  expect(asksAccount(undefined)).toBe(false)
  expect(asksAccount('unknown')).toBe(false)
})

test('the line above the prompt says in one short sentence that the rotation needs the variable, or the restart left, and links the README\'s section on why', () => {
  const base: View = { ...view({ '1': [20, 30], '2': [10, 20] }), sessionId: 'abc' }
  const see = ' See https://github.com/ivokund/claude-account-rotator#claude-codes-account-question'
  const mayAsk = (fix: 'add' | 'restart' | 'none'): View => ({ ...base, accountDialog: { fix, settingsFile: '~/.claude/settings.json' } })
  expect(dialogText(mayAsk('add'))).toBe(`Account rotator can't switch accounts automatically until CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1 is set.${see}`)
  expect(dialogText(mayAsk('add'), false)).toBe("Account rotator can't switch accounts automatically until CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1 is set.")
  expect(dialogText(mayAsk('restart'))).toBe(`Account rotator can't switch accounts automatically in this window until it restarts (quit, then claude --resume abc).${see}`)
  const asked = (fix: 'add' | 'restart' | 'none'): View => ({ ...base, accountDialog: { fix, settingsFile: '~/.claude/settings.json', isAsked: true } })
  expect(dialogText(asked('add'))).toBe(`Account rotator won't switch this window: Claude Code asks first, until CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1 is set.${see}`)
  expect(dialogText(asked('none'))).toBe(`Account rotator won't switch this window: Claude Code asks before it goes on as another account.${see}`)
  // The pane's box says the problem in a sentence.
  expect(dialogProblem(mayAsk('add'))).toBe("Since 2.1.339, Claude Code asks before a conversation goes on as another account, and sends nothing until you answer, so the rotation can't switch accounts automatically.")
  expect(dialogProblem(asked('add'))).toBe('Claude Code asked before this conversation went on as another account, so the rotation leaves this window where it is.')
  expect(dialogProblem(asked('none'))).toBe(
    'Claude Code asked before this conversation went on as another account, though CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG was set as it started, so the rotation leaves this window where it is.',
  )
})

test('a window Claude Code asked about moves nowhere by itself: Chrome connects only on its own account, and says why; one it may ask about still moves', () => {
  const asks: View = { ...view({ '1': [20, 30], '2': [10, 20] }), sessionId: 'abc', chromeAccountId: '2', accountDialog: { fix: 'add', settingsFile: '~/.claude/settings.json', isAsked: true } }
  expect(canMove(view({ '1': [20, 30] }))).toBe(true)
  expect(canMove({ ...asks, accountDialog: { fix: 'add', settingsFile: '~/.claude/settings.json' } })).toBe(true)
  expect(canMove(asks)).toBe(false)
  expect(canConnectChrome(asks)).toBe(false)
  expect(canConnectChrome({ ...asks, activeId: '2' })).toBe(true)
  expect(unconnectableKind(asks)).toBe('asks')
  expect(unconnectableKind({ ...asks, isSwitchBlocked: true })).toBe('blocked')
  expect(chromeNote(asks, 'asks')).toMatch(/Tell the user: To let the rotation switch this window, add .* then run: claude --resume abc\. That brings this conversation back with Chrome connected\. Don't suggest \/login: it doesn't fix this\.$/)
  expect(stuckText({ ...asks, readings: { ...asks.readings, '1': { fiveHour: { pct: 100, resetsAt: LATER }, at: NOW } } }, NOW)).toBe(
    'Account rotator: account 1 is out of usage, and Claude Code asks before this conversation goes on as another. Use now next to account 2 and send a message, then pick "Copy to … and continue".',
  )
})

test('once Claude Code sent nothing, the person is told the window went back, or what to pick at their next message', () => {
  const asked: View = { ...view({ '1': [20, 30], '2': [10, 20] }), activeId: '2', accountDialog: { fix: 'add', settingsFile: '~/.claude/settings.json', isAsked: true } }
  expect(refusedText(asked, { id: '1', slot: '' })).toBe(
    'Account rotator: Claude Code sent nothing as account 2, as it asks first, so this window is back on account 1 and Claude carries on in about 30 seconds. The rotation won\'t switch it again.',
  )
  expect(refusedText(asked, { id: '1', slot: '' }, false)).toBe('Account rotator: Claude Code sent nothing as account 2, as it asks first, so this window is back on account 1. The rotation won\'t switch it again.')
  expect(refusedText(asked, undefined)).toBe(
    'Account rotator: Claude Code sent nothing as account 2, as it asks first. At your next message, "Copy to … and continue" goes on as account 2. Exit Claude Code, its first answer, and Esc close the window.',
  )
})

test('a turn Claude Code sent nothing for, as it asks before the conversation goes on as the account in use, is told from other failures', () => {
  expect(isOwnerRefusal('invalid_request', 'This session belongs to another account, so nothing was sent. Send a message to choose which account to use.')).toBe(true)
  expect(isOwnerRefusal('invalid_request', 'Your prompt is too long')).toBe(false)
  expect(isOwnerRefusal('rate_limit', 'This session belongs to another account')).toBe(false)
  expect(isOwnerRefusal('invalid_request', undefined)).toBe(false)
})
