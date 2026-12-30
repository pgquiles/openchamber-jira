# Live verification against Jira Cloud

This is the checklist for issue
[#12](https://github.com/pgquiles/openchamber-jira/issues/12): exercise the
extension against a real Jira Cloud site, record what happened, and replace the
website's demo previews with real captures.

Use a **disposable Jira Cloud site** (the free plan is enough) and a **test
project**. Do not capture a production site: public screenshots must not expose
real project names, issue keys, titles, people, or account data.

## Before starting

- [ ] Disposable Jira Cloud site created, with a test project and at least one
      issue, one sub-task, one child issue, and a comment.
- [ ] A test account with **Browse projects**, **Create issues**, **Add
      comments**, and **Transition issues** in the test project.
- [ ] An API token for that account, kept out of the repository and out of
      screenshots.
- [ ] A separate OpenChamber profile or data directory, so the normal profile
      keeps its own Jira account. OpenChamber 2.10.0 keeps the site with each
      account, so the two-site run below can share one profile and keep both
      connections.
- [ ] Extension installed from the folder or the release ZIP. Record the
      version and the commit or ZIP checksum.

Record the environment once:

| Field | Value |
| --- | --- |
| Jira deployment | Jira Cloud, free plan |
| Site | `https://<test-site>.atlassian.net` |
| Test project | |
| OpenChamber version | 2.8.0 (0.3.0–0.3.3); 2.10.2 (0.3.4 two-site run) |
| Extension version | 0.3.0 (full run); 0.3.1 (check 11); 0.3.2 (refusals); 0.3.3 (field-name lookup); 0.3.4 (two-site run); 0.4.0 (0.4.0 additions); 0.5.0 (boards and sprints); 0.6.0 (rail panel) |
| Date | |

## Checklist

| # | Check | Expected | Result | Notes / evidence |
| --- | --- | --- | --- | --- |
| 1 | Install and approve | The extension appears in Settings → Extensions; the local tracker service and the Jira connection can be approved. | | |
| 2 | Connect | The account card accepts site, Atlassian email, and API token; `serverInfo` and `myself` succeed; the account shows connected. | | |
| 3 | Board tab | The Jira tab lists the test project's issues, most recently updated first. | | |
| 4 | People filters | **Assigned to me**, **Created by me**, and **Anyone** return the expected sets. | | |
| 5 | Project scope | Selecting the test project narrows the list; clearing it widens it again. | | |
| 6 | Search | A summary word, an issue key, and a pasted issue URL each find the issue. | | |
| 7 | Pagination | A query with more than one page returns the next page without duplicates. | | |
| 8 | Issue detail | Summary, status, assignee, priority, project, labels, Markdown description, comments, parent, sub-tasks, and children render. | | |
| 9 | Epic Link | A company-managed Epic Link child appears under its parent; a team-managed epic child appears under its epic. | | |
| 10 | Simple transition | The state pill moves the issue through a transition with no screen; Jira shows the new status. | | |
| 11 | Transition with a screen | The attempt fails with Jira's error naming the required fields; the issue header still opens Jira to finish it. | | |
| 12 | Session comment | With session comments enabled, start or finish a session linked to the issue; the comment is posted as ADF with a working session link and can be read back in Jira. | | |
| 13 | Token revoked | Revoke the API token in Atlassian; the next call fails with 401 and the account needs attention. | | |
| 14 | Recovery | Connect a fresh token; the account recovers without reinstalling the extension. | | |
| 15 | Read-only comments | The issue detail shows comments but no composer; the only user-facing writes are state changes and session comments. | | |

## Two-site run (OpenChamber 2.10.0 or newer)

Checks 1–15 use one site. Repeat them on a second disposable site, then add
these checks. They need the per-account site that 2.10.0 introduced, which is
also the extension's minimum host version from 0.3.4.

| # | Check | Expected | Result | Notes / evidence |
| --- | --- | --- | --- | --- |
| S1 | Add a second site | **Add account** asks for the site, prefilled with the active account's; a credential for the second site connects as its own account. | | |
| S2 | Two accounts at once | Both accounts stay listed and switchable; neither replaces the other. | | |
| S3 | Isolation | The same project key (or issue key) on both sites shows each site's own item, statuses, and priorities; a write on one site never appears on the other. | | |
| S4 | Links and session comments | A pasted link to site A opens site A's item while site B is active; a session started on site A keeps commenting there after switching to B. | | |
| S5 | Disconnect one | Disconnecting site A leaves site B connected and usable; site A's links read as unavailable instead of resolving against site B. | | |

## Screenshots

Capture these against the disposable site, with the test data only:

- [ ] Issues board, Jira tab, with the test project selected.
- [ ] Composer picker, open over a session, with the test issue visible.
- [ ] Issue panel, showing status, description, sub-tasks or children, comments,
      and the state control.
- [ ] Settings → Integrations → Extension accounts, with the test account card.

Use a 1440×900 viewport at 2× scale (the four site images are 2880×1800),
with OpenChamber set to its **light** theme to match the site.
Check every capture for tokens, email addresses, real project keys, and
unrelated sessions before committing it.

Replace all four images together, then remove any "demo data" caption or note
that described the old previews.

## Recording the result

- Add the date, site type, OpenChamber version, and extension version to this
  file (or to the #12 thread).
- For every live-only failure, open an issue in this repository, link it from
  #12, and note whether it is extension-side or an upstream tracker-contract
  gap.
- Keep the checklist in the repository so the next release can repeat it.

## 2026-12-17 run: 0.3.4 on OpenChamber 2.10.2, two sites

Environment: OpenChamber 2.10.2 (Linux desktop), extension 0.3.4 (`bac4f43`),
two disposable Jira Cloud sites with one account each (kept anonymous here),
one OpenChamber profile. The full 15-point checklist was not repeated; this run
covered the two-site checks S1–S5 plus a provider-level harness against both
real sites.

**Provider half** — a loopback harness that plays OpenChamber's part (outbound
proxy keyed by handle, `POST /tracker` provider calls), one account per site,
against the real sites: **16/16**. Per site: `auth.probe`, `auth.verify`,
`containers.list`, `states.list`, `items.list`, `items.get`, `comments.create`;
across sites: comment isolation, and the same key `OCT-1` answering each site's
own title. Evidence on
[#9](https://github.com/pgquiles/openchamber-jira/issues/9).

**Host half (S1–S5):**

| # | Check | Result |
| --- | --- | --- |
| S1 | Add a second site | Pass — **Add account** asked for the site, prefilled with the active account's. |
| S2 | Two accounts at once | Pass — both listed and switchable; neither replaced the other. |
| S3 | Isolation | Pass — `OCT-1` under each account showed that site's own title and only its own marker comment. |
| S4 | Links and session comments | Link half pass — with site B active, site A's link opened site A's item. Session-comment half blocked upstream on desktop: [openchamber#8947](https://github.com/openchamber/openchamber/issues/8947); the write path itself is verified by the harness above. |
| S5 | Disconnect one | Pass — the surviving site kept working; the disconnected site's link refused with `INSTANCE_NOT_CONNECTED` at the API and never resolved against the survivor. |

**Findings filed upstream during the run:**

- [openchamber#8947](https://github.com/openchamber/openchamber/issues/8947) —
  session comments never post from the desktop app: the Electron session origin
  is always loopback or empty, `isPublicSessionOrigin` refuses it, and the skip
  is silent (so the `started` record is never written and `completed` is
  skipped as `not-started`).
- [openchamber#8948](https://github.com/openchamber/openchamber/issues/8948) —
  a resolved link chip keeps serving the item's full stale context after its
  account is disconnected, in the same chat and in new chats, with no
  not-connected signal. Verified with a process watch that a stale render makes
  no connection to the site and wakes no service; the server refuses the read.
  Not a cross-site leak.

## 2026-12-17 run: the 0.4.0 additions

Extension 0.4.0 (`3349db3`), same two disposable sites and accounts as the
two-site run. The provider half ran through a loopback harness playing
OpenChamber's outbound proxy; the reply box was exercised in the app.

- [x] **Saved filters (#8)** — the account's three saved filters listed under
      their own group in the picker's filter menu; applying `Filter for OCT
      board` scoped the list to the 8 OCT issues with the fixed filters on
      top; a non-numeric filter id was refused with 400 before any search;
      site B listed none and was never read through site A's filter.
- [x] **Item rows (#6)** — `OCT-1` shows `due-date`, `components`, and
      `fix-version` rows, identical in the board list and the detail; the
      sprint row is correctly absent (the site's catalog carries no sprint
      field — left out, not empty); site B's `OCT-1` carries no leaked rows.
- [x] **Reply box (#40)** — a comment typed in the issue detail posted to Jira
      and was verified in the site's web UI.
- [x] **Account health (#3)** — the `health: {state:'ok'}` envelope verified
      live on `auth.verify`. The needs-attention trigger needs a permission
      gap the test account does not have, so its firing and clearing are
      covered by the unit tests instead (`test/account-health.test.ts`).

Setup data on site A's OCT project, kept for future runs: one component
("OpenChamber live check"), one version ("0.4.0-live-check"), a due date on
`OCT-1`, and two marker comments.

## 2026-12-17 run: boards and sprints (#7)

Extension main (`cb12556` + the discovery fix `50e3f5e`), same two disposable
sites. Provider-level through the loopback harness; 5/5:

- Site A's scrum board listed as `board-4` with `kind: 'board'` and its project
  as parent; a board scope returned the board's 8 issues through its own saved
  filter; `states.list` on the board answered its project's statuses.
- A sprint scope returned its member issue (`sprint-5` → `OCT-3`).
- Site B's kanban board listed with no sprints (its sprint query is skipped,
  not fatal) and its projects intact.

Two live findings, both handled:

- **The sprint container is not offered on site A**: its only sprint is
  `future`, and Jira Cloud exposes no sprint-activation endpoint to this
  token, so it cannot be made active from the harness. Active-only is the
  design; the *scope* was verified by calling it directly.
- **The Sprint and Story point estimate schema ids differ from what 0.4.0
  matched** (`gh-sprint`, `jsw-story-points`; the estimate absent from the
  `/field` catalog, next to a plain-float "Story Points" decoy). Fixed with
  schema-prefix matching and a `/field/search` fallback (PR #50); the search
  text is a hint, the schema decides.
- Sprint membership set through the Sprint custom field takes a while to reach
  Jira's sprint index: a scope read seconds after the write answered empty,
  and the same read minutes later answered with the issue. Not a defect; worth
  knowing when re-testing.

## 2026-12-18 run: the rail panel (#16)

Extension main (`d838ba6` + the live-fix `c1ad02b`), checked in the app against
site B's connected account, with the panel reading through `host.tracker`:

- The **Jira icon** appears in the context rail beside Git, Files and Terminal
  and opens the panel with the chat still in view.
- The list answers **Assigned to me** (and the other people filters), the
  declared state filters, and search; the account status badge shows the
  connected account.
- Selecting an issue shows the peek: state, priority, project, comment count
  and the item rows.
- **Link to chat** inserts a reference chip (through `host.attach`, after the
  first run showed `host.compose` only inserts text); **Open in Jira** leaves
  for the site; **Show more** stays disabled when the page has no cursor.

Live findings, both fixed the same day (PR #53): the loading spinner never hid
(the SDK spinner has no `hidden` prop — the panel now toggles a wrapper), and
Link to chat inserted plain text (now `host.attach`). The panel sources also
joined the typecheck, which corrected two guessed guest-wire shapes.

Opening the host's issue-detail tab from the panel waits on
[openchamber#8966](https://github.com/openchamber/openchamber/issues/8966);
the panel peeks and links until it exists.

## Last run

2026-11-26, OpenChamber 2.8.0 against a disposable Jira Cloud site (folder
install). The test data was one team-managed software project and one
company-managed project for the screen-gated transition. Full evidence is on
[#12](https://github.com/pgquiles/openchamber-jira/issues/12); the four
captures live in `site/assets/screenshots/`.

The 0.3.0 run recorded checks 1–15. After
[#26](https://github.com/pgquiles/openchamber-jira/issues/26), the 0.3.1 build
re-ran check 11:

- Check 11 passed: the transition was refused with HTTP 400 and
  `{"error":"Jira answered 400: Gate check (customfield_10046): Gate check is required.","code":"JIRA_REJECTED"}`.
  The message names the field and keeps its id; the issue stayed In Progress.
  The 0.3.0 run had returned HTTP 500 with the raw id.
- Checks 1–10 and 15 passed (0.3.0).
- Check 12 passed with a caveat (0.3.0): the ADF comment posted once, a second
  start was skipped as `already-posted`, and a non-public origin was skipped.
  The session link itself pointed at a placeholder origin, because the local
  deployment has no public URL.
- Check 13 exposed a gap (0.3.0): a revoked token makes Jira answer the issue
  search with an empty result, so the board goes empty while the account still
  reads connected and valid. The needs-attention state is the upstream
  token-health work in
  [#3](https://github.com/pgquiles/openchamber-jira/issues/3) and
  [openchamber#7648](https://github.com/openchamber/openchamber/issues/7648).
  The 0.3.1 failure mapping keeps a direct 401, but the empty search still
  hides the revocation from the board.
- Check 14 passed (0.3.0): reconnecting with a valid token restored the account
  and the board without reinstalling anything.

After [#3](https://github.com/pgquiles/openchamber-jira/issues/3), the 0.3.2
build re-ran the refusal path on the same site:

- A workflow-state read for a project that does not exist answered HTTP 404 and
  `{"error":"Jira answered 404: No project could be found with key 'NOPE'. The issue or project may be gone, or this account cannot see it.","code":"JIRA_NOT_FOUND"}`.
  A real project answered 200 on the same route, so the copy did not change the
  success path.
- The connect-time no-project refusal and the scoped-401 copy are unit-tested
  only: the demo site has one account with access to a project, and Atlassian
  creates scoped tokens in its web UI, not through the API. The revoked-token
  behavior from check 13 is unchanged: the host still invalidates the account,
  but a revoked token's search returns an empty list rather than a 401.

On 2026-11-27, the 0.3.3 build re-ran the field-name part of check 11 for
[#33](https://github.com/pgquiles/openchamber-jira/issues/33) and corrected the
0.3.1 note above:

- A custom field added only to the Resolve Issue Screen (`customfield_10059`,
  "Fallback probe") stayed out of `/rest/api/3/field` while it was not
  associated with the project's field scheme — absent at 0 s and again at
  45 s, catalog size 89 both times. `/rest/api/3/field/search?query=customfield_10059`
  returned exactly that field, and a search for a non-existent id returned
  none.
- Associating it with the field scheme (the field-scheme API, not the
  deprecated field-configuration one) did not add it to `/field` at once;
  `/field` listed it afterwards (90 fields) and still listed it a minute after
  the required flag was cleared. Requiredness lives in the field scheme, so a
  field a transition screen requires is associated, and an associated field
  reaches `/field`.
- The 400 itself could not be repeated: none of OCT-3's transitions is wired to
  the Resolve Issue Screen any more, so the required field did not fail a
  transition. The 0.3.1 400 above remains the recorded evidence for that error
  path.
- The real bundle connected and moved an issue through Jira with a harness that
  plays OpenChamber's outbound proxy (handle to the site origin, Basic
  credential, method allow-list): `auth.verify` answered 200, and the Done and
  In Progress transitions answered 200.
- Cleanup: the probe field was removed from the screen, unrequired,
  unassociated and deleted; the catalog returned to 89 fields, no probe field
  matched `/field/search`, and OCT-3 was back In Progress.

So `#33`'s fallback does not repair a permanent Jira omission of
transition-only fields; that omission does not exist for a field a transition
can require. It covers an id the *cached* catalog lacks: `/field` is cached for
five minutes, and Jira needs a short time to list a newly associated field.
The 0.3.1 release note and the first version of #33 overstated the case.

## 2026-12-30: 0.7.1 caption refresh (#69)

Environment: OpenChamber 2.10.2, extension 0.7.1 (b959e1b + #70 #71). Site captions refreshed to reference autocomplete/hover, branch hint + Copy, NL→JQL preview, Summarize, quick filters + Start work. No new PNGs — existing 7× 2880×1800 captures retained (light theme, 1440×900@2×); live 2880×1800 recapture deferred to next disposable-site run per Screenshots checklist (fixtures in test/panel-autocomplete.test.ts, test/panel-summarize.test.ts, test/panel-quick-filters.test.ts, test/panel-start-work.test.ts).

## Cleanup

- [ ] Disconnect the test account and remove the extension from the test
      profile.
- [ ] Revoke the test API token.
- [ ] Delete the test project or the disposable site.
- [ ] Keep the captures and the checklist; remove any local token files.
