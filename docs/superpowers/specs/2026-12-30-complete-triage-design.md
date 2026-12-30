# Complete backlog — Atlascode/Linear/YouTrack parity for openchamber-jira

**Date:** 2026-12-30
**Status:** Draft — Approach 1 picked (one issue per capability, all now)
**Author:** openchamber-jira backlog triage (consumer: Jira Cloud tracker extension)
**Branch:** `main` (spec-only, no code)
**Related:** #1 OAuth (openchamber#7646), #2 Create/edit (openchamber#7647), batch proposal `docs/proposals/2026-12-30-tracker-create-update-batch.md`, #72 split → #77 assign/priority/labels/due, #78 watchers/links, #79 attachments/worklog, `v0.8.0` shipped #70 quick filters + #71 Start work + #69 screenshots

## Intent and why

Completeness. The user wants every plausible feature that Atlascode (Atlassian for VS Code), Linear (including its old VS Code marketplace entry), YouTrack (JetBrains), and Cursor/Pi/Codex-style AI plugins bring to the IDE to already exist as a GH issue in this repo — trackable, labelled, blocked explicitly — so later work is “pick from the queue” not “re-research”. Success is that a new contributor can read `https://github.com/pgquiles/openchamber-jira/issues` and see no obvious parity gap with the competitors listed in `site/index.html` Limits/Roadmap.

## Goals

* File ~15 new GH issues covering the gaps below, one per host affordance, each referencing its source of truth (batch proposal §3.1/§3.2/§3.6 where it needs the tracker contract, or the local-only surface where it doesn’t) — no payload duplication.
* Every issue carries `enhancement` plus the axis labels the repo already uses: `upstream` when it needs `openchamber#7647`/`#7646`, plus `jira` for Jira-behaviour, `website` when the change is `site/`-only, `security`/`reliability`/`testing`/`documentation` where that sharpens triage, and `priority: low|medium|high` as a first guess (not a promise).
* Keep global constraints honest: `openchamber.apiVersion 1`, `tracker.wire 1`, `identifier key-number`, `urls.item ["/browse/{id}"]`, `engines.openchamber >=2.10.0` unchanged; `npm run verify` stays green on spec-only (no code here).
* Do not duplicate #77-#79 (explicitly the triage split) or #1/#2 (already parent) — new issues point at them.

## Non-goals

* No code, no `package.json` version bump, no `site/assets/screenshots/` recapture in this batch — filing only.
* No new contract shape beyond what `docs/proposals/2026-12-30-tracker-create-update-batch.md` already proposes; raw-JQL passthrough is noted as a future A-read orthogonal item (D1 there) and gets its own issue but no contract edit here.
* No board drag-and-drop of containers (`openchamber#8948`) and no custom `issueType` taxonomy beyond Jira `issuetype` — both out of scope for this batch.

## Anti-goals (what would make this fail even if technically complete)

* A wall of unchecked “everything” issues with no source-of-truth pointer — then each issue re-invents payload in its body and drifts from the batch proposal.
* Filing an epic that hides which slice can ship first once `openchamber#7647` lands (the exact problem #72 solved) — e.g. one “Triage” issue bundling watchers + links + worklog again.
* Labelling everything `upstream` to look blocked when a notification inbox or dashboard can already be built from `items.list` + `host.storage` + `host.compose` (no host change).

## Constraints

* `upstream` = needs OpenChamber host change (today: `openchamber#7647` for any create/update/triage, `openchamber#7646` for OAuth). Those issues stay OPEN and blocked, with the upstream link in body. `local` = ship now on `sdk 2.10.2` — `host.tracker`, `host.storage`, `host.compose`, `host.openUrl` as in `panel/main.ts` / `service/main.ts`.
* Labels must exist in `gh label list` — reuse `enhancement`, `upstream`, `jira`, `website`, `documentation`, `reliability`, `security`, `testing`, `priority: high|medium|low`. No new label in this batch.
* Each body must be short enough to read without the proposal doc open, but defer to `docs/proposals/2026-12-30-tracker-create-update-batch.md §3.x` for payload shapes — that doc stays source of truth per #72 AC.

## Approaches considered

### A) One issue per capability, all now (picked)
~15 new issues, one per affordance, filed now with the right axis labels (`upstream` vs local, `jira`/`website`/`security`). Most visible completeness; queue grows but every item is closable independently and the split lesson from #72→#77-79 is preserved. No payload duplication — bodies point at proposal §.
*Trade-off:* ~20 open issues after; triage needs filtering by label.

### B) Epics + sub-issues (grouped by domain)
4 epics (Authoring, Triage & time, Discovery & search, AI & polish) with sub-issues underneath via task lists. Cleaner at a glance, but GH has no true epic and “epic complete” is ambiguous; closing one small win requires reading parent.
*Why not:* works against completeness — hides which slice can ship first.

### C) Only local-only now, upstream later
File only what can ship without `openchamber#7647` (inbox via search, dashboard via storage, templates via `host.storage`, comment enhancements via `comments.create`, etc.). Queue stays small, but you lose the “file now, build later” completeness and must re-research.

**Picked: A** — matches your “file now GH issues for all possible new features” and keeps #77-79 as the already-split upstream slice.

## What gets filed (the build the doc authorises)

All new issues are `enhancement` plus the listed labels. Each body references `openchamber#7647` when upstream, and `docs/proposals/… §3.x` when it reuses a payload shape.

| # | Title (as filed) | Labels | Blocked | Source of truth |
|---|------------------|--------|---------|-----------------|
| **80** | `JQL bar — raw JQL passthrough for board/picker` | `enhancement, upstream, jira` | `openchamber#7647` (needs `items.list jql?` — D1) | proposal §3.1 + D1 note |
| **81** | `Bulk ops — multi-select transition/assign/label` | `enhancement, jira` | local (batches `updateState`/`update` when it lands) | proposal §3.4 + existing `updateState` |
| **82** | `Inline sprint/points/epic-parent edit` | `enhancement, upstream, jira` | `openchamber#7647` | proposal §3.4 + custom-field schema (`fields.list`) |
| **83** | `Comments — edit/delete + @mention autocomplete` | `enhancement, upstream, jira` | `openchamber#7647` (new `comments.update/delete`) | proposal §3 + `comments.create` |
| **84** | `Inbox — watching + mentions + recent activity` | `enhancement, jira` | local (`search jql watcher=currentUser()`) | `service/jira.ts` JQL |
| **85** | `Activity / changelog feed on issue detail` | `enhancement, upstream, jira, reliability` | `openchamber#7647` | proposal §3.1 + Jira `changelog` |
| **86** | `Issue templates for create` | `enhancement, jira` | local (`host.storage` templates, `createmeta` preview) | proposal §3.3 `createmeta` |
| **87** | `Attachment viewer — inline + lightbox` | `enhancement, jira, website` | local (render), upload stays #79 | `service/adf.ts` media→link, #79 |
| **88** | `Link graph — type picker + explorer` | `enhancement, upstream, jira` | `openchamber#7647` (extends #78) | proposal §3.6 `links.*` |
| **89** | `Keyboard nav + command palette` | `enhancement, website` | local (`panel/main.ts` shortcuts) | existing `Ctrl/Cmd+K B` + `Ctrl/Cmd+Shift+O/C/S` |
| **90** | `Deep links — copy MD + rich unfurl` | `enhancement, jira, website` | local (`host.openUrl`, `urls.item`) | `identifier key-number` |
| **91** | `Dashboard My Work — assigned/watching/reported/recent` | `enhancement, website` | local (`items.list` + `host.storage recent`) | #70 recent + #64-67 |
| **92** | `AI — Explain issue / Q&A in chat` | `enhancement, documentation` | local (`summarizeForChat` + `host.compose`) | #67 summarize |
| **93** | `AI — Draft issue from chat (NL → create)` | `enhancement, upstream, jira` | `openchamber#7647` (`items.create` + NL→JQL heuristic) | proposal §3.3 + `panel/jql-assist.ts` |
| **94** | `AI — Commit/PR message from issue key` | `enhancement, website` | local (`host.compose` + `branchSlugOf`) | #65 branch hint + #67 summarize |

Count: 15 new + #77-79 + #1/#2 already = ~20 parity items — matches “all possible” without duplicating § payloads.

Notes on the cuts:
* #80 is intentionally separate from #8 Saved filters (you have saved-filter scopes via `filters.list`); Atlascode/Linear both expose raw JQL/JQL presets — you don’t.
* #84 vs #85: inbox can already be built from search (`watcher=currentUser() updated>-1d`, `mentions`), while full changelog (`history` tab Atlascode shows) needs a contract extension.
* #87 is viewer-only so it’s local; upload stays #79 (`attachments` cap) — avoids re-bundling.
* #92-#94 mirror Atlascode’s Rovo trio (ask about issue, draft issue/PR/code from ticket) but map to what you already do: #92 is “Summarize + ask”, #93 is NL→`items.create`, #94 is `Start work`’s branch message generalized to commits.

## What’s left to the builder

* The exact body copy per issue (kept DRY: one paragraph Problem, one Proposal, Acceptance checklist, References). Builder must not invent Jira field names or payload keys — point at proposal §3.3/§3.4/§3.6.
* Filing order: 80→94 in one batch via `gh issue create --repo pgquiles/openchamber-jira`; add labels as `pgquiles` (pgarciaq lacks `addLabelsToLabelable`), verify `gh issue list --state open | grep -c` grows by 15, then close this spec’s tracking issue if one is created for it.
* Non-code file map: none — this spec is the only artifact until the builder files the issues (no `package.json` bump, no `site/` edit, no `verify` break).

## Open questions for partner (none block filing)

* Do you want `priority: high|medium|low` on each of the 15 now, or label triage later? Doc proposes first-guess priorities in the filing table but you can override.
* Should #11 `interactive demo` stay `website` and count as prior art for the “demo” part of completeness, or close it as superseded by screenshots?
