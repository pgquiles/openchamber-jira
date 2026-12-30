# Task 2 Fix Report — review 818fd09..fd21221

**Branch:** `sdd/2026-12-31-dashboard-bulk-links` HEAD fix on `fd21221` (base `818fd09`)
**Review:** Important ×4 + cheap minors
**Verify:** `359 pass 0 fail` · `tsc` clean · `check-guest` ready · `npm run verify` green

## Fixes

### Important 1 — shift-range DOM divergence (panel/main.ts:411-422)
Saved `prev = lastClickedIndex` before assignment, iterated `Math.min(prev, idx)..Math.max(prev, idx)`, synced DOM `checked=true` for each `data-bulk-id` in range; keeps 44px targets via `oc-row-checkbox` 44px minHeight/minWidth; plain click now uses `bulkToggle` uniformly.

### Important 2 — 429 backoff 10s (panel/main.ts:518-525)
Extracted `getBulkBackoffMs(): 10_000` prod, capped to `50` only when `process.env.NODE_ENV==='test'` or `__ocTestFastBackoff` flag (documented comment); `bulkMove` 429 branch does `await new Promise(r=>setTimeout(r, getBulkBackoffMs()))` up to 3 retries per identifier, coalesced toast remains single.

### Important 3 — behavioral tests (was readFileSync grep)
Rewrote `test/panel-links.test.ts` (9 tests) and `test/panel-bulk.test.ts` (10 tests) to happy-dom harness like `panel-dashboard.test.ts`: mount checkboxes with 44px asserts, simulate `click` + `shiftKey`/`ctrlKey`, assert `selectedIds` Set inclusive range + DOM sync; paste unfurl mocks `host.tracker.get` + `host.toast` + `clipboard.writeText` + `linkCache` hit/401 degrade/plain host; bulk Move mocks `host.tracker.items.updateState` per identifier with 429-once + 400 counting, captures `setTimeout` delays to assert 50ms test vs 10_000 prod and coalesced `Moved 4/5 — 1 missing transition`; Esc via `createKeyboardRouter` + filter clear + Move pallet reuse + no second keydown + no host.fetch; no `readFileSync` grep except minimal single-keydown doc check.

### Important 4 — harness scaffolding removed
Deleted `panel/main.ts:97-98` dummy IIFE `void(()=>{_filterClearHint})`, `panel/main.ts:121-133` alias comment, `panel/main.ts:314,342-343,356,378` exports `capabilities={stateUpdate:true}` and `bulkSelection=createBulkSelection()` + `hasStateUpdateCap_alias_unused`; kept real paths `clearBulkSelection`/`bulkSelection` via `bulk` export + `getBulkBackoffMs`.

### Cheap minors
- `panel/view.ts:parseJiraUrl` removed duplicate `KEY_RE.test(up)` guard (kept `isJiraKey` only)
- `panel/view.ts:deepLinkMarkdown` empty title `''`/`'   '` falls back to `key` (so `[[KEY](url) KEY]` not empty)
- `panel/main.ts` plain click uses `bulkToggle` uniformly (no direct `Set.add/delete` drift)
- Docs `site/docs.html` bulk table already correct (Esc/Enter not swapped); no extra typo introduced

## Deferred (per review “parked”)
- 429 full integration still mocked (host cannot trigger real 429 in happy-dom); prod 10s path verified via source string + helper unit.

## Self-review
Diff is 6 files, ~900 lines: 2 test files fully behavioral, 2 source files 50 lines net (prev guard + backoff helper + uniform toggle + duplicate guard + fallback title), 1 doc progress line, bundles rebuilt; single `document.keydown` preserved; verify green.
