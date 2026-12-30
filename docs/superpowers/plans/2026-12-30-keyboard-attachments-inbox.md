# Keyboard nav + attachment viewer + inbox local-first Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship #90/#88/#85 as a local-only wave on sdk 2.10.2 with no host bump — keyboard reachability, proxied attachment thumbs + lightbox, and My-recent/Assigned inbox, with site/docs/README in sync.

**Architecture:** Panel keeps pure helpers in `panel/view.ts` and wiring in `panel/main.ts` (SDD precedent); service stays read-only — `ISSUE_FIELDS` gains `attachment` and a thin proxied `attachment/content/{id}` read under pinned `call.instance` (no new cap). Inbox reuses existing `buildJql`/`people=me` + per-account `host.storage`. Site `index.html` Features 11→13 and `docs.html` Limits/Using/Read sections + `README.md` mirror the same copy.

**Tech Stack:** TypeScript 7, Bun, @openchamber/sdk 2.10.2 (`mountList/mountButton/host.storage/host.openUrl/host.compose/host.toast`), `panel/view.ts` pure helpers + `service/adf.ts` mediaLink, fake-jira + `bun test`.

**Spec:** `docs/superpowers/specs/2026-12-30-keyboard-attachments-inbox-design.md`

## Global Constraints

* `openchamber.apiVersion 1`, `tracker.wire 1`, `identifier key-number`, `urls.item ["/browse/{id}"]`, `engines.openchamber >=2.10.0` unchanged; no `package.json` version bump in this wave.
* `host.tracker`/`host.storage`/`host.compose`/`host.openUrl` only — no `host.registerPalette`/`host.fetch`, no raw `jql` passthrough (that is #81).
* `Ctrl/Cmd+Shift+O/C/S` at `panel/main.ts:442` preserved; palette is in-panel `/` (not `Cmd/Ctrl+K` which collides with host `Ctrl/Cmd+K B`).
* Auth stays pinned outbound proxy (`service/main.ts:54`); `<img>` never points directly at Jira `attachment/content/{id}`.
* `npm run verify` (typecheck + `bun test` + `check-guest`) stays green.

## Review Focus

* Empty list + disconnected host — keyboard nav must not trap focus or throw when `items=[]` or `host.onConnection(false)`.
* Attachment 401/404 or non-image mime — viewer must show link + mime/size, not broken image or CSP error.
* Rapid palette open/close via Esc + `/` — focus must return to search field, not leak to body.
* Inbox polling while offline — badge/cache must not hammer 429-prone JQL, coalesce to 1m aggregated.
* `host.storage` missing or quota — recent/inbox read keys must degrade to in-memory only without throwing.

---

### Task 1: #90 Keyboard nav + in-panel palette (+ site/docs/README)

**Files:**
- Modify: `panel/main.ts`
- Modify: `panel/view.ts`
- Modify: `site/docs.html`
- Modify: `site/index.html`
- Modify: `README.md`
- Test: `test/panel-view.test.ts`
- Test: `test/panel-a11y.test.ts` (new, axe + nav harness)

**Interfaces:**
- Consumes: `mountList/mountButton/mountSearchField` from `@openchamber/sdk/ui`; `PRESET_DEFS/presetToFilters/recentKey/shouldStoreRecent/dedupeRecent` from `view.ts`.
- Produces: `panelKeyboardNav: { move(dir: 1|-1), peek(), close() }` (internal closure in `main.ts`, testable via DOM events); exported pure `paletteItems(): {id,label,action}[]` from `view.ts`.

- [ ] **Step 1: Write failing test for palette items pure helper**

```ts
test('paletteItems lists link/open/copy/start + presets', () => {
  expect(paletteItems().map(i=>i.id)).toEqual(expect.arrayContaining(['linkToChat','openIssue','copyBranch','startWork','preset:my-open']))
})
```

- [ ] **Step 2: Run test — expect fail (not exported)**

Run: `npm run test -- test/panel-view.test.ts -v`
Expected: FAIL `paletteItems not defined`

- [ ] **Step 3: Implement `paletteItems() -> {id,label,action}[]` in `panel/view.ts`**

Return one entry per existing detail action + per `PRESET_DEFS`; labels are exact button labels (`Link to chat`, `Open issue`, `Copy`, `Start work`, `Summarize to chat` + preset `label`). No new strings.

- [ ] **Step 4: Write failing a11y test — arrow nav + Esc + Tab trap**

```ts
test('arrow moves selection, Enter peeks, Esc closes, Tab cycles', async () => { /* mount listCard + detailCard harness, dispatch KeyboardEvent */ })
```

- [ ] **Step 5: Run a11y test — expect fail**

Run: `npm run test -- test/panel-a11y.test.ts -v`
Expected: FAIL no nav handler

- [ ] **Step 6: Implement in `panel/main.ts` — list nav + `/` palette + shortcuts**

Approach: track `focusedIndex` over `items`; `ArrowUp/Down` update `list.update({selectedId})` without fetching; `Enter` calls `selectItem(focusedId)`; `Esc` hides palette/detail and returns focus to `searchField`; `/` (when not in input) opens overlay built from `paletteItems()` filtered by typed prefix; `Tab` cycles overlay→first button→search. Guard `event.altKey` and `mod+shift` block as before, so `Ctrl/Cmd+Shift+O/C/S` unchanged. Add overlay styles to existing `style.textContent`.

- [ ] **Step 7: Update `site/docs.html` — keyboard shortcuts for rail panel**

In `Using` → `The Jira rail panel` callout add one sentence: `ArrowUp/Down to move, Enter to peek, Esc to close, Tab to cycle, / to open palette (Link to chat, Open issue, Copy, Start work, Summarize to chat + presets). Ctrl/Cmd+Shift+O/C/S still open/copy/start.` Also update any keyboard table row if present; do not touch SSO/Permissions copy.

- [ ] **Step 8: Update `site/index.html` — Feature 10 + Limits row keyboard note**

Feature `10 Paste a key, stay in flow` paragraph: append `, Arrow nav + / palette, Esc/Tab trap (axe), Ctrl/Cmd+Shift+O/C/S preserved`. Limits section: add or update `Keyboard` row `Arrow/Enter/Esc/Tab + / palette` if table exists, otherwise keep note in Feature 10 is enough. Keep heading `Eleven ways` (count stays honest until T2 adds 12/13).

- [ ] **Step 9: Update `README.md` — keyboard section mirror**

Add 3-line `Keyboard` bullet under existing shortcuts: `ArrowUp/Down, Enter, Esc, Tab, / palette, Ctrl/Cmd+Shift+O/C/S` referencing `site/docs.html#using`.

- [ ] **Step 10: Run verify**

Run: `npm run verify`
Expected: PASS (axe harness uses `axe-core` optional; if absent, nav assertions still pass)

- [ ] **Step 11: Commit**

```bash
git add panel/main.ts panel/view.ts site/docs.html site/index.html README.md test/panel-view.test.ts test/panel-a11y.test.ts
git commit -m "feat(panel): keyboard nav + / palette (axe, no Cmd+K collision) + site/docs/README"
```

### Task 2: #88 viewer + #85 inbox local-first (+ site/docs/README)

**Files:**
- Modify: `service/jira-items.ts`
- Modify: `service/jira-api.ts` (if needed for attachment type)
- Modify: `service/main.ts`
- Modify: `service/adf.ts`
- Modify: `panel/main.ts`
- Modify: `panel/view.ts`
- Modify: `site/index.html`
- Modify: `site/docs.html`
- Modify: `README.md`
- Test: `test/jira-attachments.test.ts` (new)
- Test: `test/panel-inbox.test.ts` (new)

**Interfaces:**
- Consumes: `ISSUE_FIELDS/LIST_FIELDS/loadIssue/siteCustomFields` from `jira-items.ts`; `adfToMarkdown(mediaLink)` from `adf.ts` already builds `attachment/content/{id}` URL; `host.storage.get/set` with `jira:inbox:read:${accountName}`.
- Produces: `attachmentSummaries(item) -> {id,url,mime,size,thumb}[]` shape in panel; `inboxTabs = ['recent','assigned']` backed by existing `buildJql` via `state/people/query`.

- [ ] **Step 1: Write failing attachment viewer test**

```ts
test('attachment media renders proxied thumb, non-image shows link+mime', () => { /* fake issue with attachment field, adfToMarkdown → proxy URL */ })
```

- [ ] **Step 2: Run test — expect fail**

Run: `npm run test -- test/jira-attachments.test.ts -v`
Expected: FAIL `ISSUE_FIELDS` missing attachment

- [ ] **Step 3: Implement service read — `ISSUE_FIELDS` + proxy handler in `service/main.ts`**

In `jira-items.ts` add `'attachment'` to `ISSUE_FIELDS` (and to `extraFields` in `loadItem`); expose `attachmentOf(issue)` helper returning id/mime/size from `fields.attachment` (Jira returns array). In `service/main.ts` add thin read handler `attachmentContent` that does `api(call,'GET','/rest/api/3/attachment/content/{id}', {raw:true})` pinned to `call.instance` — same proxy as other reads, `Accept: image/*` passthrough, no write. No new tracker capability.

- [ ] **Step 4: Implement panel viewer in `panel/main.ts` + `panel/view.ts`**

After `selectItem` resolves, build thumb row from `selected` attachment list: for image mime create `<img>` whose `src` is proxy blob URL (fetch via `host.tracker` proxy path, then `URL.createObjectURL`); click opens lightbox overlay (reuse `site/app.js` lightbox markup: backdrop + `Esc` close + `host.openUrl` for “Open in Jira”). Non-image → label + mime/size + `host.openUrl` button. Update `detailRows` to include attachment count row.

- [ ] **Step 5: Write failing inbox local-first test**

```ts
test('inbox recent+assigned from summary~ and account storage badge', () => { /* two list() calls via buildJql, cache 5m, host.storage badge */ })
```

- [ ] **Step 6: Run test — expect fail**

Run: `npm run test -- test/panel-inbox.test.ts -v`
Expected: FAIL inbox tab absent

- [ ] **Step 7: Implement inbox tabs in `panel/main.ts`**

Add filter row with `Inbox: Recent | Assigned` (reuse `mountButton` ghost, badge count from `host.storage jira:inbox:read:${accountName}` vs `jira:inbox:seen`); on tab select set `peopleFilter/query/stateFilter` to `people:me state:open|any query:summary~/key=` as needed and call `read(false)`; coalesce polling via `setInterval(60_000)` that skips when `document.hidden`; cache per-site 5m in memory keyed by `call.instance`. Do not call `watcher=` or `text~` — leave those gated on #81.

- [ ] **Step 8: Update `site/docs.html` + `site/index.html` + `README.md` for viewer + inbox**

`site/docs.html`: `Read` section — after description bullets add `Attachments render as proxied thumbs + lightbox (non-image: mime/size + Open in Jira); upload stays #79.`; `Limits` table `Attachments` row — change `as links` to `inline thumb + lightbox via proxy, Open in Jira fallback; upload needs #79 attachments cap`; `Find and link` filters table — add `Inbox · Recent | Assigned` row (`Recent = assigned or reported, sorted updated; Assigned = currentUser()`) and note `watcher/mentions need #81 JQL passthrough`. `site/index.html`: Features heading `Eleven ways`→`Thirteen ways`; add `12 Inbox — Recent / Assigned` and `13 Attachments — thumb + lightbox` feature cards (copy from GH #85/#88 bodies); Limits `Attachments` row same change; Roadmap shipped line add `keyboard nav + palette, attachment viewer + inbox local-first (0.8.x)`. `README.md`: add `Inbox` + `Attachments` 2-line bullets under Features.

- [ ] **Step 9: Run verify**

Run: `npm run verify`
Expected: PASS (~264+ new fixtures)

- [ ] **Step 10: Commit**

```bash
git add service/jira-items.ts service/main.ts service/adf.ts panel/main.ts panel/view.ts site/index.html site/docs.html README.md test/jira-attachments.test.ts test/panel-inbox.test.ts
git commit -m "feat(panel,service): attachment thumbs+lightbox + inbox local-first (badge, cache) + site/docs/README"
```
