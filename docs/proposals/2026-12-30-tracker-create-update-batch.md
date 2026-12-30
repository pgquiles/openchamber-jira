# Tracker create/update + triage capabilities — batch proposal

**Date:** 2026-12-30
**Status:** Draft proposal for upstream — queued behind [openchamber#7647](https://github.com/openchamber/openchamber/issues/7647)
**Author:** `pgquiles/openchamber-jira` (consumer: Jira Cloud tracker extension)
**Branch:** `sdd/2026-12-30-panel-polish-and-chat-native` — Phase 3 A-write + B
**Related:** [#2](https://github.com/pgquiles/openchamber-jira/issues/2) (Create and edit Jira issues from OpenChamber), [#55](https://github.com/pgquiles/openchamber-jira/issues/55) (Open host detail from rail panel — now **Done** via [openchamber#8966](https://github.com/openchamber/openchamber/issues/8966)), [openchamber#7646](https://github.com/openchamber/openchamber/issues/7646) (OAuth, separate track)

> This doc is the A-write deliverable for the panel polish plan. It batches the upstream contract shapes so a single PR can add `items.create` / `items.update` and the triage capabilities. No code in this repo depends on it; `npm run verify` stays green on doc-only.

---

## 1. Context

The tracker contract today (SDK `2.10.2`, `apiVersion: 1`, `tracker.wire: 1`) exposes:

- `items.list` / `items.get` — list + read (JQL, filters, containers)
- `items.updateState` — transition an issue to another status
- `comments.create` — post a comment (Markdown → ADF) + session comments
- `containers.list` / `fields.list` / `filters.list` — metadata

A Jira user who wants to file an issue, fix a summary, or set an assignee / priority / labels must leave OpenChamber for Jira. The same gap applies to any tracker served by an extension (YouTrack, Plane, etc.).

Upstream sequencing: this was filed as [openchamber#7647](https://github.com/openchamber/openchamber/issues/7647) with the condition that tracker create/update reuse the same editor as source-control item editing in [#6570](https://github.com/openchamber/openchamber/pull/6570). [#6570](https://github.com/openchamber/openchamber/pull/6570) was closed as *not planned* on 2026-12-16. Two follow-ups from this repo asked whether sequencing should change:

- 2026-12-18 — [comment 7835087779](https://github.com/openchamber/openchamber/issues/7647#issuecomment-7835087779): "Does that change the plan … proceeding with create/update against the tracker contract's own shape, or keeping it on hold?"
- 2026-12-29 — [comment 8201040001](https://github.com/openchamber/openchamber/issues/7647#issuecomment-8201040001): gentle nudge — "From the provider side nothing blocks — the contract would grow `items.create`/`items.update` … Happy either way."

This proposal answers that nudge: proceed against the tracker contract's own shape, batching create/update + triage caps so review is one PR, implementation in this extension is one follow-up.

**Prior Jira-extension issue:** [#2](https://github.com/pgquiles/openchamber-jira/issues/2) — accepted, blocked on upstream contract. This doc is the payload that closes #2 once the host lands it.

---

## 2. Goals / Non-goals

**Goals:**

- Add capability-gated `items.create` and `items.update` to `TrackerProviderMethod`.
- Add triage capabilities the Jira API already supports and that map 1-1 to host UI affordances: `assign`, `watchers`, `links`, `attachments`, `worklog` plus `create`/`update` themselves.
- Keep read-only trackers unchanged: no capability → no write method exposed, no UI entry point.
- Preserve existing global constraints: `engines.openchamber >= 2.10.0`, `apiVersion: 1`, `wire: 1`, `identifier: "key-number"`, `urls.item: ["/browse/{id}"]` — no bump required.
- Make field discovery explicit via `createmeta`/`editmeta` (Jira `/rest/api/3/issue/createmeta` + `editmeta`), not guessed.

**Non-goals (this PR):**

- OAuth 3LO ([openchamber#7646](https://github.com/openchamber/openchamber/issues/7646)) — separate.
- Board drag-and-drop of tracker containers ([openchamber#8948](https://github.com/openchamber/openchamber/issues/8948)) — separate.
- New `issueType` taxonomy beyond what Jira's `issuetype` already exposes via `fields.list`.

---

## 3. Proposed contract (SDK types)

### 3.1 `TrackerProviderMethod` union — additive

```ts
type TrackerProviderMethod =
  | "items.list"
  | "items.get"
  | "items.updateState"
  | "comments.create"
  | "items.create"          // NEW
  | "items.update"          // NEW
  | "watchers.list"         // NEW — optional, gated by capabilities.watchers
  | "watchers.add"          // NEW
  | "watchers.remove"       // NEW
  | "links.list"            // NEW — gated by capabilities.links
  | "links.create"          // NEW
  | "links.delete"          // NEW
  | "attachments.upload"    // NEW — gated by capabilities.attachments
  | "worklog.list"          // NEW — gated by capabilities.worklog
  | "worklog.create"        // NEW
  | "containers.list"
  | "fields.list"
  | "filters.list";
```

`TRACKER_PROVIDER_WRITE_METHODS` grows to include `items.create`, `items.update`, and any triage write listed above. Server route `POST /trackers/:trackerId/method` validates method against declared capabilities; unknown method → `400` with `error.code: "capability_not_declared"`.

### 3.2 Capabilities — additive, all default `false`

```ts
type TrackerCapabilities = {
  // existing — unchanged
  multipleAccounts?: boolean;
  stateUpdate?: boolean;
  children?: boolean;
  labels?: boolean;
  priority?: boolean;
  fields?: boolean;
  filters?: { people?: boolean; priority?: boolean; saved?: boolean };
  projectMapping?: boolean;
  sessionComments?: boolean;
  comments?: boolean;

  // NEW — Phase 3 batch
  create?: boolean;
  update?: boolean;
  assign?: boolean;       // set assignee on create/update; separate from generic fields
  watchers?: boolean;     // list/add/remove watchers
  links?: boolean;        // issue linking (blocks, relates, duplicates)
  attachments?: boolean;  // upload + attach via host file picker
  worklog?: boolean;      // list/create worklog entries
};
```

Manifest example (this extension, on contract landing):

```json
{
  "openchamber": {
    "tracker": {
      "capabilities": {
        "create": true,
        "update": true,
        "assign": true,
        "watchers": true,
        "links": true,
        "attachments": true,
        "worklog": true
      }
    }
  }
}
```

A provider that declares only `create` + `update` gets issue creation/editing without triage; read-only trackers declare none.

### 3.3 `items.create` — payload and response

**Request** `POST /trackers/:id/method` with `method: "items.create"`:

```ts
type ItemsCreateParams = {
  containerId: string;          // required — project key (e.g. "ENG") or board/sprint id
                                //            Jira: project key resolves to /rest/api/3/issue + fields.project
  summary: string;              // required — trimmed, 1..255 chars; blank → 400
  description?: string;         // optional — Markdown; host passes through, provider converts Markdown→ADF
                                //            Jira: description ADF; empty → omitted
  issuetype: string;            // required — Jira issue type name or id (e.g. "Bug", "Task", "Story")
                                //            validated against createmeta; unknown → 400 with createmeta hint
  priority?: string;            // optional — site priority name (e.g. "High"); "none" → omitted
                                //            validated against fields.list priority catalog
  labels?: string[];            // optional — normalized [a-z0-9-], deduped; provider lowercases if needed
  parentId?: string;            // optional — epic/sub-task parent key (e.g. "ENG-10"); enables Epic Link / sub-task
  assignee?: string;            // optional — accountId or email; gated by capabilities.assign
                                //            Jira: PUT /rest/api/3/issue/{key}/assignee
};
```

**Response** `200`:

```ts
type ItemsCreateResult = {
  id: string;                   // "ENG-123" — key-number per identifier contract
  url: string;                  // "/browse/ENG-123" — host opens via openUrl
};
```

**Error mapping (Jira → host):**

| Jira | Host `error.code` | Message |
|------|-------------------|---------|
| 400 missing/invalid field | `validation` | Field name + id from createmeta (display name + `customfield_xxx`), same rendering as transition error |
| 401/403 permission | `forbidden` | Jira's 403 body or scope hint |
| 429 | `rate_limited` | `Retry-After` honored server-side; not retried on writes |
| 404 parent/container | `not_found` | Parent key or container gone |

**Example — create a Bug in ENG:**

```json
{
  "method": "items.create",
  "params": {
    "containerId": "ENG",
    "summary": "Login timeout on retry",
    "description": "Repro: hit **Retry** with expired token.\n\nExpected: re-auth prompt shown.",
    "issuetype": "Bug",
    "priority": "High",
    "labels": ["login", "retry"],
    "assignee": "557058:6b0c12e4-...",
    "parentId": "ENG-10"
  }
}
```

Provider translates to:

```
POST /rest/api/3/issue
{
  "fields": {
    "project": {"key": "ENG"},
    "summary": "Login timeout on retry",
    "description": {"type":"doc","version":1,"content":[...]},
    "issuetype": {"name": "Bug"},
    "priority": {"name": "High"},
    "labels": ["login","retry"],
    "parent": {"key": "ENG-10"},
    "assignee": {"accountId":"557058:6b0c12e4-..."}
  }
}
```

### 3.4 `items.update` — payload and response

**Request** with `method: "items.update"`:

```ts
type ItemsUpdateParams = {
  id: string;                   // required — "ENG-123"
  summary?: string;             // optional — patch semantics; omitted → unchanged; "" → 400 (no blank)
  description?: string;         // optional — Markdown→ADF patch; omitted → unchanged; "" → clear? → see § 3.5
  priority?: string | null;     // optional — site priority name; null → clear (set none)
  labels?: string[];            // optional — replaces labels (full set); omit → unchanged
  assignee?: string | null;     // optional — gated by capabilities.assign; null → unassign
};
```

Patch semantics: only keys present are sent to Jira (`PUT /rest/api/3/issue/{id}` with `fields` containing only those keys). `issuetype` and `containerId` are not patchable here; moves go through Jira itself or a future `items.move` (out of scope).

**Response** `200`:

```ts
type ItemsUpdateResult = {
  id: string;                   // "ENG-123" — echo
};
```

**Example — update priority + assignee:**

```json
{
  "method": "items.update",
  "params": {
    "id": "ENG-123",
    "summary": "Login timeout — retry with backoff",
    "priority": "Highest",
    "labels": ["login", "retry", "p1"],
    "assignee": "557058:6b0c12e4-..."
  }
}
```

### 3.5 Field-discovery contract (createmeta/editmeta)

Providers that declare `create`/`update` MUST expose the fields they support via a discovery call so the host can render required-field errors without guessing:

- `GET /rest/api/3/issue/createmeta?projectKeys=ENG&issuetypeNames=Bug&expand=projects.issuetypes.fields`
- `GET /rest/api/3/issue/{id}/editmeta`

The host forwards Jira's 400 `errorMessages` + `errors` with field names resolved via `GET /rest/api/3/field` catalog (cached 5 min per site, same as transition path). Custom fields show `displayName (customfield_xxx)` so the user can search Jira for the field's project association.

Clearing `description`: `""` clears the field only if the site allows it; otherwise provider returns `validation` with "Field Description cannot be blank". This matches Jira's own behavior per field scheme.

### 3.6 Triage payloads (capability-gated)

These share `id: string` (issue key) as scope; all gated, all opt-in per capability.

```ts
// watchers — capabilities.watchers
type WatchersAddParams    = { id: string; accountId: string };
type WatchersRemoveParams = { id: string; accountId: string };
type WatchersListResult   = { watchers: Array<{ accountId: string; displayName: string }> };

// links — capabilities.links === true
type LinksCreateParams = {
  id: string;                   // source, e.g. "ENG-123"
  targetId: string;             // e.g. "ENG-456"
  type: string;                 // Jira link type: "Blocks", "Relates", "Duplicates", etc.
  inward?: string;              // optional free-text comment on link
};
type LinksDeleteParams = { id: string; linkId: string };

// attachments — capabilities.attachments
type AttachmentsUploadParams = {
  id: string;
  files: Array<{ name: string; mime: string; size: number; data: string }>; // host file picker → base64 chunk
};

// worklog — capabilities.worklog
type WorklogCreateParams = {
  id: string;
  timeSpent: string;            // e.g. "2h 30m" — Jira's timeSpent
  comment?: string;             // Markdown→ADF
  started?: string;             // ISO-8601; defaults to now
};
```

Each maps 1:1 to Jira REST:

| Method | Jira |
|--------|------|
| `watchers.list/add/remove` | `GET/POST/DELETE /rest/api/3/issue/{id}/watchers` |
| `links.list/create/delete` | `GET /rest/api/3/issue/{id}/remotelink` or `/rest/api/3/issueLink` |
| `attachments.upload` | `POST /rest/api/3/issue/{id}/attachments` (X-Atlassian-Token: no-check) |
| `worklog.list/create` | `GET /rest/api/3/issue/{id}/worklog`, `POST /rest/api/3/issue/{id}/worklog` |

Providers MAY implement a subset: e.g. this extension will ship `create/update/assign/links/watchers` first, `attachments/worklog` second, each behind its capability flag. Host descriptor shows only the entry points for declared caps.

---

## 4. Host UI entry points (reuse #6570 editor where possible)

The maintainer condition on [#7647](https://github.com/openchamber/openchamber/issues/7647) was "use the same editor as source-control item editing in #6570, so tracker items and GitHub/GitLab items edit the same way." With [#6570](https://github.com/openchamber/openchamber/pull/6570) closed, the proposal is:

- **Create:** board header `+ New issue` → modal with project (containerId), issue type, summary, description, priority, labels, assignee (if cap). Same modal shape as source-control create would have had; no new UI paradigm.
- **Update:** issue detail header pencil → inline `onSaveText` for summary/description (reuse `TrackerPreview` `onSaveText` path that source-control already uses), plus assignee/priority/label chips editing inline. If upstream later revives the shared editor, this routes to it with zero migration — the contract shapes are identical.
- **Triage chips:** assignee picker, watcher avatars, link list, attachment dropzone, worklog line — each gated by capability, each calling its method above.

Read-only trackers keep today's rendering: no pencil, no `+ New`, no triage controls.

---

## 5. Backwards compatibility and migration

- Wire `1` unchanged; new methods are additive, so older hosts ignore unknown caps (they never call the method). Older extensions that do not declare new caps are unaffected.
- `identifier: "key-number"` and `urls.item: ["/browse/{id}"]` unchanged — new items use same key format and URL.
- No `engines.openchamber` bump required for the contract itself; `>= 2.10.0` floor stays. Desktop session comments (2.12.0+ fix for [openchamber#8947](https://github.com/openchamber/openchamber/issues/8947)) remain a docs-only note.
- Manifest validation: SDK `parse.ts` accepts unknown caps as `false` (forward-compat); `check-guest` warns if manifest declares a cap without a handler, not the reverse.

---

## 6. Error handling and validation

- All writes validate `containerId` / `issuetype` / `priority` against `createmeta` / `fields.list` before calling Jira, so 400s carry field names, not generic "invalid".
- Writes are never retried on 429 (same as existing `comments.create` / `updateState` policy) so duplicates are impossible. Host `Retry-After` surfaces to the user as "Jira rate-limited, retry in Xs".
- `assignee` resolution: `GET /rest/api/3/user/search?query={assignee}&maxResults=1` → `accountId`; unknown → `validation` with "Assignee not found on this site". Providers MUST NOT accept display names alone (ambiguous).
- Labels normalized: trimmed, lowercased, `[^a-z0-9-]` → `-`, deduped, 255-char total — same as existing label filter normalization.

---

## 7. Decisions carried from panel review (Task 3)

These were **D1/D2** findings from the NL→JQL preview review and are parked here instead of in panel code, because the panel's preview is read-only until the host gains JQL entry.

### D1 — Apply JQL-as-query vs clipboard

**Context:** Panel `previewJql("my open bugs in ENG this sprint")` produces `assignee = currentUser() AND issuetype = Bug AND project = ENG AND sprint in openSprints()` and `Apply` sets `query = jql` + `peopleFilter='me'` / `stateFilter='open'`. But `service/jira.ts:353` treats `query` as `summary ~ "…"` literal, so JQL-as-query yields ~0 hits; only side-effect filters actually filter.

**Decision for proposal:** Keep preview read-only; do not introduce a `query`→JQL bridge in the extension. The upstream create/update PR is the right place to decide whether `items.list` should accept a `jql?: string` passthrough when the host itself offers a JQL input (planned for board filter bar). Until then, preview's `Apply` is documented as "copy JQL to search box for reference" and clipboard copy is the user action. This doc does NOT add a `jql` param to `items.list`; it notes it as a future A-read extension, orthogonal to A-write.

**Action:** Document limitation in panel help text (D1 comment in `panel/jql-assist.ts`); no contract change.

### D2 — Project token AND/OR leak

**Context:** Project regex `/\b[A-Z][A-Z0-9]{1,9}\b/g` matches bare uppercase JQL keywords (`AND`, `OR`, `NOT`) if NL contains them, yielding `project = AND`. Lowercased NL rarely hits this, but review flagged it.

**Decision for proposal:** Filter JQL keywords from project tokens in the heuristic:

```ts
const JQL_KEYWORDS = new Set(["AND","OR","NOT","IN","IS","EMPTY","ORDER","BY","ASC","DESC"]);
if (JQL_KEYWORDS.has(token)) continue;
```

No contract change; pure client heuristic. Included here for completeness and to close the review finding without a separate panel PR.

---

## 8. Security and permissions

- Jira permissions unchanged: `Browse projects` for list/read, `Create issues` for `items.create`, `Edit issues` for `items.update`, `Assignable user` for `assignee`, `Manage watchers` / `Link issues` / `Add attachments` / `Work on issues` for triage — each checked by Jira, not the extension; 403 surfaces with Jira's message.
- Token never reaches panel page (`host.tracker` proxy only); writes go through `POST /trackers/:id/method` with host bearer, same as `updateState`/`comments.create`.
- No new scopes beyond existing `read:jira-work` + `write:jira-work` (classic token) / `read:jira-user`.

---

## 9. Testing plan (for upstream PR + this extension follow-up)

- **Upstream SDK:** `TrackerProviderMethod` union tests, manifest `parse`/`check-guest` for new caps, server `tracker-contract` validation (unknown method → 400, undeclared cap → 400).
- **Extension `test/service.test.ts`:** Add contract tests via `fake-jira.ts`:
  - `items.create` with all fields → `201` + key echo; missing summary → `400` with field id.
  - `items.update` patch → `200`; blank summary → `400`; assignee → `accountId` resolution.
  - Capability not declared → `400 capability_not_declared`.
  - Permission 403 → `forbidden` with Jira body.
- **Live verification:** Extend `docs/live-verification.md` checklist with create/update/triage rows; run against disposable Jira Cloud site (same harness as 0.3.0–0.6.1 runs).
- **Panel (separate, after contract lands):** `+ New issue` modal + `onSaveText` wiring; `npm run verify` (typecheck + `bun test` 249+ + `check-guest`) must pass.

---

## 10. Open questions (for maintainer)

1. Should `items.create` accept `dueDate?: string` (ISO date) as a first-class field, or treat it as generic `fields` passthrough? Jira's due date is a system field; this doc leaves it out to keep batch minimal — add via `fields` map if needed.
2. Should `worklog` include `visibility` (group/role) or keep to `timeSpent + comment + started` only?
3. Confirm `links` should be a boolean cap (any link type) or per-direction (`inward`/`outward`). This doc proposes boolean; splitting is trivial later.

---

## 11. References

- Upstream tracker create/update: [openchamber/openchamber#7647](https://github.com/openchamber/openchamber/issues/7647) — opened 2026-11-26, maintainer note "comes after #6570, same editor", pgquiles ack [7221400650](https://github.com/openchamber/openchamber/issues/7647#issuecomment-7221400650), follow-ups [#7647#issuecomment-7835087779](https://github.com/openchamber/openchamber/issues/7647#issuecomment-7835087779) (2026-12-18) and [#7647#issuecomment-8201040001](https://github.com/openchamber/openchamber/issues/7647#issuecomment-8201040001) (2026-12-29).
- This repo tracker for same: [#2](https://github.com/pgquiles/openchamber-jira/issues/2) — Problem/Proposal/Acceptance (createmeta/editmeta, validation errors shown, no write without user action).
- Panel host detail API: [openchamber#8966](https://github.com/openchamber/openchamber/issues/8966) — tracks "Open the host's issue detail from the rail panel" ([#55](https://github.com/pgquiles/openchamber-jira/issues/55)), now **Done** — panel `Open issue` opens host tab via `host.openUrl`.
- OAuth separate track: [openchamber#7646](https://github.com/openchamber/openchamber/issues/7646) / [#1](https://github.com/pgquiles/openchamber-jira/issues/1).
- SDK contract today: `packages/sdk/src/service-providers.ts:667-679` (`TRACKER_PROVIDER_WRITE_METHODS`), `packages/web/server/lib/trackers/tracker-contract.d.ts:130-165`, `packages/ui/src/lib/trackers/types.ts:170`, `caps` at `packages/sdk/src/manifest.ts:381-390` / `packages/sdk/src/parse.ts:505-514`, `TrackerPreview` at `packages/ui/src/components/references/ReferencePreview.tsx:837-847`.

---

*Next step (manual, after review/merge): post follow-up to [openchamber#7647](https://github.com/openchamber/openchamber/issues/7647) linking this proposal doc and noting the batched caps. Do not side-effect outside the worktree until merged — see report § Concerns.*
