# Mobile parity — OS integration + thumb workflow for openchamber-jira

**Date:** 2026-12-30
**Status:** Draft — Approaches A+B picked, C folded into #96
**Author:** openchamber-jira backlog triage (consumer: Jira Cloud tracker extension)
**Branch:** `main` (spec-only, no code)
**Related:** #96 phone layout (C), #79 attachments, #85 inbox/watchers+mentions, batch proposal `docs/proposals/2026-12-30-tracker-create-update-batch.md` §3.6, `v0.8.0` shipped, docs `https://docs.openchamber.dev/extensions/#on-the-phone` + `An extension as a tracker`

## Intent and why

The phone is the only surface with a camera, a system Share sheet, native push with actions, widgets/Live Activity, and Siri/Spotlight — none of which Atlascode/Linear/YouTrack expose for Jira on mobile, and none of which our tracker panel uses today. The user wants completeness filed now (A+B) so later work is “pick from the queue”, while C (responsive polish) stays inside #96 instead of becoming its own issue. Success is that `https://github.com/pgquiles/openchamber-jira/issues` shows no obvious mobile gap versus “take a photo and file it” without re-research.

## Goals

* File **6** new GH issues covering the A (OS integration: camera, share sheet, push actions, widget, shortcuts) + B (thumb workflow: swipe/bottom-sheet/pull/offline) slices, one per phone affordance, each `enhancement` + axis labels (`jira`/`website`, `upstream` only when it needs `openchamber#7647` or a new host signal) — no payload duplication.
* Keep global constraints honest: `openchamber.apiVersion 1`, `tracker.wire 1`, `identifier key-number`, `urls.item ["/browse/{id}"]`, `engines.openchamber >=2.10.0` unchanged; panel C stays in #96 (phone-laid-out tab, stack layout, “Open in browser” copy), not a new issue.
* Each body references its parent (#96, #79 attachments, #85 inbox, #94 NL→create) as source of truth — Bodies are one paragraph Problem + one Proposal + Acceptance checklist, no invented Jira keys.
* `npm run verify` stays green on spec-only (no code here).

## Non-goals

* No code, no `package.json` version bump, no new screenshots in this batch — filing only.
* No new host capability beyond what #96 (panel phone tab) and batch proposal §3.6 (`attachments.upload`, `worklog`, `watchers`, `links`) already propose; push delivery reuses OpenChamber’s Private Relay / paired-server relay, not a new relay.
* No custom Jira field taxonomy beyond batch proposal §3.5 createmeta — due-date/calendar bridge is a URL/calendar intent, not a new tracker field.
* No Android-vs-iOS split docs — one issue per affordance covers both where the OS allows; OS-specific copy lives in the issue body, not new labels.

## Anti-goals (what would make this fail even if technically complete)

* Re-filing #96 as 6 “responsive panel” micro-issues — C is intentionally folded so reviewers don’t re-triage layout vs phone affordance.
* Labelling everything `upstream` when camera/share/widget/shortcuts can be built locally from `host.openUrl`/`host.storage`/`host.compose` + existing tracker reads, with upload gated on #79 only.
* A wall of issues with no parent pointer — then each invents its own Jira mapping and drifts from batch proposal §3.6 or #85 inbox JQL.

## Constraints

* `upstream` = needs OpenChamber host change (today: `openchamber#7647` for any write via §3.6, plus the docs-verified “panel shows only when author says it is laid out for a phone” for #96). Those issues stay OPEN and blocked with the upstream link in body. `local` = ship now on `sdk 2.10.2` — `host.tracker`, `host.storage`, `host.compose`, `host.openUrl` + paired-server relay as in `panel/main.ts`/`service/main.ts`.
* Labels must exist in `gh label list` — reuse `enhancement`, `upstream`, `jira`, `website`, `documentation`, `reliability`, `security`, `testing`, `priority: high|medium|low`. No new label in this batch. Every new issue is `enhancement` + `website` (`website` always for phone surface) and `jira` when Jira behaviour is involved.
* Each body must note permission model (same as existing Jira writes: Browse/Transition/Add comments, token stays in OpenChamber via host proxy, no new scopes) — see site SSO section + README Authentication.

## Approaches considered

### A) OS integration — camera, share, push actions, widget, shortcuts (picked)

6 affordances that only a phone has. Most visible “feels native” completeness. Needs per-OS testing (iOS TestFlight vs Android Canary APK) but no new host contract except where upload/relay is needed (#79).

### B) Thumb workflow — swipe/pull/bottom-sheet/offline (picked)

Makes triage one-handed: swipe to move state/assign, pull-to-refresh, bottom-sheet peek, offline quick-add queue + due-date calendar intent + haptics. No OS permission, no host change beyond #96 layout. Pays off daily.
*Why both:* A+B together cover “phone can” + “thumb can”; neither alone is complete.

### C) Just finish #96 + polish (folded)

Responsive panel stack, thumb-sized targets, “Open in browser” copy on phone. Intentionally **not** a new issue — stays as scope of #96 “phone layout for rail panel + Open issue fallback”, with this doc as its expanded acceptance.

**Picked: A + B as 6 issues, C as scope of #96** — matches “file now, completeness” and avoids splitting #96.

## What gets filed (the build the doc authorises)

All new issues are `enhancement` + `website` plus the listed second label. Each body references its parent as source of truth — no payload duplication with batch proposal §3.x or #96/#85/#79/#94.

| # | Title (as filed) | Labels | Blocked | Source of truth |
|---|------------------|--------|---------|-----------------|
| **97** | `Mobile — camera → attachment (photo from camera/gallery)` | `enhancement, jira, website` | `upstream` gated on #79 (`attachments` cap) — picker UI local | batch proposal §3.6 `attachments.upload`, #79/`#96` |
| **98** | `Mobile — system share sheet → link or draft issue` | `enhancement, jira, website` | local (read + #94 NL→create when it lands) | #94 draft-from-chat + `host.compose` |
| **99** | `Mobile — push with quick actions (Open / Move / Reply)` | `enhancement, jira, website, reliability` | local (reuses #85 inbox JQL `watcher=currentUser()`/`mentions`, Private Relay) | #85 inbox + docs `mobile` relay |
| **100** | `Mobile — home widget / Live Activity for My Work` | `enhancement, website` | local (`items.list` + `host.storage recent`) | #92 dashboard + #70 recent |
| **101** | `Mobile — Siri / App Shortcuts + Spotlight search` | `enhancement, website, documentation` | local (intents → `host.tracker` reads) | docs extensions `On the phone` + #92 |
| **102** | `Mobile — swipe triage + bottom sheet + pull-to-refresh + offline queue` | `enhancement, jira, website` | local (C part of #96; writes gated on #77-79 when landed) | #96 phone layout + #82 bulk + #77-79 |

Count: 6 new + #96 phone layout + #81-95 parity already (21 open) → ~27 open — matches “all mobile” without duplicating #96 C or § payloads.

Notes on the cuts:
* 97 is viewer+picker on phone today, upload only after #79 `attachments.upload` — avoids re-bundling with #79, same split lesson as #87 viewer vs #79 upload.
* 98 reuses share-sheet → recent `ENG-123` picker (same `host.storage recent` as #70) + “Draft issue from chat” heuristic (#94) — one issue for the phone entry point, not two.
* 99 vs 85: #85 inbox can already be built from search (`watcher=currentUser() updated>-1d`), 99 is the native push + actions slice that rides the already-paired relay (no new host capability, just relay pairing via QR `Settings → Machines → Who can use this computer`).
* 100 vs 91: #91 dashboard is in-workspace My Work, 100 is the OS widget that reads the same `items.list` + recent key outside the app.
* 102 collapses the B thumb workflow into one closeable issue (swipe/pull/sheet/offline + haptics + calendar intent for due date) — avoids 4 micro-issues that would never ship independently, unlike A’s OS splits.

## What’s left to the builder

* The exact body copy per issue (kept DRY: one paragraph Problem, one Proposal, Acceptance checklist, References). Builder must not invent Jira field names or payload keys — point at batch proposal §3.6 / #96 / #79 / #85 / #94.
* Filing order: 97→102 in one batch via `gh issue create --repo pgquiles/openchamber-jira`; add labels as `pgquiles` (pgarciaq lacks `addLabelsToLabelable`), verify `gh issue list --state open | grep -c` grows by 6, then confirm #96 body references this doc for C scope.
* Non-code file map: none — this spec is the only artifact until the builder files the issues (no `package.json` bump, no `site/` edit, no `verify` break).

## Open questions for partner (none block filing)

* Do you want `priority: high|medium|low` on each of the 6 now, or label triage later? Doc proposes no priority (backlog-complete) but you can override per issue.
* Should widget (100) be iOS-only first (TestFlight) or both iOS + Android Canary APK in one issue? Doc proposes one issue covering both where the OS allows.
