# Keyboard nav + attachment viewer + inbox — local wave for openchamber-jira

**Date:** 2026-12-30
**Status:** Draft — re-scope approved (local-only), ready for plan
**Author:** openchamber-jira wave 1 (consumer: Jira Cloud tracker extension)
**Branch:** `main` (spec-only, no code)
**Related:** #90 palette, #88 viewer, #85 inbox, #70 recent + #71 Start work, `panel/main.ts` shortcuts + `service/adf.ts` media→link, `service/jira.ts` `buildJql`, `openchamber#7647` + batch proposal §3.x, `v0.8.0` shipped, #11 demo postponed (`priority: low`)

## Intent and why

Ship the three highest-value local-only gaps as one wave on `sdk 2.10.2` (`engines >=2.10.0`, `apiVersion 1`, `wire 1` unchanged): keyboard reachability, attachment rendering, and the first inbox that does not need `openchamber#7647`. Success is that every flow currently requiring a trip to Jira — moving through the list with keys, previewing a screenshot, seeing “what needs me” — works either inside the rail or through `host.openUrl` to the browser, with no invented host method and `npm run verify` green.

## Goals

* #90: arrow nav + Enter peek + Esc close + Tab trap on `mountList` plus an in-panel `/` palette listing the actions the buttons already have (`Link to chat` via `host.attach→compose` fallback, `Open issue` via `host.openUrl` #8966/#55, `Copy`/`Start work` via `clipboard→host.compose`, presets from `panel/view.ts:105 PRESET_DEFS`). Must not hijack host `Cmd/Ctrl+K B` board picker; axe check passes.
* #88: viewer-only (no upload). Add `attachment` to `ISSUE_FIELDS` (`service/jira-items.ts:120`) or a scoped `loadAttachments` read, render authenticated thumbs **through the tracker proxy** (same pinned `call.instance` + outbound proxy as `service/main.ts:54`), not a raw `<img src>` to `…/attachment/content/{id}` which 401s without Basic auth; lightbox reuses `site/app.js` pattern; non-image attachments show size/mime + “Open in Jira”; upload stays #79 `attachments.upload` (`X-Atlassian-Token: no-check`).
* #85 as local-first: **My recent + Assigned to me** from existing `buildJql` filters (`people=me state=open/any`, `query` `summary~`/`key=`) + per-site cache 5m + `host.storage` `jira:inbox:read:${accountName}` for badge (same shape as `jira:recent:${accountName}`); defer `watcher=currentUser()` + `text~`/`comment~` mentions to after #81 JQL passthrough (upstream). Poll at most 1m aggregated, not 3× per site; 429 retry 3×10s as today.
* #11 `demo` not in this wave — stays `priority: low`, explicitly postponed.

## Non-goals

* No code in this doc — spec only, no `package.json` version bump, no screenshots recapture.
* No new host capability: no `host.registerPalette`, no `host.fetch`, no raw `jql` field, no `openchamber#7647` write. `docs/proposals/2026-12-30-tracker-create-update-batch.md` stays source of truth for #77-79/#81/#83/#86/#89/#94 payloads.
* #11 not closed — left OPEN for later, not part of completeness claim.

## Anti-goals (what would make this fail even if it passes verify)

* Stealing `Cmd/Ctrl+K` and double-firing the host palette (panel today only binds `Ctrl/Cmd+Shift+O/C/S` gated by `detail-visible && !altKey` at `panel/main.ts:442-460` for exactly this reason).
* Rendering `<img src="https://…/attachment/content/{id}">` in the guest — auth never reaches Jira, frame CSP blocks it, and the panel has no generic fetch; the proxy path is load-bearing.
* Claiming Inbox is “watching + mentions” when `service/jira.ts:310-366` only knows `state/people/priority/container/query(saved/board)Filter` and `watcher=`/`text~` would then be silent post-filter that hammers tenant JQL — local-first must be honest about scope.

## Constraints

* `upstream` = needs OpenChamber host change (`openchamber#7647` for any write, `#7646` for OAuth). None of this wave is `upstream`; all on `sdk 2.10.2` — `host.tracker`/`host.storage`/`host.compose`/`host.openUrl`/`host.toast` as in `panel/main.ts`.
* Labels reuse `gh label list` — `enhancement`, `website`, `jira`, `reliability`, `documentation` where accuracy helps; no new label.
* `panel/view.ts` pure helpers + `host.storage` per-account keys (`dedupeRecent` 3×100, `shouldStoreRecent`, `recentKey`) stay the shape — Inbox read key mirrors it.
* `site/docs.html` keyboard table must list the `/` chord and the preserved `Ctrl/Cmd+Shift+O/C/S`; `site/index.html` “Open issue falls back to browser” stays.

## Approaches considered

### #90 A) In-panel `/` palette + list nav (picked)

Arrow/Enter/Esc/Tab trap + `/` opens a filterable list of the same actions the detail already exposes. Zero host surface, no `Cmd+K` collision, axe-testable. `Ctrl/Cmd+Shift+O/C/S` preserved.

### #90 B) `Cmd/Ctrl+K → Jira: …` host palette (not picked)

Would require `host.registerPalette` — SDK has `mountSelect/mountList/mountButton` only; same chord as host `Ctrl/Cmd+K B` already. Risk of double-fire, not local.

### #88 A) Proxy thumbs + lightbox (picked)

Add attachments to read fields, expose a thin `GET /rest/api/3/attachment/content/{id}` proxy under the pinned site (Basic via host proxy, `Accept: image/*`), render `<img>` from same-origin blob/object URL; site lightbox style. Non-image → size/mime + `host.openUrl`.

### #88 B) Direct Jira `<img>` (not picked)

Fails auth/CSP; panel cannot supply Basic header from `<img>`.

### #85 A) My recent + Assigned, defer watcher/mentions (picked)

Fits `buildJql` today; badge via `host.storage`, 5m cache, 1m poll coalesced. Honest about `watcher=` needing #81.

### #85 B) Full watching + mentions now (not picked)

Needs raw JQL passthrough (#81 upstream) or costly `text~` — contradicts “no upstream”.

**Picked: 90A + 88A + 85A.** #11 explicitly deferred.

## What gets built (the build the doc authorises)

| Issue | Title (as in GH) | Slice in this wave | Blocked | Source of truth |
|-------|------------------|--------------------|---------|-----------------|
| **#90** | `Keyboard nav + command palette` | Arrow nav, focus trap, `/` palette, axe pass | local | `panel/main.ts:442` + `panel/view.ts` |
| **#88** | `Attachment viewer — inline + lightbox` | `attachment` in `ISSUE_FIELDS`, proxy thumbs, lightbox, `host.openUrl` fallback | local (upload → #79) | `service/adf.ts:134` `mediaLink`, `service/jira-items.ts:120` |
| **#85** | `Inbox — watching + mentions + recent activity` | Local-first: My recent + Assigned; badge + cache; watcher/mentions deferred to #81 | local now / watcher after #81 | `service/jira.ts:310` `buildJql`, #70 recent |
| #11 | `interactive demo` | postponed — not in wave, `priority: low` remains | — | — |

## What’s left to the builder

* Plan `docs/superpowers/plans/2026-12-30-keyboard-attachments-inbox.md` with two tasks: T1 #90 a11y, T2 #88+#85 (viewer reads + inbox local-first) — matching SDD panel-polish precedent. No `service/main.js` contract change, no `apiVersion`/`wire` bump.
* File map: `panel/main.ts`, `panel/view.ts`, `panel/jql-assist.ts` (palette filter), `service/jira-items.ts` (attachment field), `service/main.ts` (thin proxied attachment content handler only if needed — read-only), `service/adf.ts` (media→link already base for thumb URL), `site/docs.html` + `site/index.html` copy, `test/panel-view.test.ts` + fake-jira fixture for attachments + inbox `summary~` fixture.
* Verification: `npm run verify` (typecheck + `bun test` 264→~+ fixtures + `check-guest`), manual `Open issue` fallback on Mini Chat/mobile per `live-verification.md`, `axe` keyboard-only flow to peek/open/copy/start + filters, lightbox CSP check.
* Close #90/#88 when shipped; #85 stays OPEN with local-first shipped and watcher/mentions tracked as follow-up on #81 — update body to record scope.

## Open questions for partner (none block plan)

* Palette trigger: `/` only, or also `?` as alias? Doc proposes `/` to match docs #find-link search field.
* Inbox tab placement: new third tab beside `People`/`State` presets, or filter row? Doc proposes filter row + badge on panel icon via `host.storage`.
