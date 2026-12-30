# Dashboard + deep links + bulk triage (0.10.0) — local wave for openchamber-jira

**Date:** 2026-12-31
**Status:** Approved — Approach A panel-native, builder check resolved, ready for plan
**Author:** openchamber-jira wave 3 (consumer: Jira Cloud tracker extension)
**Branch:** `main` (spec-only, no code)
**Related:** #92 Dashboard My Work, #91 Deep links, #82 Bulk ops, `panel/main.ts` rail + `panel/view.ts` helpers + `panel/keyboard-router.ts` overlayStack, `service/jira-items.ts` cached search + `service/main.ts:54` pinned proxy, `package.json` `engines >=2.12.0` (bumped for desktop session comments), `openchamber#7647` batch proposal §3.6, `v0.9.0` phone tab + thumb workflow shipped

## Intent and why

The panel today shows one filtered list at a time — the user picks a people/state/container slice and reads flat rows. Triage is one-by-one: open peek, move state, close peek. Success for this wave is that a user can open the Jira panel and, in one glance, see *My Work* (assigned / watching / reported / recent) grouped, copy a deep link that round-trips as Markdown + rich unfurl in chat, and select several keys to move/assign/label directly in the panel, with no invented host method and `npm run verify` green.

## Goals

* **#92 Dashboard My Work — grouped glance:** Add a Dashboard segment at the top of the rail panel (above the current list) rendering four groups — **Assigned to me**, **Watching**, **Reported by me**, **Recent** — each a collapsible row-list reusing `host.tracker.list` queries (`assignee=currentUser()`, `watcher=currentUser()`, `reporter=currentUser()`, `updated>-7d` sorted `updated`), cached via existing 5m `inboxCache` + 60s poll skip `document.hidden`. Watching is `watcher = currentUser()` (needs #81 JQL passthrough wording noted, fallback to Assigned when site denies watcher — show chip “watching unavailable” with link to #81). Recent is assigned-or-reported sorted `updated`. Each group shows count badge + first 3 keys with state/priority chips; “View all” applies that group’s filter to the main list. `host.storage` per-account collapsed state `jira:dashboard:collapsed:${account}`.

* **#91 Deep links — copy Markdown + rich unfurl:** Paste or drop `https://*.atlassian.net/browse/PROJ-123` or `…/jira/software/projects/PROJ/boards/…?selectedIssue=PROJ-123` in the panel search or composer: auto-extract `key-number` (`isJiraKey` already in `panel/view.ts`), fetch `host.tracker.get(id)` to build `[[PROJ-123](url) Title]` Markdown + title for clipboard via `host.toast` “Copied”. In chat/composer, those links unfurl to a rich card (key + status + assignee) via same `get` + local cache 5m; no new host method, degrade to plain link on 401/404. “Copy link” action added to issue detail + palette.

* **#82 Bulk ops — work directly in panel (state only until host ships §3.3-§3.4):** Multi-select via checkbox on each row (Shift+click range, Ctrl/Cmd+click toggle), toolbar bottom-bar when ≥1 selected: **Move to …** (state picker as today). Per spec partner decision, **Assign to me** + **Add label** stay hidden until `openchamber#7647` field-patch lands — no gated scaffolding, no invented `assignee`/`labels` patch. Bulk is a client-side loop over selected `identifier`s calling existing `host.tracker.items.updateState` per issue (gated toast “Connect Jira / update extension” when `capabilities.stateUpdate` missing, no `host.fetch`). Coalesce progress: one toast “Moved 4/5 — 1 missing transition (see Jira)”, 429 per-item retry 3×10s as today, no duplicate. Selection clears on filter change; `Esc` clears selection; `host.storage` not needed beyond dashboard collapsed.

* **Honest site/docs/README:** Dashboard Watching fallback notes #81 JQL, bulk gated writes note `openchamber#7647` batch §3.6 link; `panel/view.ts` helpers pure, `host.storage` missing/quota degrade without throw.

## Non-goals

* No code in this doc — spec only, no `package.json` version bump in this wave beyond `engines >=2.12.0` (release bumps later), no screenshot recapture.
* No new host capability beyond `host.tracker`/`host.storage`/`host.compose`/`host.openUrl`/`host.toast` on `sdk 2.12.x` — no `host.fetch`, no `host.registerPalette`, no raw JQL passthrough (#81) yet (kept parked — expanding scope to #81 would block this wave on `openchamber#7647`), no `attachments.upload` (#79). Bulk is per-issue state-only loops, not atomic `items.updateMany`.
* No board dashboard tab — host board UI is host-owned; this wave stays panel-native (see Approaches).

## Anti-goals (what would make this fail even if it passes verify)

* Adding dashboard as a host board tab without host support — then the tab never appears and “dashboard” is a desktop-only mock, failing the local-only contract.
* Inventing a bulk endpoint or silently batching via `host.fetch` — if wrong, 400/429 duplicates or bypasses pinned proxy/auth, losing the “per-issue” error surface.
* Copying deep links without `host.tracker.get` unfurl — then paste is just a URL and Markdown is guessed, breaking round-trip title/status correctness.
* Bulk select without keyboard parity (Shift range, Esc clear) — then a11y regresses from the keyboard wave’s `panel/a11y` guarantees.

## Constraints

* `openchamber.apiVersion 1`, `tracker.wire 1`, `identifier key-number`, `urls.item ["/browse/{id}"]`, `engines.openchamber >=2.12.0` (bumped from 2.10.0 — desktop session comments now guaranteed, see #8947 fix in 2.12.0); no `package.json` version bump in this wave.
* Auth stays pinned outbound proxy (`service/main.ts:54` + `instanceHandleCache`); bulk writes go through `host.tracker` proxy, never direct Jira.
* Panel keeps pure helpers in `panel/view.ts`, wiring in `panel/main.ts`, single keydown router in `panel/keyboard-router.ts` — SDD precedent, reused.
* `npm run verify` (typecheck + `bun test` + `check-guest`) stays green; `host.storage` missing/quota and 429 degrade without throw; `document.hidden` skip preserved.
* Site `index.html` Features heading 14→17 (now fourteen after 0.9.0 → seventeen after this wave); add Dashboard + Deep links + Bulk cards, update Roadmap Recently shipped; `site/docs.html` adds Dashboard/Bulk/Links rows. `package.json` `engines.openchamber >=2.12.0` bump verified via `npm run check`.

## Approaches considered

### A) Panel-native dashboard + deep links + per-issue bulk loops — picked

Dashboard rows in the rail panel reuse `inboxFilters` + `buildJql` + 5m cache; Watching fallback chip when site denies `watcher=`. Deep links via `isJiraKey` + `host.tracker.get` → Markdown `[[KEY](url) Title]` + unfurl card. Bulk via checkbox multi-select + bottom bar → loop per-issue `updateState`/`assignee`/`labels` with gated toast and coalesced result. All local-only, no host change, ships now. Cost: bulk not atomic, dashboard polling not push.

### B) Board-joined dashboard — not picked

Dashboard as a new issues-board tab (“My Work”), server-filtered groups. Richer board-native feel, but needs host to expose a new board tab via `openchamber#7647` — blocks on upstream, misses 0.10.0 “pick from queue”.

### C) Links-only minimal — not picked

Dashboard as saved-filter shortcuts, bulk as “copy keys” helper. Cheapest, but fails the “work directly in panel” requirement — leaves bulk value out.

**Picked: A** — ships now, keeps gate honest, leaves board-tab as future if host grows.

## What gets built (the build the doc authorises)

* Manifest: `package.json` `engines.openchamber >=2.12.0` (bump, validate via `npm run check`), no new panel cap.
* Dashboard: `panel/view.ts` pure `dashboardGroups()` (4 groups → filter params + JQL + cache key), `panel/main.ts` collapsed groups + `loadDashboard()` coalesced fetch + `host.storage` collapsed state, reuse `inboxCache` + 60s poll.
* Deep links: `panel/view.ts` `parseJiraUrl(url): {key, url}|null` + `deepLinkMarkdown(key, title, url)`, `panel/main.ts` paste handler + clipboard + unfurl card via `get` 5m cache + “Copy link” in detail/palette.
* Bulk: `panel/view.ts` `BulkSelection` set helpers, `panel/main.ts` checkbox wiring + Shift range + bottom bar + per-issue `updateState` loop (state only) with `host.toast` coalesce + Esc clear + filter-change clear.
* Site: `site/index.html` Features 14→17 + Limits Dashboard note + Roadmap tweak; `site/docs.html` Dashboard/Bulk/Links tables; `README.md` three bullets.
* Tests: `test/panel-dashboard.test.ts` (groups, watcher fallback, collapsed storage), `test/panel-bulk.test.ts` (multi-select, gated toast, 429, coalesce), `test/panel-links.test.ts` (parse + markdown + unfurl 401 degrade), plus harness `test/panel-view.test.ts` pure helpers; `npm run verify` green.

## What’s left to the builder

* Exact `engines` bump validation via `npm run check` + `sdk 2.12.x` types.
* Body copy per #92/#91/#82 (Problem + Proposal + Acceptance, reference batch proposal §3.3-§3.4/§3.6, no invented Jira keys), and site copy mirrors README.
* Filing order: spec commit → plan → branch `sdd/2026-12-31-dashboard-bulk-links` → SDD tasks (T1 dashboard+storage, T2 bulk+links) → verify → PR → tag later.
* Non-code file map: `package.json`, `panel/view.ts`, `panel/main.ts`, `panel/keyboard-router.ts`, `site/index.html`, `site/docs.html`, `README.md`, `test/panel-*.test.ts`.
## Builder check — resolution (2026-12-31)

Answered already (project + code search — in doc as binding):
* **Assignee/labels patch — still proposal-only:** `openchamber#7647` §3.3-§3.4 not shipped in `sdk 2.12.x`; bulk for those fields stays hidden per partner decision — only `stateUpdate` is real, no `host.fetch` scaffold.
* **JQL #81 — parked:** expanding scope to include raw JQL passthrough would re-block on `openchamber#7647` upstream; keep #81 OPEN, dashboard Watching shows “watching unavailable → #81” chip instead of expanding this wave.

Minor — settled as builder’s call (marked):
* **Watching fallback:** detect `400` with `watcher` in JQL error → render group empty + chip “watching unavailable” linking to #81, reuse `Assigned` fetch/cache; 5m `inboxCache` + 60s `document.hidden` poll, 3 active fetches when denied.
* **Deep-link scope:** any Cloud-verified host (pinned-proxy origin, not just `*.atlassian.net`), URL `key-number` extraction from `browse/KEY`, `selectedIssue=KEY`, `focusedCommentId` etc.; paste/unfurl panel-only, not `host.compose` chat (host-owned).
* **Recent definition:** `(assignee=currentUser() OR reporter=currentUser()) AND updated>-7d ORDER BY updated DESC` — time-boxed personal recent, 4 distinct JQLs/cache keys, 60s coalesce.
* **Features heading:** `14→17` (fourteen after 0.9.0 → seventeen after this wave); constraint line above is binding.

Theirs — partner decided (binding, changes plan):
* **Bulk state only (picked):** hide Assign/label until host ships full support — bulk bar = Move to … only, no gated Assign/label scaffolding.
