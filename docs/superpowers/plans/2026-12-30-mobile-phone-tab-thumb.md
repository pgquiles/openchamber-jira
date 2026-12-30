# Mobile phone tab + thumb workflow (B) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship #96 phone-tab gate + #103 one-handed triage as a local-only wave on sdk 2.10.2 — manifest phone opt-in, responsive stack/44px, bottom-sheet peek, pull-to-refresh, swipe-preview (gated), offline FAB queue + calendar intent, with site/docs/README honest.

**Architecture:** Manifest `contributes.panel` opt-in (`package.json` + `panel/index.html` viewport) makes host show Jira tab; panel keeps pure helpers in `panel/view.ts` and wiring in `panel/main.ts` reusing single `createKeyboardRouter` + `overlayStack` (no second keydown). Offline queue in `host.storage` per-account mirrors `jira:recent`/`jira:inbox:read`. Service unchanged except pinned proxy already; no new cap, no host `fetch`.

**Tech Stack:** TypeScript 7, Bun, @openchamber/sdk 2.10.2 (`mountList/mountButton/host.storage/host.openUrl/host.compose/host.toast`, `bundle-guest`, `check-guest`), happy-dom for harness, `panel/view.ts` pure helpers.

**Spec:** `docs/superpowers/specs/2026-12-30-mobile-phone-tab-thumb-design.md`

## Global Constraints

* `openchamber.apiVersion 1`, `tracker.wire 1`, `identifier key-number`, `urls.item ["/browse/{id}"]`, `engines.openchamber >=2.10.0` unchanged; no `package.json` version bump in this wave.
* `host.tracker`/`host.storage`/`host.compose`/`host.openUrl`/`host.toast` only — no `host.registerPalette`/`host.fetch`, no raw JQL passthrough (#81), no `attachments.upload` (#79) writes; gated writes show toast “Connect Jira / update extension”.
* Auth pinned outbound proxy (`service/main.ts:54` + `instanceHandleCache`); `<img>` never points directly at Jira `attachment/content/{id}`.
* Single `document.addEventListener('keydown')` via `panel/keyboard-router.ts` — T2 bottom-sheet reuses `pushOverlay`/`popOverlay`/`overlayStack`, no second listener; preserve `Ctrl/Cmd+Shift+O/C/S` + `altKey` guard at `panel/main.ts:442`.
* `npm run verify` (typecheck + `bun test` + `check-guest`) stays green; `host.storage` missing/quota and `document.hidden` + 429 paths degrade to in-memory without throw.

## Review Focus

* Manifest key wrong or missing viewport meta — `check-guest` would fail and host never shows tab; expect tab still shows via responsive CSS only (false green). Test must assert `package.json` contributes panel phone key and `panel/index.html` has `viewport`.
* Swipe without capability gate — if builder calls `items.updateState` when `openchamber#7647` missing, 400 floods. Expect swipe opens picker preview, toast when gated, no tracker write.
* Offline queue lost on quota/kill — expect 50-cap, evict oldest, `host.storage` throw degrades to in-memory, no duplicate on 429, sync shows 400 `field+id` in queue UI.
* Second keydown listener for bottom-sheet — if added, Esc closes palette not sheet (focus leak). Expect single listener count =1 and `overlayStack` order sheet > palette > detail.
* Pull-to-refresh double-fetch when `document.hidden` or 1m coalesce missed — expect skip when `document.hidden=true` and dedup timer prevents 2 fetches within 60s.

---

### Task 1: #96 phone layout gate — manifest + responsive + site/docs/README

**Files:**
- Modify: `package.json`
- Modify: `panel/index.html`
- Modify: `panel/main.ts`
- Modify: `panel/view.ts`
- Modify: `site/index.html`
- Modify: `site/docs.html`
- Modify: `README.md`
- Test: `test/panel-phone.test.ts` (new, responsive + manifest)
- Test: `test/panel-view.test.ts`

**Interfaces:**
- Consumes: `createKeyboardRouter` from `panel/keyboard-router.ts`; `mountList/mountButton/mountSearchField` from `@openchamber/sdk/ui`; `host.tracker/host.storage/host.openUrl` from `panel/main.ts`.
- Produces: `isPhoneLayout()` helper (reads manifest flag + `matchMedia` fallback) in `panel/view.ts`; `offlineQueueKey(account:string)` pure helper for T2 (exported here, used next task).

- [ ] **Step 1: Write failing test for manifest + viewport + responsive helpers**

```ts
test('manifest phone opt-in + viewport + isPhoneLayout + offlineQueueKey', async () => {
  const pkg = JSON.parse(readFileSync('package.json','utf8'));
  expect(pkg.openchamber.contributes.panel.mobile ?? pkg.openchamber.contributes.panel.phone).toBeTruthy();
  const html = readFileSync('panel/index.html','utf8');
  expect(html).toContain('meta name="viewport"');
  const { isPhoneLayout, offlineQueueKey } = await import('../panel/view.ts');
  expect(typeof isPhoneLayout()).toBe('boolean');
  expect(offlineQueueKey('bob')).toBe('jira:offline-queue:bob');
})
```

- [ ] **Step 2: Run test — expect fail**

Run: `bun test test/panel-phone.test.ts -v`
Expected: FAIL `mobile missing` / `viewport` not found / `isPhoneLayout not exported`

- [ ] **Step 3: Implement `isPhoneLayout()` + `offlineQueueKey(account)` pure helpers in `panel/view.ts`**

Export `isPhoneLayout(): boolean` (checks `window.matchMedia('(max-width: 720px)')` or `document.documentElement.dataset.phoneLayout` set from manifest flag; default false on desktop) and `offlineQueueKey(account:string|null): string` → `jira:offline-queue:${account ?? 'anon'}` (mirrors `recentKey`/`inboxBadgeKey` shape). No new host call.

- [ ] **Step 4: Update `package.json` manifest + `panel/index.html` viewport**

Add `openchamber.contributes.panel` phone opt-in per `sdk 2.10.2` `check-guest` (exact key validated via `npm run check` — e.g. add `"mobile": true` alongside `id/name/icon/entry` as `sdk/scripts/check-guest.ts` allows). Add `<meta name="viewport" content="width=device-width, initial-scale=1">` to `panel/index.html` `<head>` if missing.

- [ ] **Step 5: Make `panel/main.ts` responsive — stack, tab order, 44px buttons, pull affordance, Open-browser copy**

Approach: gate styles on `isPhoneLayout()` (add `oc-phone` class to `#root`); stack `.oc-filters` + `.oc-presets` vertically; shortcut buttons (Copy/Start work/Link to chat/Open issue) get `min-height: 44px` + `min-width:44px` via appended `style.textContent` (reuse existing style block at `panel/main.ts:125`); bottom-sheet container `oc-bottom-sheet` uses `overlayStack` (no new keydown). Keep `host.openUrl(item.url)` as browser fallback on phone, toast “Open in Jira (browser)”.

- [ ] **Step 6: Update `site/index.html` + `site/docs.html` + `README.md` for phone tab**

`site/index.html`: keep `Thirteen ways`, add Limits row “Mobile: phone tab requires host ≥2.10.0 with phone panel flag, else browser fallback” with link to `#96`, add Features card “Phone tab + one-handed triage — stack, 44px, pull, bottom-sheet”. `site/docs.html`: add “On the phone” verify checklist (QR pair Home/Anywhere, Settings → General → Workspace panel tabs order, Open in Jira fallback). `README.md`: add Mobile bullet mirroring site copy with `docs.html#on-the-phone` link.

- [ ] **Step 7: Run tests — expect pass**

Run: `bun test test/panel-phone.test.ts test/panel-view.test.ts -v`
Expected: PASS 3+ tests; new helpers exported.

- [ ] **Step 8: Verify**

Run: `npm run verify` (typecheck + `bun test` 313+ pass + `check-guest` “Package is ready”)
Expected: PASS

- [ ] **Step 9: Commit**

```bash
git add package.json panel/index.html panel/main.ts panel/view.ts site/index.html site/docs.html README.md test/panel-phone.test.ts test/panel-view.test.ts
git commit -m "feat(panel,site): phone tab gate (#96) — manifest + responsive 44px stack + docs"
```

---

### Task 2: #103 thumb workflow — swipe/bottom-sheet/pull/offline + haptics (local-only)

**Files:**
- Modify: `panel/main.ts`
- Modify: `panel/view.ts`
- Modify: `site/docs.html`
- Modify: `site/index.html`
- Modify: `README.md`
- Test: `test/panel-phone.test.ts`
- Test: `test/jira-offline.test.ts` (new, queue helper)

**Interfaces:**
- Consumes: `isPhoneLayout`, `offlineQueueKey` from Task 1; `createKeyboardRouter` + `overlayStack`/`pushOverlay`/`popOverlay` from Task 1; `host.storage` per-account, `host.tracker.list` + `host.toast`, `detailRows` from `panel/view.ts`.
- Produces: `calendarIntentFor(dueDate:string, title:string): string` in `panel/view.ts` (all-day → Google Calendar URL), `SwipeHandler` wiring in `panel/main.ts` (internal, tested via DOM events).

- [ ] **Step 1: Write failing test for calendar intent + offline helpers + swipe gated**

```ts
test('calendarIntentFor all-day local + offline queue gated swipe', async () => {
  const { calendarIntentFor } = await import('../panel/view.ts');
  const url = calendarIntentFor('2026-12-31', 'ENG-1 fix');
  expect(url).toContain('calendar.google.com');
  expect(url).not.toContain('T00:00:00Z'); // all-day, not UTC midnight
})
test('swipe preview does not call tracker when capabilities missing', async () => { /* harness mount listCard, dispatch touch swipe, assert no host.tracker update, toast shown */ })
```

- [ ] **Step 2: Run test — expect fail**

Run: `bun test test/jira-offline.test.ts test/panel-phone.test.ts -v`
Expected: FAIL `calendarIntentFor not exported` / `swipe calls tracker`

- [ ] **Step 3: Implement `calendarIntentFor(dueDate,title)` + offline queue helpers in `panel/view.ts`**

Export `calendarIntentFor(dueDate:string,title:string): string` → `https://calendar.google.com/calendar/render?action=TEMPLATE&dates=${YYYYMMDD}/${nextDay}&text=${encodeURIComponent(title)}&details=${encodeURIComponent('From Jira '+title)}` using `YYYYMMDD` all-day (no time, local_TZ via `service/adf.ts` already, no UTC midnight). Export `offlineQueueLimit = 50` constant. Keep `offlineQueueKey` from T1.

- [ ] **Step 4: Implement swipe-preview + bottom-sheet + pull-to-refresh + offline FAB in `panel/main.ts`**

Reuse single `createKeyboardRouter` + `overlayStack`:
- swipe-right on `listCard [role="listbox"]` row → open bottom-sheet with state picker (as today’s pill menu, no `items.updateState` write) + toast if `capabilities.stateUpdate` missing; swipe-left → assign-to-me picker preview (gated on `assignee` cap, fallback chip). Add `touchstart`/`touchend` with 80px threshold + 44px target, `navigator.vibrate(20)` + no-op fallback.
- pull-to-refresh: `touchmove` on list container when `scrollTop===0` → call `host.tracker.list` via existing `inboxCache` 5m + new 1m `lastPullAt` dedup (skip if `Date.now()-lastPullAt < 60000` or `document.hidden`), coalesce + 429 3×10s as inbox wave.
- bottom-sheet: `oc-bottom-sheet` overlay via `pushOverlay('sheet')`/`popOverlay('sheet')`, Esc closes sheet first (via router), `focusSearch()` on close, no second keydown.
- offline FAB: `+ New issue` button (≥44px) stores `{containerId, summary, priority, assignee, createdAt}` to `host.storage` `offlineQueueKey(account)` (JSON array, 50-cap evict oldest, quota catch → in-memory `Map` fallback), Sync button on next online iterates queue, `createmeta`-like field check via `containerId` project key (best-effort), 400 shows `field+id` in queue UI with “Fix and retry”, no duplicate on 429 (store `syncAttemptId`), no write without explicit Sync click.

- [ ] **Step 5: Run tests — expect pass**

Run: `bun test test/panel-phone.test.ts test/jira-offline.test.ts -v`
Expected: PASS (harness asserts overlayStack order, dedup timer, storage throw fallback, hidden skip, 429 no-duplicate, swipe gated, calendar all-day).

- [ ] **Step 6: Update docs for thumb workflow**

`site/docs.html`: add row “Add to Calendar” intent + offline queue failure inbox note; `site/index.html`: update phone Features card to mention swipe/pull/sheet/offline + calendar; `README.md`: add bullet “Offline queue (per-account, best-effort, 400 field+id)”.

- [ ] **Step 7: Verify**

Run: `npm run verify` (typecheck + `bun test` 315+ pass + `check-guest` green)
Expected: PASS

- [ ] **Step 8: Commit**

```bash
git add panel/main.ts panel/view.ts site/docs.html site/index.html README.md test/panel-phone.test.ts test/jira-offline.test.ts test/panel-view.test.ts
git commit -m "feat(panel): thumb workflow (#103) — swipe-preview + pull/bottom-sheet + offline FAB + calendar"
```

