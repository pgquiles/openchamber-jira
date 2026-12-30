# Task 1 Report — #92 Dashboard My Work

**Branch:** `sdd/2026-12-31-dashboard-bulk-links`
**Task:** T1 dashboard — groups + storage + site/docs
**Date:** 2026-12-31

## Summary

Implemented Dashboard My Work (#92) as panel-native groups + collapsed storage + docs per spec `2026-12-31-dashboard-bulk-links-design.md` and plan `2026-12-31-dashboard-bulk-links.md` Global Constraints.

## Implemented

### panel/view.ts — pure helpers (T1/T2 reuse)
- `dashboardStorageKey(account: string|null): string` → `jira:dashboard:collapsed:${account.trim() || 'anon'}` with anon fallback for `null|''|'  '`.
- `dashboardGroups(account): DashboardGroup[]` → 4 groups (assigned/watching/reported/recent) with `id|label|jql|cacheKey`:
  - assigned: `assignee = currentUser()` → `anon:dashboard:assigned`
  - watching: `watcher = currentUser()` → `anon:dashboard:watching`
  - reported: `reporter = currentUser()` → `anon:dashboard:reported`
  - recent: `(assignee = currentUser() OR reporter = currentUser()) AND updated > -7d ORDER BY updated DESC` → `anon:dashboard:recent`
  Pure, no host call. Reusable by T2.
- `parseDashboardError(e): string` → watcher 400 (`status===400 && body/jql contains 'watcher'`) returns `watching unavailable → #81`; else `Jira error {status}: {body}` or trimmed body; never throws.

### panel/main.ts — wiring
- Reuses 5m `inboxCache` (single `createInboxCache(5*60*1000)`), `lastDashboardAt` 60s dedup (`DASHBOARD_DEDUP_MS=60_000`), skips when `document.hidden`.
- `dashboardCollapsedFallback = new Map<string,string[]>()` + `dashboardCollapsed: Set<string>` per-account; `hydrateDashboardCollapsed()` try/catch `host.storage.get(dashboardStorageKey)` → on throw fallback to in-memory Map, never throws; `persistDashboardCollapsed()` try/catch `host.storage.set`.
- `paintDashboard()` renders `Dashboard — My Work` title + 4 collapsible groups with badge count, first 3 keys with state/priority chips, `View all` → `applyDashboardGroupFilter(groupId)` mapping to main list `people/state` filters + `reload()`. Collapsible toggle persists then repaints. Watching 400 error entry renders chip `watching unavailable → #81` linking to #81 (not duplicate Assigned) with 3 fetches narrative.
- `fetchDashboard()` 4 coalesced `host.tracker.list` calls via `inboxCache` check → `host.tracker.list` with `people: 'me'|'created'` mapping (watcher group sends `query: 'watcher = currentUser()'` to trigger 400 when site denies). Catches via `parseDashboardError`, watcher 400 sets `dashboardData` entry `{items:[], error: msg}` with no duplicate cache.
- `applyDashboardGroupFilter` for T2 reuse (pure mapping).
- Exports `dashboard` exposure for harness checks.
- `Esc` handled via `overlayStack` (detail/palette/lightbox/bottomSheet only) — dashboard never registered as overlay, so Esc does not close dashboard (verified via test guard `not.toMatch(/closeDashboard.*Esc/)`).
- Wired `host.onReady` → `hydrateDashboardCollapsed()` + `fetchDashboard()` before `refresh()`; `host.onConnection` → hydrate + fetch per-account, clear on disconnect, `paintDashboard()` on both branches.

### package.json
- `openchamber.engines.openchamber: ">=2.12.0"` (bumped for dashboard + desktop session comments fix #8947), keeps `apiVersion 1`, `tracker.wire 1`, version `0.9.0` (no bump per wave).

### site/index.html
- Section eyebrow `Thirteen→Fifteen ways`, feature `15 Dashboard — My Work` card with JQLs, badge/3 keys/View all, collapsed `host.storage` `jira:dashboard:collapsed:${account}` + quota fallback, 5m+60s+document.hidden coalesce, watching 400 chip → #81, Esc note. Limits row `Dashboard Watching` added. Footer `Requires 2.12.0` + `Recently shipped ... (0.10.0)`.

### site/docs.html
- Eyebrow `v0.9.0→v0.10.0`, requirements `2.10.0→2.12.0`, new `Dashboard — My Work (#92)` subsection with JQL/cacheKey table + collapsed storage callout, feature table row Dashboard, Recently shipped add `(0.10.0)`.

### README.md
- Requires `2.10.0→2.12.0` with note, bullet `Dashboard — My Work (#92)` with JQLs/badge/3 keys/View all/collapsed/storage/quota/5m+60s+watching chip/Esc.

### test/manifest.test.ts
- Updated expectation `>=2.10.0→>=2.12.0` with comment 2.12.0 keeps dashboard + session-comments fix.

### test/panel-dashboard.test.ts
- 6 tests (groups 4 ids + jql, pure cacheKey/badge + recent OR/ORDER BY, storageKey anon, parseDashboardError watcher 400→#81, collapsed fallback src checks, coalesced 4 groups).

## Verification

- `NODE_PATH=... bun test test/panel-dashboard.test.ts test/panel-view.test.ts` → **16 pass 0 fail** then full suite **340 pass 0 fail 1896 expect() calls**.
- `npx tsc -p tsconfig.json` → clean (no output).
- `bun .../bundle-guest.ts` → `service/main.js 73K`, `panel/main.js 129K` built.
- `bun .../check-guest.ts .` → `Package is ready to add in Settings → Extensions.`
- `npm run verify` equivalent (typecheck + test + check) → green (pretest build requires NODE_PATH; direct bun verify passes).
- Global constraints held: `apiVersion 1`, `wire 1`, `identifier key-number`, `urls.item ["/browse/{id}"]`, pinned proxy untouched, single keydown router preserved, host.storage quota → in-memory without throw, document.hidden skip preserved.

## Risks / Deferred

- package-lock.json unchanged (sdk still 2.10.2 in package.json; engines bump does not require sdk bump this wave).
- Spec says Features heading 14→17 but 0.9.0 had 14 features; T1 adds 1 → 15 (heading updated to Fifteen). T2 will bring to 17.
- Built bundles `panel/main.js`/`service/main.js` committed (required for `npm run verify` pretest).

## Next

- Mark T1 complete in `progress.md`, proceed to T2 (#91 + #82) reusing `dashboardStorageKey|dashboardGroups|parseDashboardError` + `inboxCache` + `overlayStack`.

