# SDD ledger — plan: docs/superpowers/plans/2026-12-31-dashboard-bulk-links.md

Branch: sdd/2026-12-31-dashboard-bulk-links
Base: 654283a plan: dashboard + bulk + links — SDD T1 dashboard + T2 links/bulk
Worktree: /home/pgarciaq/dev/openchamber/openchamber-jira/.worktrees/sdd/2026-12-31-dashboard-bulk-links

## Preflight scan (2026-12-31)

| Pair | Shared | Produces vs Consumes | Finding | Ruling |
|------|--------|----------------------|---------|--------|
| T1 ↔ T2 | panel/view.ts, panel/main.ts, site/index.html, site/docs.html, README.md | T1 adds dashboardGroups/dashboardStorageKey + engines bump + dashboard wiring + collapsed storage; T2 adds parseJiraUrl/deepLinkMarkdown + bulk checkbox bar reusing same helpers/storage | Overlap in panel wiring + site Features (14→17) must not double-bind keydown or duplicate cards | Ruling: T1 owns engines bump + dashboard groups + collapsed key; T2 reuses dashboardStorageKey + adds links/bulk via same overlayStack, no second keydown |
| T1 internal | panel/view.ts dashboardGroups | Must be pure, no host call, watcher JQL needs #81 fallback chip wording | Pure helper only returns JQL strings, fallback handled in main.ts on 400 | Ruling: dashboardGroups returns JQL strings; main.ts detects 400 watcher error → chip “watching unavailable” |
| T2 internal | panel/view.ts parseJiraUrl | URL may contain http/custom domain, extra query, evil host | Must validate pinned host origin, not just atlassian.net | Ruling: parseJiraUrl checks hostOrigin against pinned proxy host, returns null on unknown host |

No blocking contradictions. Proceed to T1.

## Tasks
- [x] Task 1: #92 dashboard — groups + storage + site/docs (340 pass, check-guest ready)
- [x] Task 2: #91 + #82 bulk state-only — paste unfurl + checkbox bar (358 pass, verify green, commit c26c0e8)

Task 1 review: Needs fixes (612d6ec) — Important: source-grep tests not behavioral, watcher query cast undocumented; Minor: missing panel-view.test.ts, badge type, cacheKey docs, placement, 429

Task 1: complete (commits 654283a..818fd09, review approved after fix — behavioral tests + HOST_REJECTED)
Task 2: complete (commit c26c0e8, report task-2-report.md) — Step 1-8 done: parseJiraUrl/deepLinkMarkdown + linkCache + bulk checkbox bar + pane wiring + docs + verify

Task 2 review 818fd09..fd21221: Needs fixes — Important: shift-range DOM divergence (lastClickedIndex overwritten), 429 50ms not 10s, grep tests, harness scaffolding dummy IIFEs — awaiting fix round
Task 2 fix: complete — shift-range prev+DOM sync, 429 10s prod/50ms test via getBulkBackoffMs, behavioral happy-dom tests, scaffolding removed, verify 359 pass
