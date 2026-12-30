# Dashboard + deep links + bulk triage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship #92 dashboard + #91 deep links + #82 bulk state-only as local-only wave on sdk 2.12.x — dashboard groups, paste unfurl, checkbox bulk Move, site/docs honest.

**Architecture:** Panel-native: dashboard groups reuse `host.tracker.list` + 5m `inboxCache` + 60s `document.hidden` coalesce; deep links via `panel/view.ts` pure `parseJiraUrl` + `deepLinkMarkdown` + `get` cache; bulk via checkbox Shift-range + bottom bar looping `host.tracker.items.updateState` gated, single `createKeyboardRouter` + `overlayStack` (no second keydown), per-account `host.storage` for collapsed dashboard only.

**Tech Stack:** TypeScript 7, Bun, @openchamber/sdk 2.12.x (`mountList/mountButton/host.storage/host.openUrl/host.toast/host.tracker`), happy-dom harness, `panel/view.ts` pure helpers.

**Spec:** `docs/superpowers/specs/2026-12-31-dashboard-bulk-links-design.md`

## Global Constraints

* `openchamber.apiVersion 1`, `tracker.wire 1`, `identifier key-number`, `urls.item ["/browse/{id}"]`, `engines.openchamber >=2.12.0` (bumped for desktop session comments), no `package.json` version bump in this wave.
* `host.tracker`/`host.storage`/`host.compose`/`host.openUrl`/`host.toast` only — no `host.registerPalette`/`host.fetch`, no raw JQL passthrough (#81 parked), no `attachments.upload` (#79), bulk state-only hidden Assign/label.
* Pinned proxy `service/main.ts:54` + `instanceHandleCache`; `<img>` never direct `attachment/content/{id}`.
* Single `document.addEventListener('keydown')` via `panel/keyboard-router.ts` — bulk/dashboard reuse `pushOverlay`/`overlayStack`, preserve `Ctrl/Cmd+Shift+O/C/S` + `altKey` guard.
* `npm run verify` (typecheck + `bun test` + `check-guest`) green; `host.storage` missing/quota → in-memory, `document.hidden` + 429 degrade without throw.

## Review Focus

* Dashboard Watching `watcher=currentUser()` 400 when site denies — expect chip “watching unavailable → #81” not duplicate Assigned, 3 fetches then.
* Paste unknown host URL with `PROJ-123` inside — expect no unfurl, plain link, no error toast.
* Bulk select → filter change mid-select — expect selection cleared, bar hidden, no stale `identifier` write.
* Bulk Move 4/5 with one `transition` 400 — expect coalesced toast “Moved 4/5 — 1 missing transition”, no duplicate.
* `host.storage get/set throw (quota)` for dashboard collapsed — expect in-memory fallback, no throw, group stays collapsed in session.

---

### Task 1: #92 dashboard — groups + storage + site/docs

**Files:**
- Modify: `panel/view.ts`
- Modify: `panel/main.ts`
- Modify: `site/index.html`
- Modify: `site/docs.html`
- Modify: `README.md`
- Modify: `package.json`
- Test: `test/panel-dashboard.test.ts`
- Test: `test/panel-view.test.ts`

**Interfaces:**
- Consumes: `inboxFilters`, `host.tracker.list`, `host.storage`, `inboxCache`, `document.hidden` coalesce.
- Produces: `dashboardGroups(account): DashboardGroup[]`, `dashboardStorageKey(account): string`, `parseDashboardError(e): string` for T2 reuse.

- [ ] **Step 1: Write failing test for dashboard groups + watcher fallback + collapsed storage**

```ts
test('dashboard groups + watcher fallback', async () => {
  const { dashboardGroups } = await import('../panel/view.ts');
  const groups = dashboardGroups('me');
  expect(groups.map(g=>g.id)).toEqual(['assigned','watching','reported','recent']);
  expect(groups.find(g=>g.id==='watching')!.jql).toContain('watcher');
})
test('dashboard collapsed storage fallback', async () => { /* host.storage.get throws → in-memory */ })
```

- [ ] **Step 2: Run test — expect fail**

Run: `bun test test/panel-dashboard.test.ts -v`
Expected: FAIL `dashboardGroups not exported`

- [ ] **Step 3: Implement `dashboardGroups` + `dashboardStorageKey` in `panel/view.ts`**

Export `dashboardGroups(me:string|null): DashboardGroup[]` → 4 groups with `jql` (`assignee=currentUser()`, `watcher=currentUser()`, `reporter=currentUser()`, `(assignee=currentUser() OR reporter=currentUser()) AND updated>-7d ORDER BY updated DESC`) + `cacheKey` + `badge`. Pure, no host call. Export `dashboardStorageKey(account)` → `jira:dashboard:collapsed:${anon}` + `parseDashboardError`.

- [ ] **Step 4: Implement dashboard wiring in `panel/main.ts`**

Reuse `inboxCache` 5m + `lastDashboardAt` 60s dedup, skip `document.hidden`, fetch 4 groups coalesced (watcher 400 → chip “watching unavailable → #81” with 3 fetches), render collapsible groups above list with badge + 3 keys + “View all” applying filter, `host.storage` per-account collapsed with in-memory Map fallback on throw, `Esc` does not close dashboard (only detail/palette).

- [ ] **Step 5: Update `package.json` engines to `>=2.12.0`**

Change `openchamber.engines.openchamber` to `>=2.12.0`, keep `apiVersion 1`, `sdk 2.10.2` (or 2.12.x if needed), no version bump.

- [ ] **Step 6: Update docs for dashboard**

`site/index.html`: Feature 15 Dashboard card + Limits row watching fallback; `site/docs.html`: Dashboard table + collapsed note; `README.md`: Dashboard bullet.

- [ ] **Step 7: Run tests — expect pass**

Run: `bun test test/panel-dashboard.test.ts test/panel-view.test.ts -v`
Expected: PASS (groups, watcher chip, collapsed fallback, hidden skip).

- [ ] **Step 8: Verify**

Run: `npm run verify`
Expected: PASS (typecheck + 334+ pass + check-guest ready)

- [ ] **Step 9: Commit**

```bash
git add panel/view.ts panel/main.ts package.json package-lock.json site/index.html site/docs.html README.md test/panel-dashboard.test.ts test/panel-view.test.ts
git commit -m "feat(panel,site): dashboard My Work (#92) — groups + collapsed storage + docs"
```

### Task 2: #91 deep links + #82 bulk state-only — paste unfurl + checkbox bar

**Files:**
- Modify: `panel/view.ts`
- Modify: `panel/main.ts`
- Modify: `panel/keyboard-router.ts`
- Modify: `site/index.html`
- Modify: `site/docs.html`
- Modify: `README.md`
- Test: `test/panel-links.test.ts`
- Test: `test/panel-bulk.test.ts`

**Interfaces:**
- Consumes: `dashboardGroups`/`dashboardStorageKey` from T1, `isJiraKey`, `host.tracker.get/list`, `host.toast`, `overlayStack`.
- Produces: `parseJiraUrl(url:string): {key,url}|null`, `deepLinkMarkdown(key,title,url): string` (panel/view.ts pure).

- [ ] **Step 1: Write failing test for deep-link parse + bulk gated**

```ts
test('parseJiraUrl extracts key from browse + selectedIssue', async () => {
  const { parseJiraUrl } = await import('../panel/view.ts');
  expect(parseJiraUrl('https://acme.atlassian.net/browse/ENG-1')!.key).toBe('ENG-1');
  expect(parseJiraUrl('https://acme.atlassian.net/browse/ENG-1?focusedCommentId=123')!.key).toBe('ENG-1');
  expect(parseJiraUrl('https://evil.com/browse/ENG-1')).toBeNull(); // not pinned host
})
test('bulk Move gated shows toast, no write when capabilities missing', async () => { /* mount checkboxes, select 2, click Move → host.tracker not called, toast Connect Jira */ })
```

- [ ] **Step 2: Run test — expect fail**

Run: `bun test test/panel-links.test.ts test/panel-bulk.test.ts -v`
Expected: FAIL `parseJiraUrl not exported` / `bulk calls tracker`

- [ ] **Step 3: Implement `parseJiraUrl` + `deepLinkMarkdown` in `panel/view.ts`**

Export `parseJiraUrl(raw:string, hostOrigin?:string): {key:string, url:string}|null` — extract `key-number` via `/([A-Z][A-Z0-9]+-\d+)/`, validate hostOrigin matches pinned proxy origin (allow `*.atlassian.net` + custom Jira host), strip extra query, return `null` on unknown host. Export `deepLinkMarkdown(key,title,url)` → `[[${key}](${url}) ${title}]` with encode, title from `get`.

- [ ] **Step 4: Implement deep-links paste + copy + bulk bar in `panel/main.ts`**

Reuse single `createKeyboardRouter`: paste handler on search input (`paste` + `drop`) → `parseJiraUrl` → `host.tracker.get(key)` 5m `linkCache` → `host.toast Copied [[KEY](url) Title]` + detail/palette “Copy link”. Unfurl 401/404 → plain link no error. Bulk: checkbox per row (44px target) with `Shift+click` range + `Ctrl/Cmd+click` toggle, `Esc` clears selection, filter change clears, bottom bar “Move to …” (state picker via existing `pushOverlay('palette')` reuse, no second keydown) → loop `host.tracker.updateState` per `identifier` with capability gate toast “Connect Jira / update extension” when missing, 429 3×10s per-item, coalesce to one toast “Moved 4/5 — 1 missing transition”, no `host.fetch`. Hide Assign/label entirely.

- [ ] **Step 5: Run tests — expect pass**

Run: `bun test test/panel-links.test.ts test/panel-bulk.test.ts -v`
Expected: PASS (parse host check, markdown, paste unfurl degrade, bulk gated + 429 + Esc clear + filter clear).

- [ ] **Step 6: Update docs for links + bulk**

`site/docs.html`: Links + Bulk tables + watcher fallback note; `site/index.html`: Features 16 Deep links + 17 Bulk cards + Limits Updates row; `README.md`: Deep links + Bulk (state-only) bullets.

- [ ] **Step 7: Verify**

Run: `npm run verify`
Expected: PASS (348+ pass)

- [ ] **Step 8: Commit**

```bash
git add panel/view.ts panel/main.ts panel/keyboard-router.ts site/index.html site/docs.html README.md test/panel-links.test.ts test/panel-bulk.test.ts
git commit -m "feat(panel): deep links + bulk state-only (#91, #82) — parse/unfurl + checkbox bar"
```
