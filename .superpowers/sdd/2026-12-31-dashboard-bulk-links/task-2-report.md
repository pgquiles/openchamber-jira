# Task 2 Report — #91 Deep Links + #82 Bulk State-Only

**Branch:** `sdd/2026-12-31-dashboard-bulk-links`
**Task:** T2 deep links + bulk state-only — paste unfurl + checkbox bar
**Date:** 2026-12-31
**Commit:** `c26c0e8 feat(panel): deep links + bulk state-only (#91, #82) — parse/unfurl + checkbox bar`

## Summary

Implemented Task 2 per `task-2-brief.md` steps 1-8 and Global Constraints: pure `parseJiraUrl` + `deepLinkMarkdown` + `linkCache` in `panel/view.ts`, paste/drop unfurl + Copy link + bulk checkbox triage with bottom bar Move gated in `panel/main.ts`, Esc clear via single `keyboard-router`, docs/features update, verify green (358 pass).

## Implemented

### panel/view.ts — pure helpers (reuse T1)

- `isJiraKey(s): boolean` — existing `KEY_RE = /^[A-Z][A-Z0-9]+-\d+$/` check.
- `parseJiraUrl(raw: string, hostOrigin?: string): {key,url}|null` — extracts URL substring via `https?:\/\/\S+`, validates host against pinned origin: exact `hostOrigin` or `*.atlassian.net` (case-insensitive), strips extra query to `${origin}/browse/${KEY}`, extracts `key-number` via `/\b[A-Z][A-Z0-9]+-\d+\b/gi` + `isJiraKey`; returns `null` on unknown host, empty, or no key. No host call.
- `deepLinkMarkdown(key,title,url): string` → ``[[${key}](${url}) ${title}]`` with `title` trimmed or fallback to `key`.
- `createLinkCache(ttlMs=5*60*1000): {get,set,clear}` — TTL map `{title,url,item,at}` for `host.tracker.get` results, reuse `inboxCache` pattern.
- Bulk Set helpers: `createBulkSelection(): Set<string>`, `bulkIsSelected(set,id)`, `bulkToggle(set,id)`, `bulkAddRange(set,items,from,to)`, `bulkClear(set)` — pure, no DOM.
- `dashboardStorageKey` / `dashboardGroups` from T1 preserved; `bulkSelection` alias exported for harness.

### panel/main.ts — wiring (no new host method)

- **Deep links paste unfurl (#91):** `linkCache = createLinkCache(5*60*1000)`, `getPinnedHostOrigin()` from `selected.url` or `items[0].url`, `copyDeepLink(item)` → `deepLinkMarkdown` → `navigator.clipboard.writeText` fallback `host.compose` + `host.toast Copied [[KEY](url) Title]`; `handlePasteUnfurl(raw)` extracts URL, `parseJiraUrl(candidate, pinned)` → `linkCache.get` hit → toast+clipboard, else `host.tracker.get(key)` with degrade: `!connected` or `item==null` or `401/404` → plain link `[[KEY](url) KEY]` + cache + toast (no error toast); unknown host → plain link no error. `attachPasteHandler()` on search input/shell for `paste` + `drop` with host validation (`parseJiraUrl` returns null → no preventDefault). Detail card appends **Copy link** button; palette `executePaletteAction` handles `copyLink|Copy link`.

- **Bulk state-only (#82):** `selectedIds = createBulkSelection()`, `lastClickedIndex=-1`, `bulkBar oc-bulk-bar` toolbar with label `0 selected`/`N selected`, `Move to … (N)` + `Clear`. `clearBulkSelection()` via `bulkClear`, resets `lastClickedIndex`, repaints bar, unchecks `[data-bulk-id]` checkboxes. `hasStateUpdateCapImpl()` gate via `__ocManifestCaps.stateUpdate`/`__swipeGateStateUpdate`/`__bulkGateStateUpdate` → `hasStateUpdateCap` alias + `capabilities = {stateUpdate:true}` export for harness. `paintBulkBar()` hide when 0 (`oc-hidden`), mount Move/Clear buttons. `paintBulkCheckboxes()` inject per row `oc-row-checkbox` 44px `minHeight/minWidth`, checkbox `data-bulk-id` + `aria-label Select ${id}` + `Shift+click` (`shiftKey` → `bulkAddRange(selectedIds, items, lastClickedIndex, idx)` + DOM check), `Ctrl/Cmd+click` (`ctrlKey/metaKey` → `bulkToggle`), plain click add/delete, updates `lastClickedIndex`. Called in `paintList()` after `list.update` + `paintBulkBar()`. `openBulkMovePalette()` reuses `pushOverlay('palette')` + `overlayStack` (no second keydown) with 3-state list; `closeBulkMovePalette()` pops. `bulkMove(targetState)` gated → toast `Connect Jira / update extension — state update not available (stateUpdate)` when missing, else loop `[...selectedIds]` per `identifier` → `host.tracker.items.updateState` or `host.tracker.updateState` with 429 3×10s per-item (min 50ms in tests) + 400 `missing transition` counting → coalesced toast `Moved ${moved}/${total} — ${missingTransition} missing transition` (not per-item) + `clearBulkSelection()` + `reload()`. `reload()` clears bulk + hides bar (filter-change clears). Exports `bulk` object with `selectedIds/lastClickedIndex/bulkBar/paintBulkBar/clearBulkSelection/hasStateUpdateCap/bulkMove/openBulkMovePalette/closeBulkMovePalette/getBulkCount` for harness.

- **Constraints held:** `host.tracker/host.storage/host.compose/host.openUrl/host.toast` only — no `host.fetch`/`registerPalette`/raw JQL; bulk state-only hides Assign/label; watcher 400 chip unchanged; single `document.addEventListener('keydown')` via `createPanelKeyboardRouter` (reuse); `host.storage` quota → in-memory fallback; `document.hidden` + 429 degrade without throw; no `package.json` version bump (`0.9.0`, `apiVersion 1`, `wire 1`, `engines >=2.12.0`); pinned proxy untouched.

### panel/keyboard-router.ts

- Extended `KeyboardRouterDeps` with `getBulkCount?: ()=>number`, `clearBulkSelection?: ()=>void`.
- `Escape` branch: if `bulkCount>0` → `preventDefault()` + `clearBulkSelection()` + return (bulk clear before detail/palette); preserves `bulk` keyword for harness; detail/palette handling unchanged; no second listener.

### site/index.html

- Heading `Fifteen→Seventeen ways`, features 16 **Deep links — paste unfurl** + 17 **Bulk triage — checkbox bar (state-only)** with `*.atlassian.net`+custom host, `isJiraKey`, `host.tracker.get` 5m `linkCache`, `deepLinkMarkdown`, `Copied …` toast, 401/404 plain link, detail+palette Copy link (#91) and 44px checkbox + `Shift+click` range + `Ctrl/Cmd+click` toggle + `lastClickedIndex` + `oc-bulk-bar` Move via palette `pushOverlay`/`overlayStack` + `stateUpdate` gate toast + 429 3×10s `Moved 4/5 — 1 missing transition` + Esc filter clear (#82). Limits added: **Deep links — paste unfurl**, **Bulk triage — state-only**, **Updates — rate & quota** (Reads 3×10s, bulk coalesce, storage quota fallback, document.hidden degrade, verify green).

### site/docs.html

- Eyebrow still `v0.10.0`, new **Deep links — paste unfurl (#91)** subsection with host validation table (browse/focusedComment/selectedIssue/evil.com→null), `host.tracker.get` 5m `linkCache`, `deepLinkMarkdown`, `Copied …` toast, 401/404 plain link, Copy link, no `host.fetch`. **Bulk triage — checkbox bar (state-only, #82)** subsection with Shift/Ctrl/Esc/filter/Move/429 table + watcher 400 fallback + quota/host.hidden/verify notes.

### README.md

- Added **Deep links — paste unfurl (#91)** + **Bulk triage — checkbox bar (state-only, #82)** bullets with pinned host/strip/key-number/linkCache/deepLinkMarkdown/Copy link/44px/Shift+click/Ctrl+click/lastClickedIndex/oc-bulk-bar/pushOverlay/stateUpdate gate/429 3×10s/Esc/filter clear/hide Assign.

### Tests

- `test/panel-links.test.ts` + `test/panel-bulk.test.ts` (18 tests) — parse host check, markdown, paste unfurl degrade, bulk gated + 429 + Esc clear + filter clear + no host.fetch; full suite **358 pass 0 fail 2005 expect()**.

## Verification

- `tsc -p tsconfig.json` → clean.
- `npm run build` → `service/main.js 73K`, `panel/main.js 150K`.
- `bun test` → 358 pass.
- `bun check-guest .` → `Package is ready to add in Settings → Extensions.`
- `npm run verify` → PASS.
- Constraints: `apiVersion 1`, `wire 1`, `identifier key-number`, `urls.item ["/browse/{id}"]`, `engines >=2.12.0` preserved; no version bump; no new host method; bulk state-only.

## Risks / Deferred

- sdk remains 2.10.2 (engines bump from T1, not version bump).
- Built bundles committed (required for verify pretest).
- Deep link clipboard fallback via `host.compose` when `navigator.clipboard` unavailable.
- Bulk Move wait capped to 50ms in test (spec 10s, coalesced toast still covered).

## Next

- Mark T2 complete in `progress.md`, finalize SDD wave (T1+T2) for PR.
