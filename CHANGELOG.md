# Changelog

What each version of the account rotator changed. To get each one as Claude Code starts, turn on auto-update: in `/plugin`, open **Marketplaces**, pick **claude-account-rotator** and choose **Enable auto-update**. To update by hand, run `claude plugin marketplace update claude-account-rotator`, then `claude plugin update account-rotator@claude-account-rotator`, and start a new session.

## 0.8.1 - 2026-12-19

- **Says what Team and Enterprise seats allow now.** Since mid-December 2026, Claude Code keeps a session on a Team or Enterprise seat once the session has used it: the mod can move a session onto a seat once, not off it. The notice now says so, and what to do: resume the conversation in a new session, which starts on your `/login`. The README's [Team and Enterprise accounts](README.md#team-and-enterprise-accounts) gives two settings that lift the lock, both tested; we don't recommend either.

## 0.8.0 - 2026-12-15

- **Uses more of each week.** The rotation used to leave an account with 5% of its week left, room that is lost when the week resets. It now leaves with 1% by default. **Usage based rotation** in the panel picks when, under **When**: **session has** and **or week has** 10%, 5% or 1% left. A 5-hour window still defaults to 10%, as its room comes back within hours. Fable's week follows the week's setting.
- **Spends the last few percent when nothing else has room.** With every account past its mark, the window stays on its account until that one runs out, then moves to the account with the most left before its limit and asks Claude to carry on. Before, the turn just stopped. **Rotate now** moves there at once.
- **Use now lets you spend an account to its limit.** **Use now** on an account past its mark keeps the window there until that account hits its limit, and the panel says so under it. Before, the rotation moved the window away again at its next request. **Use now** on an account with room leaves it to the rotation once it runs low, as before.
- **Usage based rotation comes first in the panel**, as rows of choices: **When** the session or the week has so much left, **move to** soonest reset, most room, next in list or disabled, and **On startup** stay on Claude Code's login or move to an account with a fresh session. The lines of prose above the accounts are gone; a Team or Enterprise seat as Claude Code's login is still warned about there. The panel ends with the mod's version.
- **A limit hit counts the right window as spent.** A turn that hit its limit marked the account's 5-hour window full, even where its week was the one nearly gone, and only where its reading wasn't already past the mark. Now it marks the week where that is likelier, and marks the account whenever its reading isn't already full, so the rotation moves on.

## 0.7.0 - 2026-12-14

- **Set `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG` for switching to keep working.** Since Claude Code 2.1.339, a conversation that goes on as another account than the one it started on sends nothing until you answer a question whose first answer, **Exit Claude Code**, closes the window, and its subagents fail. Every switch the rotation makes is such a move, so a session left to work alone stopped there. Add `"CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG": "1"` under `"env"` in `~/.claude/settings.json`, then restart open windows with `claude --resume <id>`. More in [Claude Code's account question](https://github.com/ivokund/claude-account-rotator#claude-codes-account-question).
- **Says when it's missing.** A window on Claude Code 2.1.339 or later without it says so in one line above the prompt, with a link to the README, and with a ⚠ in the footer. A box at the top of the panel gives the line to add, the file it goes in, and the command that restarts the window; once your settings have it, the box says only the restart is left. The rotation still tries, as Claude Code turns the question on in stages.
- **Goes back where Claude Code asks.** Where Claude Code sends nothing after a switch the rotation made, the window goes back to the account before, and Claude carries on about 30 seconds later. A notification says so, and the rotation leaves that window where it is from then on: once its account runs out, a notification says to press **Use now** and pick **Copy to … and continue**. After **Use now**, the window stays where you put it, and a toast says which answer goes on.

## 0.6.0 - 2026-12-01

- **Claude uses only the Chrome you picked.** With the Claude extension in several Chrome profiles, each signed in to another account, Claude could drive whichever profile matched the account its window was on, not the one picked under **Chrome** in the panel. A browser call over any other connection now waits, about 40 seconds, while the mod connects Claude in Chrome as the picked account, and then Claude carries on. A call made as a window opens waits for the window's own **Connect**. A subagent's call waits too, and is told to try again in a minute. A window Claude Code stops from switching gets no other profile's Chrome: the line above the prompt gives the command that brings the conversation back where it can connect.
- **Connect no longer claims a connection it didn't make.** Pressing Esc while Chrome connected kept Claude Code from reconnecting it, yet the mod said Claude in Chrome was connected as the picked account and marked it **in use**, while Claude drove the other profile. The mod now says Chrome didn't move, claims no account, and connects it at Claude's next browser call.
- **Says why Chrome won't connect.** Where **Connect** can't connect (Chrome closed, the picked account needing a sign-in, a reconnect that failed), a toast and the line above the prompt say so, with **Connect** to try again, also when the browser call was made as the window opened. The mod tries on Claude's behalf once a turn, so a Connect that keeps failing doesn't move the window back and forth.
- **Two Chromes on one account count as connected.** With two Chrome profiles signed in to the same account, **Connect** said it failed.
- **Use now, Rotate now and Remove wait for Connect.** A move during Connect's visit had it ask as the wrong account, and its way back undid the move. They are hidden while it runs, and a press from a panel drawn just before says to press again once it's done.
- **Good to know.** After sleep or a network change, Claude Code reconnects Claude in Chrome by itself, as the account the window is on, which the mod can't see. With the extension in several profiles, quit and run `claude --resume <id>` to connect the picked one again.

## 0.5.3 - 2026-11-28

- **`/clear`, `/resume` and `/branch` keep the window's account.** Each starts a new session in the same window, and the mod lost track of it: the footer and the band went blank, and when they came back the mod took the window to be on account 1. So the footer marked the wrong account, and the usage of the account really in use was saved as account 1's, for every window to see. The window now keeps its footer, its account and a switch still on its way.
- **A switch made as the mod starts is kept.** A switch made just as the mod started, at a window's opening or a reload of its code, could be undone: the window went back to the account before, or the footer marked one account while the window sent as another.
- **A switch back that fails says so.** When a switch didn't take and the mod couldn't point the window back either, it said it had switched back. It now says the window couldn't be pointed back, and where Claude Code refused, that the window can't switch.
- **A reload of the mod leaves Claude in Chrome connected.** After an update or a settings change, the mod connected Claude in Chrome again as at a window's opening: a ~35 s visit to the extension's account and a reconnect, though the connection was fine. Only a window opening connects now.
- **No stray "Continue where you left off" after `/clear`.** After a usage limit or **Connect**'s visit, the mod asks Claude to carry on once the switch lands, about 35 s later. A `/clear`, `/resume` or `/branch` in between sent that into the new conversation.

Thanks to @mhamri (#9).

## 0.5.2 - 2026-11-23

- **Each `CLAUDE_CONFIG_DIR` keeps its own accounts.** With the mod installed in two Claude homes, say `~/.claude` and one started with `CLAUDE_CONFIG_DIR=~/.claude-work`, both put added accounts in `~/.claude/accounts/<n>`. Account 2 of one home was account 2 of the other: signing it in from one home signed in the other's, and **Remove** in one signed the other's out. Added accounts now go in the `accounts` folder of the session's own config directory. Accounts added before keep the folder they have, so one that two homes already share stays shared. To split it, **Remove** it in the second home and add it again there, then **Sign in** to it again in the first, since **Remove** signed it out.
- **A home started with `CLAUDE_CONFIG_DIR` reads its own login.** The mod read account 1, Claude Code's login, from `~/.claude` whatever the session's config directory, while Claude Code read it from that directory. So the panel named the `~/.claude` login and showed the usage of the login really in use under its name: one account running out showed another as spent too. The mod now reads account 1 where Claude Code does, as do the `claude auth` commands it runs for it. A session Claude Code starts with its secure storage set to its own config directory is on account 1 too, not a new account.
- **A stale account name no longer blocks a sign-in.** The older version could save the wrong name for account 1 in a `CLAUDE_CONFIG_DIR` home. Signing in another account as that name then failed with "that was account 1 again". Before the mod says so now, it asks the other account's own login who it is. If that login is someone else, the mod renames that account and keeps the new sign-in.
- **Works on Windows.** The mod finds the home folder from `USERPROFILE` where `HOME` isn't set, as Claude Code does.

Thanks to @mhamri (#6).

## 0.5.1 - 2026-11-20

- **An idle window moves on again when its account runs low.** After a switch, a window with nothing going on shows the new account in use and waits for its next request to confirm it. Until then the rotation left it alone, so a window moved to an account that other windows then used up stayed there, and its next prompt could run into the limit. Now, once readings show that account low, the window moves on like any other. Claude.ai connectors and artifacts follow the account a window sits on, as after any switch. The idea comes from Nathan Broadbent's fork.
- **Use now holds until your next request.** An account you pick with **Use now** stays the window's until it sends something, low or not. It could be lost before that: when the pick had to wait a few minutes for a token to refresh, when Claude in Chrome connected in between, or when you picked the account the window was still really on.
- **Idle windows no longer ask every minute whether a switch landed.** Only a request makes Claude Code read the new sign-in, so an idle window had nothing new to learn, yet it asked Anthropic once a minute for as long as it idled. It now asks once a request has gone out. The routine usage check every 10 minutes is unchanged. This also follows a fix in Nathan Broadbent's fork.
- **A switch that didn't take goes back to the right account.** When a switch never lands, the mod points the window back and says so. After two switches in a row it could instead say the switch "has not shown in responses", go on showing the wrong account in use, and record its usage under that account. It now goes back to the account the window really uses. And a prompt sent at the very moment the mod was checking can no longer be told its switch did not take.

## 0.5.0 - 2026-11-19

- **Knows Fable's week.** Fable has a week of its own inside each account's week: Fable use counts toward both, other models only toward the week. A session on Fable now also moves on once its account's Fable week is down to 5%, and goes where both weeks have room; a session on another model isn't moved by it. The panel shows each account's Fable week under its week, the footer shows a Fable session whichever of the two is fuller, and the band above the prompt says when every account is near its Fable limit. The mod follows the model of your main conversation, `/model` included. This comes from Nathan Broadbent's fork of the rotator. Thanks, Nathan!
- **New windows can start on a fresh 5-hour window.** Under **Usage based rotation**, the new **Start on** picks where a new window starts: **Claude Code's login**, as before and still the default, or **a fresh 5-hour window**. With that, a window opening on Claude Code's login moves to an account whose 5-hour window hasn't started, so windows start early and refill early: Claude Code's login itself when its window hasn't started, else the account whose week resets soonest, with at least 15% of its week left. It reads the accounts' usage first, and the toast says why it moved, and how old the reading was for an account it couldn't read. Windows opened one after another spread over such accounts. Only a window that has just opened moves. Where the token of Claude Code's login ran out overnight, the window moves within a minute of its first request.
- **Good to know about Start on.** Claude.ai connectors and artifacts go out as the account a window moved to, as after any switch: a window loads its connectors for the account it opened on, so ones that only exist there may not answer. A Team or Enterprise seat counts like any other account, and a window that starts on one can be blocked from switching like one the rotation moved there.
- **The panel says how old a reading is.** A reading older than 20 minutes says its age under the account, as does a Fable week that old while responses keep the rest current. An account no session has used lately can't be read at all, and the panel says it is read again once a session uses it.
- **"The next frees up in…" names the right time.** With every account spent, the band named the soonest reset of any window with usage on it, even one with room left, which frees nothing. It now says when the first spent account really frees up.
- **A switch Claude Code holds back is said at once.** In a session that takes its settings from its organization, Claude Code can hold a switch back without refusing it. The mod showed that switch as under way, and only minutes later that it did not take. It now says right away that the session can't switch, as on a Team seat.

## 0.4.2 - 2026-11-18

- **Accounts on a plan with no 5-hour window rotate by their week.** Ultra plans report a week alone, and the rotation counted such an account as fully free with no reset time: **most room** and **soonest reset** both took the first one on the list, and a usage limit hit there marked a 5-hour window the plan doesn't have. Now the week decides for such an account: the room it has left, when it resets, and a limit hit fills it. Accounts with a 5-hour window rotate as before.
- **A dropped Claude in Chrome connection is caught however Claude Code reports it.** Claude Code sometimes reports a browser call that found no browser as an ordinary result, not an error, and `list_connected_browsers` can list none. The mod took both as a browser answering, so it never reconnected. Now both count as no browser, and the mod reconnects as it does after the error.
- **Rate-limited usage checks wait as long as Anthropic asks.** After a rate-limited check, every session waited 5 minutes. When Anthropic's answer asks for longer, they now wait that long, up to an hour, and the panel says when checks resume.

These come from Nathan Broadbent's fork of the rotator. Thanks, Nathan!

## 0.4.1 - 2026-11-18

- **Cancel during a browser sign-in now ends it cleanly.** Pressing **Cancel** while a **Sign in** or **+ Add an account** waited on the browser showed "Something went wrong: TypeError…", and the account stayed at "signing in…" with **Cancel** still up. Now the usual "Sign-in for Claude account N did not finish." toast shows, and the account offers **Sign in** again. Thanks to @andrest (#3).

## 0.4.0 - 2026-11-18

- **The footer's in-use mark blinks, and the panel says switching, until a switch lands.** Claude Code goes on sending the old account's sign-in for up to 30 seconds after a switch, so claude.ai actions taken then, like publishing an artifact, still belonged to the old account while the footer already showed the new one in use. Now the footer's mark (the tile, the lines, or the bright column) blinks, and the panel says **switching** in place of **in use**, for at most 35 seconds: until the mod sees the session send the new account (it asks Anthropic whose sign-in the session holds), or, in a session with nothing going on, until Claude Code will read the new sign-in before its next request. The toast that says which account the session switched to shows then, not as the switch starts. If the first request after still goes out as the old account, the session goes back to it, as before.
- **An account read before its window reset shows as unknown, not as fresh.** Such a reading said nothing of the usage since, but the footer drew it as 100% left: an account at 99% looked unused. Now its glyph shows `·`, and the panel says the window reset and wasn't read since.
- **Far fewer usage checks.** Every session checked every account every 10 minutes, and Anthropic began rate limiting the checks, so readings went stale with no sign. Sessions now share readings: an account read in the last 5 minutes by any session isn't checked again. After a rate-limited check, every session waits 5 minutes, and the panel says so.

## 0.3.2 - 2026-11-10

- **A window no longer opens on a spent account to connect Claude in Chrome.** Each window used to move to the account picked in the **Chrome** box for about 35 seconds as it opened, whatever usage that account had left, so a prompt sent then hit its limit. Now, while that account is out of usage, or while no browser answered as it last time but one did as another account, the window stays on its own account, and Claude in Chrome connects at the first browser call that finds no browser.
- **A window that can't switch says what to do once its account runs out.** On a Team or Enterprise seat where Claude Code blocks switching, the line above the prompt, a toast and a notification name the spent account and give the command that brings the conversation back in a session that can switch.
- **In a background session, the advice is now `/stop`, then `claude --resume <id>`.** `/exit` only detaches, so the session went on running on the blocked account, and `claude --resume` opened it again as it was.

## 0.3.1 - 2026-11-10

- **A usage limit hit just after a switch no longer marks the account switched to as spent.** For about 30 seconds after a switch, Claude Code still sends the account it left, so a limit hit then is usually that one's. Before, the new account showed 0% left in the footer and the session moved on again. Now the rotator checks both accounts' usage, stays on the new one while it has room, and continues the turn once the switch lands. A sign-in rejected in those seconds no longer marks the new account as needing a sign-in either.

## 0.3.0 - 2026-10-16

- **Other accounts** at the top of the panel's **Chrome** box lists the accounts no Chrome extension is known to answer as, each with **Try to connect**: for a Chrome opened on another account after the window started. The accounts that answer have **Use for Chrome**.
- **A press keeps an account only once a browser answers as it.** If none does, Claude in Chrome goes back to the account picked before, and a toast says what to check. This replaces **Use this account**, which made any account the extension's, and listed it as active, though no browser answered.
- **The box lists every account a browser answered as the last time the mod connected as it,** where before it kept only the one picked. One whose Chrome has closed leaves the list once a press or a new window finds no browser there.

## 0.2.1 - 2026-10-16

- **The Chrome box lists every account until an extension answers,** so you pick the extension's straight away: **Look for Chrome on another account** is gone. Once a browser has answered as an account, the box lists those, and the one picked for it.
- **A window that can't switch accounts says so in the Chrome box,** with the command that brings the conversation back in a session that can: `claude --resume <id>`.

## 0.2.0 - 2026-10-16

Every copy installed before this one said 0.1.0, whatever it held, so `claude plugin update` never offered an update. Updating once brings everything below.

- **Usage based rotation** in the panel picks where the session moves: by default the account whose 5-hour window resets soonest, so room about to refill is used before it does; else the one with the most room, or the next in the list; or disabled, which leaves switching to you.
- **Team and Enterprise seats.** Where Claude Code's security default stops a session from switching, the mod says so once, with why and how to get a session that can switch, marks the footer, and stops trying. **Use now** gives the same answer instead of an error. The README's [Team and Enterprise accounts](README.md#team-and-enterprise-accounts) lists the ways around it, best first.
- **Claude in Chrome stays connected** as the account its extension is signed in to. Pick it with **Use this account** in the panel's **Chrome** box. Each window connects there as it opens, whatever usage that account has left, reconnects by itself after a drop, and **Connect** above the prompt does it by hand. When no extension answers, the panel says what to check.
- **Shows the account really in use.** When responses minutes after a switch still show the old account's usage, the footer and panel go back to it, and the rotation leaves the other account be for the session.
- **Follows `/login`.** An account whose sign-in turns out to be another listed account's asks for its own again, and the session moves off it; one signed in as an account not on the list becomes that account. The panel's second line names Claude Code's own login, and whether it is personal or a Team or Enterprise seat.
- **Linux.** Sign-ins are read from each account's `.credentials.json`, where Claude Code keeps them there.
- **The footer's looks:** bars, pies or braille; the account in use between lines, on a tile or with the rest dimmed; room left or what is used. The panel adds **Rotate now**, notices became toasts, and the footer is the way into the panel: `/accounts` is gone.

## 0.1.0 - 2026-10-12

The first version: each account's usage under the prompt, and a session that moves to another account before the one in use runs out.
