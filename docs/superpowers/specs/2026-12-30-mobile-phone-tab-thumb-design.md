# Mobile — phone tab + thumb workflow (B) — local wave for openchamber-jira

**Date:** 2026-12-30
**Status:** Approved — Approach B picked, builder check resolved, ready for plan
**Author:** openchamber-jira wave 2 (consumer: Jira Cloud tracker extension)
**Branch:** `main` (spec-only, no code)
**Related:** #96 phone layout (C folded), #103 swipe/bottom-sheet/pull/offline (B), #98-102 OS integration (A deferred), `panel/main.ts:5219340` keyboard/palette/viewer/inbox, `panel/keyboard-router.ts`, `service/jira-items.ts` + `service/main.ts:54` pinned proxy, `package.json` `engines >=2.10.0`, `openchamber#7647` + batch proposal §3.6, `v0.8.0` + `5219340` shipped, docs `https://docs.openchamber.dev/extensions/#on-the-phone`

## Intent and why

The phone never shows the Jira tab today — docs “On the phone” require the author to mark a panel as laid out for a phone, and our rail panel (Your plate, NL→JQL, palette `/`, palette, viewer, inbox) has no phone opt-in, no stack layout, no thumb-sized targets. Success for this wave is that a phone user paired via QR (Home or Anywhere, Private Relay) can open the Jira workspace tab after Work status, peek/triage one-handed, and queue work offline, with no invented host method and `npm run verify` green.

## Goals

* **#96 phone layout (C) — the gate:** Add manifest opt-in for `contributes.panel` so `check-guest` passes and the host shows the Jira tab on the phone (after Work status, orderable in Settings → General → Workspace panel tabs). Make `panel/index.html` + `panel/main.ts` responsive: stack (no rail-only affordances), keyboard shortcuts become buttons ≥44px, pull-to-refresh affordance, bottom-sheet peek (not side preview) reusing `overlayStack` from `keyboard-router.ts`, haptics on success, and keep “Open in Jira (browser)” fallback via `host.openUrl` + toast (same as `panel/main.ts:593` #55/#8966). Update `site/index.html` Limits row (“Mini Chat, VS Code and mobile fall back to the browser”) to link here, plus `site/docs.html` On-the-phone verification checklist.

* **#103 thumb workflow — local-only slice of B:** After #96 tab:
  - list cards swipe right = preview next state (state picker as today, no `items.updateState` write — shows toast “Connect Jira / update extension” when `capabilities` missing), swipe left = assign-to-me preview (gated on `items.update` assignee from #77, fallback chip when undeclared), haptic;
  - pull-to-refresh reuses existing 5m field cache + `host.tracker.list` fetch, coalesced to 1m aggregated, skip `document.hidden`, 429 retry 3×10s as today;
  - bottom-sheet peek reuses `overlayStack`/`pushOverlay`/`popOverlay` + Esc close + focus return, not a second keydown listener;
  - offline quick-add FAB (+ New issue) stores `ItemsCreateParams` (containerId/project key, summary, priority, assignee) in `host.storage` per-account (`jira:offline-queue:${accountName}` mirroring `jira:recent:`/`jira:inbox:read:` shape from #70/#85) and syncs on next online via `createmeta` validation, 400 names `field+id`, no write without explicit Create/Sync click, no duplicate on 429;
  - due-date → “Add to Calendar” intent (local TZ via `service/adf.ts`) as calendar URL/intent, not a new tracker field (batch proposal Q1 leaves `dueDate` out of minimal batch).

* Honest site/docs/README: every gated write states “needs `openchamber#7647` batch §3.6” with link; `panel/view.ts` pure helpers stay pure, `host.storage` quota/missing degrades to in-memory without throw.

## Non-goals

* No code in this doc — spec only, no `package.json` version bump in this wave, no screenshot recapture.
* No new host capability beyond `host.tracker`/`host.storage`/`host.compose`/`host.openUrl`/`host.toast` on `sdk 2.10.2` — no `host.fetch`, no `host.registerPalette`, no raw `jql` passthrough (#81), no `attachments.upload` (#79), no `openchamber#7647` write, no new relay (push uses existing paired relay, not here).
* #98 camera, #99 share sheet, #100 widget/Live Activity, #101 Siri/Spotlight, #102 push — stay OPEN for later OS wave, not part of this wave’s completeness claim.

## Anti-goals (what would make this fail even if it passes verify)

* Adding responsive CSS without manifest phone opt-in — then the tab never appears on the phone and “mobile parity” is a desktop resize with no host tab, failing docs “On the phone” contract.
* Adding a second `document.addEventListener('keydown')` or double-binding Esc/Tab for bottom-sheet/swipe — if wrong, palette/lightbox/bottom-sheet close order leaks focus (preflight ruling from 2026-12-30-keyboard wave: T1 owns Esc/Tab router, T2 reuses it).
* Claiming swipe moves state when `service/jira.ts` / `items.updateState` needs `openchamber#7647` — local-first must show preview + gated toast, not silently attempt write and 400.
* Queueing offline drafts as raw strings without `createmeta` shape — then sync invents Jira field keys and drifts from batch proposal §3.6 (§3.3-§3.4 patch semantics).

## Constraints

* `openchamber.apiVersion 1`, `tracker.wire 1`, `identifier key-number`, `urls.item ["/browse/{id}"]`, `engines.openchamber >=2.10.0` unchanged; no `package.json` version bump in this wave (release bumps later).
* Auth stays pinned outbound proxy (`service/main.ts:54` + `instanceHandleCache`) — `<img>` never points directly at Jira `attachment/content/{id}`, already fixed in viewer wave.
* Panel keeps pure helpers in `panel/view.ts`, wiring in `panel/main.ts`, single keydown router in `panel/keyboard-router.ts` — SDD precedent, reused.
* `npm run verify` (typecheck + `bun test` + `check-guest`) stays green; `host.storage` missing/quota and offline 429 paths must degrade, not throw.
* Site `index.html` Features heading stays `Thirteen ways` (from 11→13 wave), add Limits/Mobile row and Roadmap entry; `site/docs.html` adds “On the phone” verify checklist; `README.md` mirrors bullets.

## Approaches considered

### A) Just the phone tab (#96 minimal) — not picked
Manifest opt-in + stack + 44px + pull affordance + browser fallback. Smallest shippable, unblocks others, but phone still feels like shrunken desktop — no one-handed triage.

### B) Phone tab + thumb workflow (#96 + #103 local) — picked
A + swipe preview (gated), pull-to-refresh (5m cache, coalesced), bottom-sheet peek (reuse overlayStack), offline FAB → `host.storage` queue + `createmeta` sync, due-date calendar intent, haptics. One-handed triage that pays daily, still local-only, no host change. Needs manifest + responsive + inbox/storage patterns already proven in #85/#70.

### C) Phone tab + full OS shells (#96 + #98-103 stubs) — not picked
B + local UI shells for camera picker (disabled until #79), share sheet recent picker, widget via `items.list`, Siri intent, push badge via inbox polling. Most “native” feel, but most buttons are disabled until upstream lands — risks a wall of gated UI that reviewers re-triage as incomplete.

**Picked: B** — makes the phone actually usable this wave, keeps gate honest, leaves #98-102 OS integration as the next small queue items.

## What gets built (the build the doc authorises)

* Manifest change: `package.json` `openchamber.contributes.panel` phone opt-in (exact key per `sdk 2.10.2` `check-guest` — e.g. `mobile: true` or `capabilities.mobile` as validated), plus `panel/index.html` viewport meta if missing.
* Panel: `panel/main.ts` responsive wiring (stack, tab order, shortcut buttons ≥44px), `panel/view.ts` pure helpers for offline queue key + calendar intent + swipe thresholds, `panel/keyboard-router.ts` reuse for bottom-sheet (no second keydown).
* Service: no new cap — `service/jira-items.ts` / `service/main.ts` untouched except if `offline-queue` needs a read helper; otherwise panel-only via `host.storage`.
* Site: `site/index.html` Limits row + Features “Mobile: phone tab + one-handed triage” card, Roadmap “Recently shipped” tweak; `site/docs.html` On-the-phone section + Limits + keyboard table row for phone buttons; `README.md` Mobile bullet + verify checklist.
* Tests: `test/panel-phone.test.ts` new (viewport stack, 44px, pull-to-refresh coalesced, swipe gated, bottom-sheet overlayStack, offline queue per-account, storage quota degrade, hidden-tab skip, 429), plus `test/panel-view.test.ts` offline key helper; `npm run verify` green.

## What’s left to the builder

* Exact manifest key (validate via `npm run check` + docs `extensions/#on-the-phone` + `sdk 2.10.2` types — `sdk/scripts/check-guest.ts` is source of truth).
* Body copy per #96/#103 (one paragraph Problem + one Proposal + Acceptance checklist, reference batch proposal §3.6/#96/#85/#70, no invented Jira keys), and site copy (mirrors README bullets).
* Filing order: spec commit → plan → branch `sdd/2026-12-30-mobile-phone-tab-thumb` → SDD tasks (T1 phone tab responsive + manifest, T2 thumb workflow offline/pull/bottom-sheet) → `verify` → PR → tag/release later.
* Non-code file map: `package.json` manifest, `panel/main.ts`, `panel/view.ts`, `panel/keyboard-router.ts`, `panel/index.html`, `site/index.html`, `site/docs.html`, `README.md`, `test/panel-phone.test.ts`, `test/panel-view.test.ts`.
* Open question for partner: should offline FAB show badge count of queued drafts (same ghost badge as inbox), or just FAB without count? Builder can decide as call (suggest badge).

## Builder check — resolution (2026-12-30)

Answered already (project + code search — in doc as binding):
* **Phone tab host support:** `sdk 2.10.2` + `engines >=2.10.0` + docs `extensions/#on-the-phone` + `sdk/scripts/check-guest.ts` is source of truth; manifest key validated via `npm run check`, not invented. If host 2.10.2 phone tab flag not yet in stable host, feature is “docs-verified” with browser fallback noted — no new host relay.
* **Pull-to-refresh coalescing:** no existing 1m dedup in `service/jira-items.ts`; only `createInboxCache(5m)` + 1m `setInterval` skip `document.hidden` from inbox wave. T2 adds panel-side 1m dedup timer for pull, reusing same coalesce + 429 3×10s pattern — small new code, no service cap.

Minor — settled as builder’s call (marked):
* **Storage persistence:** `host.storage` per-account persistent as proven in #70 (`jira:recent:${account}`) + #85 (`jira:inbox:read:${account}:${tab}`); missing/quota degrades to in-memory without throw, cap 50 queued drafts, evict oldest.
* **Bottom-sheet content:** reuse desktop viewer `detailRows` + Actions + calendar intent, just in sheet layout via same `overlayStack` — no new component, same pinned-proxy thumb handling.
* **Calendar intent:** date-only `dueDate` → all-day local via Google Calendar URL + `host.openUrl`, single-day, no time, no ICS; local TZ via `service/adf.ts` already, off-by-one avoided by not using UTC midnight timed event.
* **Haptics:** `navigator.vibrate` (Android) with no-op fallback + `host.toast` hint; iOS host no-op is fine — not a blocker.
* **FAB badge:** show ghost badge count of queued drafts (same pattern as inbox badge) — builder’s call, cheap.

Theirs — partner decided (binding, changes plan):
* **Swipe semantics → Open picker (picked):** swipe-right opens state picker in bottom-sheet preview, swipe-left opens assign-to-me preview; both gated on `capabilities` (needs `openchamber#7647` batch §3.6) with toast “Connect Jira / update extension”, no auto-transition inference — avoids inventing workflow order for custom Jira workflows.
* **Offline required fields → Best-effort + failure inbox (picked):** queue minimal `{containerId/projectKey, summary, priority, assignee}` as `jira:offline-queue:${account}`; on sync `createmeta` validates per project/issueType, 400 surfaces `field+id` in queue UI with “fix and retry”, no duplicate on 429, no sync without explicit Sync click — no per-project pre-cache in this wave.
* **Phone host check → Ship + docs-verify (picked):** ship manifest opt-in per `sdk 2.10.2` `check-guest`, responsive stack/44px, and note “requires host ≥2.10.0 with phone panel flag, else browser fallback” in Limits/Docs — do not block on host release.

## Open questions for partner (none block plan)

* Do you want `priority: high` on #96 now that it gates all mobile, or keep backlog label triage later? Left to you — builder keeps no priority in this wave.
* Haptics fallback settled above as `navigator.vibrate` + toast — no further question.
