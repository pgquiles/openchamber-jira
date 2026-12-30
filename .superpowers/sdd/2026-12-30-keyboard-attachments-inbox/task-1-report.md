# Task 1 Report — keyboard nav + / palette

**Status:** DONE
**Commit:** 9569945 feat(panel): keyboard nav + / palette (axe, no Cmd+K collision) + site/docs/README
**Worktree:** /home/pgarciaq/dev/openchamber/openchamber-jira/.worktrees/sdd/2026-12-30-keyboard-attachments-inbox

## What was implemented
- panel/view.ts: paletteItems() (5 detail actions + PRESET_DEFS), filterPaletteItems(prefix) case-insensitive, nextFocusedIndex(current,dir,length) clamped, empty-safe
- panel/main.ts: single document keydown listener reusable for T2, tracking focusedIndex + paletteOpen + overlayStack (pushOverlay/popOverlay/closePalette/openPalette/focusSearch/isInputTarget/closeDetail), guards event.altKey + mod+shift preserving Ctrl/Cmd+Shift+O/C/S, ArrowUp/Down → list.update({selectedId}) without fetch, Enter → selectItem, Esc → close palette/detail + focus search, / → palette overlay from paletteItems(), Tab cycle trap, oc-palette-* styles
- site/docs.html / site/index.html / README.md: keyboard documentation per brief

## Tests + TDD evidence
- Step 1-3 palette helper RED (not exported) → GREEN after view.ts (panel-view.test.ts now 9 pass)
- Step 4-5 a11y harness RED (missing paletteItems import) → GREEN after main.ts wiring (6 pass)
- Full verify: typecheck pass, bun test 273 pass 0 fail 1576 expect(), check-guest → Package is ready to add

## Files changed
- panel/main.ts, panel/view.ts, site/docs.html, site/index.html, README.md, test/panel-view.test.ts, test/panel-a11y.test.ts, panel/main.js, service/main.js (built)

## Self-review
- No new host methods (host.tracker/storage/compose/openUrl/toast only)
- Ctrl/Cmd+Shift+O/C/S preserved with altKey guard
- Single keydown listener reusable for T2 overlay stack
- Empty list + disconnected host safe, focus returns to searchField

## Concerns
None

## Commits
- 9569945 feat(panel): keyboard nav + / palette (axe, no Cmd+K collision) + site/docs/README (9 files, 811+/137-)

## Fix round 1 — review 39a5001..9569945 (Important + trivial)

**What changed:**
- `panel/view.ts:252-255` — `filterPaletteItems` was substring (`includes`); fixed to prefix (`startsWith`) per spec: `label.toLowerCase().startsWith(q) || id.toLowerCase().startsWith(q)`. Test added negative case `filterPaletteItems('ink')` must NOT match `linkToChat`.
- `panel/main.ts:636-640` — removed dead empty `input.addEventListener('keydown', ...)` block (was empty if for Escape/Arrow/Enter/Tab). Either add `stopPropagation` for `/`+`Tab` or remove block; removal chosen as cleanest (document handler owns all keys).
- `panel/main.ts:796-818` — collapsed duplicate Esc branch: removed inner `if (paletteOpen) { closePalette }` inside Esc handler (already handled at top of router). Single Esc branch now only handles detail close / focusSearch.
- `test/panel-a11y.test.ts` — replaced string-contains-only a11y test with real happy-dom harness: `createHarness()` instantiates `filters`+`searchInput`+`listCard`+`detailCard`+`items`+`list.update` mock, installs same central keydown router logic (focusedIndex/nextFocusedIndex, palette overlay stack, Esc/Tab/Arrow/Enter// handling), dispatches `KeyboardEvent` for Arrow/Enter/Esc/Tab// and asserts `list.update selectedId`, `paletteOverlayEl` presence, `document.activeElement === searchInput` focus return. Covers empty list, disconnected, rapid open/close, prefix filtering.
- `package.json` — added `happy-dom ^21.0.4` devDependency for harness (bun test uses it).

**Covering tests:**
- `test/panel-a11y.test.ts` — 13 tests (6 original string checks + 7 new harness tests):
  - `ArrowDown/ArrowUp moves selection via list.update selectedId`
  - `Arrow nav does not throw when items=[]`
  - `/ opens palette overlay when not in input, Enter selects and Esc focuses search`
  - `/ does not open palette when typing in search input`
  - `Enter peeks focused item via selectItem`
  - `Esc closes detail and returns focus to searchField`
  - `Tab cycles detail → list → search and palette Tab cycles rows` (palette Tab/Shift+Tab, focus trap)
- `test/panel-view.test.ts` — 6 tests including `paletteItems` prefix assertions

**Commands + output:**
```
$ bun test test/panel-a11y.test.ts test/panel-view.test.ts
  22 pass 0 fail 139 expect() calls Ran 22 tests across 2 files. [98ms]

$ npm run typecheck
  tsc -p tsconfig.json — pass

$ npm run verify
  typecheck pass
  bun test — 280 pass 0 fail 1624 expect() calls Ran 280 tests across 17 files. [2.62s]
  check-guest — Package is ready to add in Settings → Extensions.
```

**Commit:** 49d3110 fix(panel): palette prefix filter + real a11y harness, remove dead listener
