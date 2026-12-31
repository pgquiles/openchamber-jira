# openchamber-jira

A Jira Cloud tracker for [OpenChamber](https://openchamber.dev). It adds Jira
wherever OpenChamber expects a tracker: a **Jira** tab on the issues board, a
**Link Jira Issue** action in the composer, issue previews, state changes,
session comments, and project mapping — plus a **Jira panel** in the context
rail beside the chat, drawn by the extension's own page.

The extension talks to Jira REST API v3 with the Atlassian account's email and
an API token. OpenChamber keeps the token; the extension's service never sees
it and reaches Jira only through OpenChamber's outbound proxy.

- Website and documentation: <https://pgquiles.github.io/openchamber-jira/>
- Issues and roadmap: <https://github.com/pgquiles/openchamber-jira/issues>
- Latest ZIP: <https://github.com/pgquiles/openchamber-jira/releases/latest/download/openchamber-jira.zip>

Requires OpenChamber **2.12.0** or newer, and a Jira **Cloud** site. Jira Server
and Data Center are refused — see the separate counterpart [whjvenyl/openchamber-jira-dc](https://github.com/whjvenyl/openchamber-jira-dc) (REST API v2, wiki markup) for Data Center and Server. 2.12.0 adds dashboard My Work and fixes desktop session comments; 2.10.0 was the first release that keeps the Jira site with each account, so several sites can be connected at once.

> **Using Jira Data Center or Server?** This extension is Jira Cloud only (REST API v3 + ADF). Use [whjvenyl/openchamber-jira-dc](https://github.com/whjvenyl/openchamber-jira-dc) for Data Center and Server (REST API v2, wiki markup) — it refuses Jira Cloud, just as this extension refuses Server/Data Center. No shared code or coupling.

## Install

1. Download `openchamber-jira.zip` from the
   [latest release](https://github.com/pgquiles/openchamber-jira/releases/latest),
   or clone the repository and use that folder:

   ```bash
   git clone https://github.com/pgquiles/openchamber-jira
   ```

   A checkout needs no build: OpenChamber runs the committed
   `service/main.js`. The npm scripts are for development only; see
   [Development](#development) to run the tests or rebuild the bundle.

2. Open **Settings → Extensions** in OpenChamber.

3. Paste the absolute path of this folder, or the path of
   `openchamber-jira.zip`, into **Folder, ZIP, or URL** and choose **Add**.

4. Allow the extension when OpenChamber asks. It asks to run a local service
   (the tracker service) and to connect to an external service (Jira).

A folder install runs from the folder and picks up changes on reload. A ZIP is
copied into OpenChamber's data folder.

## Connect Jira

1. Create an API token at
   <https://id.atlassian.com/manage-profile/security/api-tokens>.
   A classic token is simplest. A scoped token needs `read:jira-work`,
   `write:jira-work`, and `read:jira-user`.
2. In **Settings → Integrations → Extension accounts**, find the **Jira** card.
3. Fill in:
   - **Jira site**: `https://your-company.atlassian.net` (no path, no trailing
     slash)
   - **Username**: your Atlassian account email. The card's label is the neutral
     one OpenChamber uses for Basic auth; Jira calls this field the user name.
   - **Token**: the API token from step 1.
4. Choose **Connect**.

The extension checks `/rest/api/3/serverInfo` first, then identifies the account
through `/rest/api/3/myself`. A private site that redirects an unauthenticated
request to its sign-in page is still recognized as Jira Cloud.

### More than one account, on one site or several

The manifest declares `multipleAccounts`, so once the first account is connected
the card offers **Add account**. The new credential becomes the active account;
the board's account picker and the card switch between them. Each account keeps
its own token and permissions, which suits a shared workstation or a personal
account plus a service account.

OpenChamber keeps the **Jira site with each account**
([openchamber#7653](https://github.com/openchamber/openchamber/issues/7653),
[#7815](https://github.com/openchamber/openchamber/pull/7815)). **Add account**
asks for the site again, prefilled with the active account's, so two Atlassian
organizations can stay connected at once. Each account's projects, statuses,
priorities, filters, and writes go to its own site; a pasted link or a session
comment keeps the site it was made on, and disconnecting one account leaves the
other connected. The extension needs no extra setting for this: every call it
serves already carries the account's own site. Live verification of the
two-site path is tracked as
[#9](https://github.com/pgquiles/openchamber-jira/issues/9).

### Jira permissions

The token acts as your Jira user. For the features below, your account needs:

| Feature | Jira permission |
| --- | --- |
| Find issues, read details, projects and statuses | Browse projects |
| Change an issue's status | Transition issues |
| Post session comments | Add comments |

Only issues you can see in Jira appear in OpenChamber.

Connecting needs **Browse projects** somewhere on the site. An account that can
see no project is refused at connect, with the fix, instead of being connected
to a board that stays empty. A read-only token connects: **Transition issues**
and **Add comments** are checked by the action that needs them, so only that
action fails, with a message naming the missing permission or scope.

## Where Jira appears in OpenChamber

OpenChamber draws the board, the picker and the detail view itself; the rail
panel is the extension's own page. The Jira card in Settings holds only the
connection and its optional mapping; it is not the issue list.

| Where | How to get there | What it shows |
| --- | --- | --- |
| Rail panel | The **Jira** icon in the context rail beside the chat (Git, Files, Terminal) | The issues assigned to you, most recently updated first, with people, state and search filters. Selecting an issue shows a peek; link it into the chat or open it in Jira. |
| Issues board | `Ctrl+K` then `B` (`Cmd+K` then `B` on macOS), or the Command Palette → **Show or hide issues and PRs** | Choose **Jira** in the source menu at the top. The board opens on the repository tab when the project is a Git repository; the Jira tab is beside it. It remembers the tab you chose. |
| Composer | Click the **+** (Add attachment) button at the bottom-left of the composer → **Link Jira Issue** | The Jira picker: search, people, state, priority, and project filters. The `@` menu is OpenChamber's file mention picker; it does not list Jira issues. |
| Issue detail | Select an issue on the board, or open a `https://your-site.atlassian.net/browse/KEY-123` link | Description, comments, parent and children, and the available state changes, in the Tracker panel or tab. |
| Settings | **Settings → Integrations → Extension accounts → Jira** | Connect or disconnect an account, add another account on the same or another site, choose project mapping, and turn session comments on or off. It is not the issue list. |

The Jira tab and the composer action appear only while the account is
connected. If the board is already open, choose **Jira** from its source menu.
An issue linked from the composer stays on the session as a chip with its live
state.

**Changing state.** Open the issue from the **issues board**. The composer
picker's preview is for choosing an issue and is read-only, so it has no state
menu. In the board's detail (the side preview or the issue tab), the state pill
in the header is a menu. Pick another workflow state and the extension reads
the issue first, then resolves its available transition: a move to the status
the issue already has answers the issue without a transition, and an issue that
is gone or not visible refuses the move with Jira's 404 instead of an empty
answer. If Jira asks for fields the transition needs,
the change fails with Jira's own 400 error, which names the missing fields
(a custom field by display name and id, so it stays searchable); finish that
step in Jira from the issue's header link.

**Comments can be written from the issue detail.** OpenChamber draws a reply
box because the extension declares `capabilities.comments`; the comment is
converted from Markdown to ADF and posted to Jira. The same `comments.create`
handler also posts the optional **Session comments** summary when a session
starts, finishes, or fails. You need the **Add comments** permission in the
issue's project; without it the reply fails with Jira's own message.

**The Jira rail panel (#16).** The right rail is OpenChamber's strip of
panel icons beside the chat (Git, Files, Terminal, and any extension with a
panel entry). This extension's `contributes.panel.entry` opens the **Jira**
panel there, with the chat still in view: the issues **Assigned to me**
(or Created by me, or Anyone) most recently updated first, with the
declared state filters and a search box. Select an issue to see its state,
priority, project, comment count and item rows without leaving the panel,
then **Link to chat** (the host turns the link into a reference chip) or
**Open issue**, which the host opens in its issue-detail tab beside the chat
on desktop and web (the open-tracker-links setting, on by default) and in
the browser elsewhere. The panel reads through the host (`host.tracker`), so the
credential never reaches the page, and it follows the active account. The
people filters are the contract's three — Assigned, Created, Anyone; Jira's
Watching filter would need the tracker contract to grow.

**Keyboard.** `ArrowUp`/`ArrowDown` to move, `Enter` to peek, `Esc` to close,
`Tab` to cycle, `/` to open palette (`Link to chat`, `Open issue`, `Copy`,
`Start work`, `Summarize to chat` + presets), `Ctrl`/`Cmd`+`Shift`+`O`/`C`/`S`
still open/copy/start — see [docs → Where Jira appears](https://pgquiles.github.io/openchamber-jira/docs.html#using).

**Mobile.** Phone tab + one-handed triage — stack, 44px, pull, bottom-sheet. Requires host ≥2.10.0 with phone panel flag (`panel.mobile: true` + viewport), else browser fallback. See [docs → On the phone](https://pgquiles.github.io/openchamber-jira/docs.html#on-the-phone) and [#96](https://github.com/pgquiles/openchamber-jira/issues/96).

## Authentication and SSO

This extension uses HTTP Basic auth: your Atlassian account email plus an API
token. **SSO does not block this.** Atlassian API tokens authenticate even when
the organization enforces SAML single sign-on or two-step verification, and
Atlassian does not ask for an extra identity check when an SSO user creates a
token.

What an organization can still change:

- **API token policy.** An organization admin can block members from creating
  or using user API tokens, or cap their lifetime, through an Atlassian Guard
  authentication policy. When that is on, Jira answers 401/403 and the
  extension cannot override it. The account needs an exception, a service
  account, or OAuth.
- **Expiry and revocation.** New tokens expire after one year by default, and
  admins can revoke them earlier. After a revocation Jira's search answers with
  an empty result rather than 401, so a board that stops listing issues is the
  usual symptom; create a new token and reconnect.
- **Scopes.** A scoped token needs `read:jira-work`, `write:jira-work` and
  `read:jira-user`. A classic token works too, with the user's full access.
- **Product access.** The account must still be a licensed Jira user with
  permission to browse the projects.

Atlassian's current guidance discourages integrations that collect and store
personal API tokens. For a company rollout, an organization-approved service
account is the simplest interim step. OAuth 2.0 three-legged authorization is
the durable replacement; see the roadmap below for why it is not a one-line
manifest change for Jira.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| 401 after connecting | The token was revoked or expired, or a scoped token is missing a scope. Jira publishes no expiry for a personal API token, so the extension cannot warn before it lapses; the error says which case it can see. Create a token with the scope or reconnect. |
| A board that worked now lists nothing | The token was revoked or expired after connecting. Jira answers a search with an empty result for an invalid credential, so the account can still read **Connected**; the board and the picker go empty. Create a new token and reconnect. |
| 403 on connect | Jira denied the call. If the message says the account cannot browse any project, add it to one (or check the token scopes) and connect again. A read-only token is accepted. |
| 404 on an issue or project | The issue or project moved or was deleted, or this account cannot see it. Check the key in Jira and the account's project access. A project that disappeared from the board's picker no longer grants access to the account. |
| Empty picker | The default view is **open issues you can see**; check the state filter, project access, and that the Jira account is the one you expect. Choose **Assigned to me** to narrow it to your queue. |
| Connected, but no issues show | Open the **issues board** (`Ctrl/Cmd+K` then `B`) and choose the **Jira** tab, or use **+ → Link Jira Issue** in the composer. Settings shows only the connection and mapping. Typing `@` opens file mentions, not Jira. |
| No reply box in the issue detail | The reply box needs OpenChamber 2.10.0 or newer (the extension floor) and the **Add comments** permission; a failed reply shows Jira's own message. |
| Can't change status in the composer picker's preview | Expected: that preview only selects and links. Open the issue from the **issues board**; its detail has the state menu. |
| 429 | Jira rate-limited the site. The extension waits for `Retry-After` on reads (up to 3 attempts, 10 s total) and shows Jira's message with the reset time when it gives up. Writes are not retried. |
| “Only Jira Cloud is supported” | The URL points at Jira Server or Data Center — see the counterpart [whjvenyl/openchamber-jira-dc](https://github.com/whjvenyl/openchamber-jira-dc) for those deployments. |
| A transition fails | The workflow screen requires fields the tracker contract cannot fill. Complete that step in Jira. |


## What it supports

- **Listing and search** through JQL (`/rest/api/3/search/jql`), most recently
  updated first, on the **Jira** tab of the issues board and in the composer
  picker. The default is open issues you can see; choose **Assigned to me** for
  your own queue. Search matches summaries and issue keys.
- **State filters** `open`, `all`, `todo`, `in-progress`, `done`, mapped to
  Jira status categories. `canceled` is not offered because Jira has no native
  canceled category; canceled statuses report as `done`.
- **People filters** for issues assigned to you, created by you, or anyone you can see.
- **Saved filters** as a scope: the picker's filter menu lists the account's
  Jira saved filters (`/rest/api/3/filter/my`, at most 100) in a group of their
  own; the chosen one is applied by its numeric id and the fixed state, people
  and priority filters stay on top. The filter's JQL never leaves Jira, which
  evaluates it under the account's own permissions.
- **Priority filters** using the site's own priority names. `none` means the
  priority field is empty. The priority list is cached per site for five
  minutes.
- **Labels** and **projects as containers**, keyed by project key so the
  container id works directly in JQL.
- **Boards and sprints as scopes**: a site's Jira Software boards appear as
  containers with their active sprints nested under them (`kind` and `parent`,
  OpenChamber 2.9.0+). A board scope applies the board's own saved filter —
  Jira evaluates it under the account's permissions, and the board's JQL never
  leaves Jira; a sprint scope lists the issues in that sprint by id. Container
  ids (`board-<id>`, `sprint-<id>`) stay stable across renames, and a site
  without Jira Software answers projects only. Boards and sprints do not take
  part in project mapping, which covers projects.
- **Details**: Markdown description converted from Atlassian Document Format,
  up to 100 comments, parent and children, and a done/total count. Media and
  attachments become links, panels and expandos keep their tone or title, and
  status lozenges render as bold text.
- **Item rows**: sprint, story points, due date, components, and fix version
  show on the issue, in the board list and the detail alike. Sprint and story
  points are discovered by their custom-field schema, so localized field names
  still work; a field the site or the issue does not have is left out, never
  shown empty.
- **Item comments**: the reply box in the issue detail posts the comment to
  Jira as ADF, converted from Markdown.
- **Children**: native sub-tasks and parent, plus team-managed epic children and
  company-managed **Epic Link** children. The Epic Link field is discovered by
  its custom-field schema, so localized field names still work. A child list
  Jira truncates is marked rather than silently shortened.
- **State changes** through the issue's available transitions. The extension
  finds the transition whose destination is the requested status.
- **Session comments** posted as valid ADF, with the session link kept as a
  link mark. On OpenChamber 2.10.x the desktop app never posts them: its
  session origin is always local and the host refuses it
  ([openchamber#8947](https://github.com/openchamber/openchamber/issues/8947));
  a hosted web app on a public origin passes the check.
- **Account health**: a write Jira refuses for permission — a missing scope, a
  policy, a lost role — marks the account card **needs attention** with Jira's
  own reason, until a connect or a write succeeds again. Jira publishes no
  expiry for a personal API token, so expiry cannot be warned about.
- **Inbox**: Recent / Assigned tabs in the rail panel — Recent (assigned or reported, sorted updated) and Assigned (`assignee = currentUser()`). Local-first via `host.storage` badge keys `jira:inbox:read:${'{'}account{'}'}` / `jira:inbox:seen` and 5 m per-site cache, coalesced 60 s polling that skips when hidden. Watcher/mentions need #81 JQL passthrough.
- **Attachments**: inline thumb + lightbox for images (non-image: mime/size + Open in Jira). Thumbs fetched via pinned outbound proxy (`service/main.ts:54`) as blob URLs; 401/404 shows link + mime/size, not broken image. Upload needs #79 attachments cap.
- **Offline queue (per-account, best-effort, 400 field+id)**: + New issue (≥44px) stores `{containerId, summary, priority, assignee, createdAt}` to `host.storage` `jira:offline-queue:${'{'}account{'}'}` as JSON array (50-cap, evict oldest; quota → in-memory Map fallback); Sync iterates queue, 400 shows `field+id` with “Fix and retry”, no duplicate on 429 via `syncAttemptId`, no write without explicit Sync click. See [docs → On the phone](https://pgquiles.github.io/openchamber-jira/docs.html#on-the-phone).
- **Phone thumb workflow (#103)**: swipe-right → state picker bottom-sheet preview (gated toast when missing `stateUpdate` cap, no `host.tracker` write), swipe-left → assign-to-me preview (gated on assignee, fallback chip), `navigator.vibrate(20)` + no-op fallback (80px threshold, 44px target), pull-to-refresh on list at top (skips `document.hidden`, 60s `lastPullAt` dedup, 429 3×10s via inbox wave), bottom-sheet via `pushOverlay`/`popOverlay`/`overlayStack` (Esc closes sheet first, `focusSearch()` on close, no second keydown), Add to Calendar all-day `YYYYMMDD` intent (not `T00:00:00Z`).
- **Dashboard — My Work (#92)**: groups at top of rail panel — Assigned (`assignee = currentUser()`), Watching (`watcher = currentUser()`), Reported (`reporter = currentUser()`), Recent (`(assignee OR reporter) AND updated>-7d ORDER BY updated DESC`). Each shows count badge + first 3 keys with state/priority + “View all” applying filter to main list. Collapsible per-account via `host.storage` `jira:dashboard:collapsed:{account}` (quota → in-memory fallback). Reuses 5m `inboxCache` + 60s `document.hidden` coalesce; Watching 400 → chip “watching unavailable → #81” with 3 fetches, not duplicate Assigned; `Esc` does not close dashboard.
- **Deep links — paste unfurl (#91)**: paste a Jira URL (`/browse/KEY` or `?selectedIssue=KEY`) — validates pinned host (`*.atlassian.net` + custom), strips query to `${origin}/browse/${KEY}`, extracts `key-number` via `isJiraKey`/`KEY_RE`, fetches title via `host.tracker.get` with 5m `linkCache`, copies `[[KEY](url) Title]` via `deepLinkMarkdown` and toasts `Copied [[KEY](url) Title]`; 401/404 degrades to plain link (no error toast); detail + palette **Copy link**; no `host.fetch`.
- **Bulk triage — checkbox bar (state-only, #82)**: checkbox per row 44px + `Shift+click` range + `Ctrl/Cmd+click` toggle (`lastClickedIndex`), bottom bar `oc-bulk-bar` **Move to …** via palette `pushOverlay` (no second keydown), loops `host.tracker.items.updateState` per `identifier` gated by `stateUpdate` (toast `Connect Jira / update extension` when missing, no write), 429 3×10s per-item with coalesced toast `Moved 4/5 — 1 missing transition`; `Esc` clears via `keyboard-router`, filter change clears, hide Assign/label entirely.
- **Explain Q&A — ask about issue in chat ([#93](https://github.com/pgquiles/openchamber-jira/issues/93))**: **Ask about issue** in peek/detail next to Summarize — pure `formatExplainPrompt(item:{key,summary,url}, question:string):string` reuses `summarizeForChat(item)` (800k + 65k×3, 950k cap), returns `About KEY: summarize\n\nQ: question || 'Explain this issue'\n\nIssue: KEY url` plain text, caps total at 2MB slice if >2_000_000; `host.compose({text, mode:'append'})` + cite key, fallback to chip + toast `Copied for chat` when `typeof host.compose !== 'function'` (old host &lt;2.10); XSS safe, no token leak (service `service/main.ts:54` pinned proxy + `instanceHandleCache`), single `createKeyboardRouter`, no second keydown, preserves `Ctrl/Cmd+Shift+O/C/S` + `altKey` guard.
- **Commit/PR message from issue ([#95](https://github.com/pgquiles/openchamber-jira/issues/95))**: **Copy commit message** in peek/detail `oc-actions` (44px) — pure `formatCommitMessage(item:{key,summary,url}):string` → `` `${key}: ${summary?.trim() || '(no summary)'}\n\nIssue: ${key} ${url}` ``, handles missing `url` (never `undefined`), `navigator.clipboard.writeText` + fallback `host.toast({copy:{text}})` toast “Copied commit message”; **Insert PR description** — pure `formatPrDescription(item):string` → `summary + "\n\n" + summarizeForChat(item)` truncated 950k cap, total ≤2MB slice, `host.compose({text, mode:'append'})` + fallback chip+toast “Copied for PR” when `host.compose` missing; XSS plain text, no token leak, no `host.fetch`, reuses single `createKeyboardRouter`.
- **Home widget / Live Activity ([#101](https://github.com/pgquiles/openchamber-jira/issues/101))**: widget shows `assignedCount` + `dueTodayCount` (local `YYYY-MM-DD` via `fields.dueDate === today`) + first 2 `recentKeys` via `host.tracker.list({state:'open', people:'me'})` + `host.storage.get('jira:recent:{account}')` → pure `formatWidgetSnapshot(items)`; tap opens panel tab [#96](https://github.com/pgquiles/openchamber-jira/issues/96) if present else `host.openUrl('/browse/{id}')` fallback; 401/404 → stale counts + toast `Connect Jira / update extension`, no throw, token never leaves proxy (`service/main.ts:54`).
- **Siri / Shortcuts + Spotlight ([#102](https://github.com/pgquiles/openchamber-jira/issues/102))**: `Show my Jira queue` + `Open ENG-123` via `host.tracker.list({state:'open', people:'me'})` → pure `formatIntentResponse(query, items)` (`previewJql` + `About queue: summarizeForChat(firstItem)` + `Q: query` + `Issue: KEY url`, 950k→2MB slice, plain text, never `Bearer/token`, XSS literal) + `host.openUrl` fallback; Spotlight via pure `indexSpotlightEntry(item) → {key, title: summary||key, url: browse/{id} fallback}` preserving `key+title+url`; single `createKeyboardRouter`/`overlayStack`, no second keydown.
- **Share sheet → link ([#99](https://github.com/pgquiles/openchamber-jira/issues/99))**: OS share `{text,url,image}` → `parseSharePayload({text,url,image})` scans `url+text` for `isJiraKey [A-Z][A-Z0-9_]+-\d+` (same as `panel/view.ts`, prefers url key, normalizes `url` to `/browse/{id}` when host missing, `kind` link/text/image, XSS plain text never `innerHTML` but extracts key via regex), recent picker reuses `host.storage jira:recent:{account}` + `pushOverlay`/`overlayStack` (single `createKeyboardRouter`), `host.compose({text: [[KEY](url) Title]})` chip as `#91 deepLinkMarkdown` + toast, draft path gated — no write without `#94 createmeta` (`openchamber#7647`) → toast “Draft needs #94 / Draft preview needs #94 / openchamber#7647”.
- **Push quick actions — Open / Move / Reply ([#100](https://github.com/pgquiles/openchamber-jira/issues/100))**: push with quick actions `Open`/`Move`/`Reply` gated on paired relay — check `host.storage jira:relay:paired` (disabled if missing → toast “Pair device in Settings → Machines”), `host.tracker.items.updateState` loop as `#82 bulk` (gated toast when missing `stateUpdate`, 429 3×10s coalesced, one toast “Moved 4/5 — 1 missing transition”), Reply posts `comments.create` ADF (403/429 surfaced via toast), revoke per-device via `host.storage.delete` no throw, single `createKeyboardRouter`/`overlayStack`, preserves `Ctrl/Cmd+Shift+O/C/S` + `altKey` guard, no `host.registerPalette`/raw JQL/`attachments.upload`.

## Limits and known behavior

- Jira **Cloud** only. For Server and Data Center use the counterpart [whjvenyl/openchamber-jira-dc](https://github.com/whjvenyl/openchamber-jira-dc) (REST API v2, wiki markup).
- Comments are read in one page of up to 100 per issue. If the newest comments
  still exceed OpenChamber's response size, the oldest ones are left out.
- The picker reads up to 100 issues per page; more pages are available through
  Jira's next page token.
- Transition screens that demand extra fields (resolution, comment, custom
  fields) cannot be completed through the tracker contract. Jira's own error is
  shown instead of guessing values; it names the fields (a custom field by
  display name and id), and the issue header opens the item in Jira to finish
  the step.
- Field names for that error come from `/rest/api/3/field`, cached for five
  minutes per site, and from an exact-id `/field/search` that runs for every
  custom field the failure names — its answer wins over the catalog, so a
  renamed field shows its fresh name within a minute. One id at a time, up to
  ten per failure; the raw id survives when neither source knows the field.
- Reads that Jira rate-limits (429, or 503 with `Retry-After`) are retried, up
  to three attempts and 10 seconds total. Writes are never retried, so a
  comment or transition cannot be duplicated; when the retries run out, the
  error names the reset time. Duplicate reads are also coalesced by
  OpenChamber's read cache.
- The extension does not create, edit, or delete issues, and does not upload
  attachments. Creating and editing need the tracker contract to grow, tracked
  as [#2](https://github.com/pgquiles/openchamber-jira/issues/2) and upstream
  [openchamber#7647](https://github.com/openchamber/openchamber/issues/7647).
  Inline media and attachments in a description appear as links to Jira's
  attachment endpoint; media that is not an attachment opens only in Jira. A
  panel or expando keeps its tone or title, and an ADF node the converter does
  not know appears as `[nodeType]` rather than disappearing.
- Project mapping and session comments are optional OpenChamber features; turn
  them on from the Jira account card after connecting.
- Several accounts can be connected and switched from the board or the account
  card. They may live on different Jira sites, each with its own token,
  projects, and links
  ([openchamber#7653](https://github.com/openchamber/openchamber/issues/7653)).

## Roadmap

Ordered by what unlocks the most:

1. **OAuth 2.0 3LO** for organizations that block personal API tokens
   ([#1](https://github.com/pgquiles/openchamber-jira/issues/1)). Jira's 3LO
   tokens are sent to `api.atlassian.com/ex/jira/{cloudId}`, not directly to
   the site origin, so this needs an upstream way to resolve the cloud id and
   reach that gateway (or a small relay) in addition to the `auth.oauth` block.
   Still blocked upstream by
   [openchamber#7646](https://github.com/openchamber/openchamber/issues/7646):
   guest trackers have no API origin.
2. **Create and edit + triage caps (batch) — items.create/update, assign, watchers, links, attachments, worklog**
   ([#2](https://github.com/pgquiles/openchamber-jira/issues/2)). Proposal
   [2026-12-30 tracker create/update batch](docs/proposals/2026-12-30-tracker-create-update-batch.md)
   extends the tracker contract with `items.create`/`items.update` and
   capability-gated `assign`, `watchers`, `links`, `attachments`, `worklog`;
   tracked upstream in
   [openchamber#7647](https://github.com/openchamber/openchamber/issues/7647)
   (follow-ups 2026-12-18 and 2026-12-29; see proposal § References).

**Done upstream:** **Open the host's issue detail from the rail panel**
([#55](https://github.com/pgquiles/openchamber-jira/issues/55)) — the panel
peeks at the issue and links it into the chat; opening the real detail tab now
uses the upstream host API
([openchamber#8966](https://github.com/openchamber/openchamber/issues/8966))
via `Open issue`. Several Jira sites per OpenChamber also done: the tracker
host keeps a site with each account
([openchamber#7653](https://github.com/openchamber/openchamber/issues/7653),
[#7815](https://github.com/openchamber/openchamber/pull/7815)); the 0.3.4 run
verified the two-site path live on 2.10.2
([#9](https://github.com/pgquiles/openchamber-jira/issues/9)), and filed two
host findings from that run
([openchamber#8947](https://github.com/openchamber/openchamber/issues/8947),
[openchamber#8948](https://github.com/openchamber/openchamber/issues/8948)).

The 15-point [live verification checklist](docs/live-verification.md) was run
against a disposable Jira Cloud site with OpenChamber 2.8.0. The 0.3.0 run
recorded the full checklist, 0.3.1 re-ran check 11 after
[#26](https://github.com/pgquiles/openchamber-jira/issues/26) (Jira's 400 now
reaches the client with the required field's name and id), and 0.3.2 re-ran the
refusal path for [#3](https://github.com/pgquiles/openchamber-jira/issues/3):
a missing project answered HTTP 404 with the new "gone or not visible" copy.
0.3.3 measured what `/rest/api/3/field` actually omits after
[#33](https://github.com/pgquiles/openchamber-jira/issues/33) and corrected the
0.3.1 note: a field stays out of the catalog while it is not associated with
the project's field scheme, and reaches the catalog once it is, which is what a
transition that requires it needs. The exact-id `/field/search` fallback covers
the window in between and the extension's own five-minute cache.
Results are on [#12](https://github.com/pgquiles/openchamber-jira/issues/12),
and the checklist stays in the repository for the next release. 0.3.4 raises
the floor to OpenChamber 2.10.0; its run on 2.10.2 covered the two-site
checks S1–S5 and passed them, with two upstream findings
([openchamber#8947](https://github.com/openchamber/openchamber/issues/8947),
[openchamber#8948](https://github.com/openchamber/openchamber/issues/8948)).
Results are on [#9](https://github.com/pgquiles/openchamber-jira/issues/9).

The website lives in `site/` and deploys to GitHub Pages from `main` through
`.github/workflows/pages.yml`. The extension has its own CI: every pull request
and push to `main` runs the verification suite, fails on a stale
`service/main.js`, and uploads the ZIP; a `v*` tag publishes a GitHub Release
with that ZIP attached.

## Development

```bash
npm install
npm run typecheck   # tsc
npm test            # rebuild the bundle, then bun test (adf, jira, service contract)
npm run build       # bundle service/main.ts -> service/main.js
npm run check       # openchamber-guest-check .
npm run verify      # all of the above
npm run zip         # openchamber-jira.zip
```

Layout:

| Path | Purpose |
| --- | --- |
| `package.json` | Extension manifest and scripts |
| `service/main.ts` | Tracker service: handlers, Jira calls, HTTP server |
| `service/adf.ts` | Atlassian Document Format ↔ Markdown |
| `service/jira.ts` | Status/priority mapping, JQL, key checks, epic helpers |
| `service/main.js` | Built bundle; this is what OpenChamber runs |
| `test/fixtures/fake-jira.ts` | Jira Cloud stand-in for contract tests |
| `test/service.test.ts` | End-to-end service tests through a proxy that enforces the contract |
| `test/adf.test.ts`, `test/jira.test.ts` | Unit tests |

The contract tests spawn the built `service/main.js`, send `POST /tracker`
requests with the service bearer, and play OpenChamber's outbound proxy in
front of a fake Jira. Read requests go through GET-only handles; writes use
POST. That is how the tests catch a method the real host would refuse.

CI runs the same steps on every pull request and push to `main`, after building
once and failing if the checked-in bundle changed. The `verify` check is the one
`main` requires.

Rebuild after changing `service/*.ts`; OpenChamber runs the bundled
`service/main.js`, not the TypeScript sources.
