// Jira Cloud tracker for OpenChamber. OpenChamber keeps the API token and adds
// Basic auth (account email + token) through the outbound proxy; this service
// only builds REST v3 calls and maps Jira's shapes to the neutral tracker shape.

import http from 'node:http';

import {
  TRACKER_PROVIDER_ERROR_MESSAGE_MAX,
  TRACKER_PROVIDER_HEALTH_REASON_MAX,
  TRACKER_PROVIDER_PATH,
  TrackerOutboundError,
  isTrackerProviderWriteMethod,
  readTrackerProviderRequest,
  type SourceControlJsonObject,
  type SourceControlOutboundResponse,
  type TrackerProviderContainer,
  type TrackerProviderDataByMethod,
  type TrackerProviderError,
  type TrackerProviderInputs,
  type TrackerProviderLiveSummary,
  type TrackerProviderMethod,
  type TrackerProviderResult,
  type TrackerProviderWorkflowState,
} from '@openchamber/sdk';

import { markdownToAdf } from './adf.ts';
import {
  AGILE_FETCH_BATCH,
  boardContainerOf,
  boardFilterId,
  boardIdOf,
  boardProjectKey,
  boardSprints,
  isBoardContainer,
  isSprintContainer,
  sprintBoardId,
  sprintContainerOf,
  sprintIdOf,
  siteBoards,
} from './jira-agile.ts';
import { fieldNamesFor, searchedFieldNamesFor, sitePriorities } from './jira-catalog.ts';
import { ISSUE_FIELDS, LIST_FIELDS, loadItem, rowFieldsFor, siteCustomFields, summaryOf } from './jira-items.ts';
import {
  Call,
  CallError,
  JiraComment,
  JiraIssue,
  JiraPerson,
  JiraProjectPage,
  JiraProjectStatuses,
  JiraSearch,
  JiraTransitions,
  api,
  orNull,
  outbound,
  seg,
  textOf,
  truncate,
} from './jira-api.ts';
import { buildJql, escapeJqlString, explainFieldErrors, isIssueKey, isProjectKey, mapStatusCategory, type JiraListFilters } from './jira.ts';

const port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
const serviceToken = process.env.OPENCHAMBER_SERVICE_TOKEN ?? '';
if (!port || !serviceToken) {
  console.error('OPENCHAMBER_SERVICE_PORT and OPENCHAMBER_SERVICE_TOKEN are required');
  process.exit(1);
}

/**
 * The project whose statuses a scope uses (#7): boards and sprints resolve to
 * the project they sit in; a scope with no project behind it is refused.
 */
const containerProjectKey = async (call: Call, containerId: string): Promise<string | null> => {
  if (isSprintContainer(containerId)) {
    const boardId = await sprintBoardId(call, sprintIdOf(containerId));
    return boardId === null ? null : await boardProjectKey(call, boardId);
  }
  if (isBoardContainer(containerId)) return boardProjectKey(call, boardIdOf(containerId));
  return isProjectKey(containerId) ? containerId : null;
};

type Handlers = {
  [M in TrackerProviderMethod]: (call: Call, input: TrackerProviderInputs[M]) => Promise<TrackerProviderDataByMethod[M]>;
};

/**
 * A permission, scope or policy refusal of a write, per account, waiting to be
 * reported. The tracker contract carries `health` beside an answer's `data`,
 * never beside an error, so a refused write can only mark the account and let
 * the next successful read carry the note. Jira publishes no expiry for a
 * personal API token, so this is about permission — not expiry (#3).
 */
const healthNotes = new Map<string, string>();
const healthKey = (call: Call, account: string): string => `${call.instance}\n${account}`;

const handlers: Handlers = {
  'auth.probe': async (call) => {
    let response: SourceControlOutboundResponse;
    try {
      response = await outbound().request(call.handle, {
        method: 'GET',
        path: '/rest/api/3/serverInfo',
        headers: { accept: 'application/json' },
      });
    } catch (error) {
      return {
        supported: false,
        message: `${call.instance} could not be reached: ${error instanceof Error ? error.message : 'unknown error'}`,
      };
    }

    // A private Jira Cloud site answers an anonymous REST call with a redirect
    // to its sign-in page. The host relays a redirect's status but not its
    // Location header, so the status alone is what the probe can read.
    if (response.status === 401 || response.status === 403 || (response.status >= 300 && response.status < 400)) {
      return { supported: true, message: 'Jira is reachable; sign in to connect the account.' };
    }
    if (response.status !== 200) {
      return { supported: false, message: `${call.instance} answered ${response.status} to /rest/api/3/serverInfo.` };
    }

    let info: { deploymentType?: unknown } | null;
    try {
      info = JSON.parse(response.body) as { deploymentType?: unknown };
    } catch {
      info = null;
    }
    if (!info || typeof info !== 'object') {
      return { supported: false, message: `${call.instance} is not a Jira Cloud site.` };
    }
    if (info.deploymentType === 'Cloud') return { supported: true };
    return {
      supported: false,
      message: `${call.instance} reports ${textOf(info.deploymentType) ?? 'an unknown deployment'}; only Jira Cloud is supported.`,
    };
  },

  'auth.verify': async (call) => {
    const info = await api<{ deploymentType?: unknown }>(call, 'GET', '/rest/api/3/serverInfo');
    if (info && typeof info.deploymentType === 'string' && info.deploymentType !== 'Cloud') {
      throw new CallError(`Only Jira Cloud is supported; ${call.instance} reports ${info.deploymentType}.`, 400, { code: 'UNSUPPORTED_SITE' });
    }

    const me = await api<JiraPerson>(call, 'GET', '/rest/api/3/myself');
    const id = textOf(me.accountId);
    if (!id) throw new CallError('Jira answered no account id for this credential.', 502, { code: 'JIRA_MALFORMED' });

    // A credential that can read no project cannot fill the board. Refuse it
    // here, where the message is shown, instead of leaving an empty board that
    // looks connected. Read-only access is fine: the write permissions are
    // proven by the action that needs them, not at connect.
    const projects = await api<{ values?: unknown }>(call, 'GET', '/rest/api/3/project/search', {
      query: { action: 'browse', maxResults: '1' },
    });
    if (!Array.isArray(projects.values) || projects.values.length === 0) {
      throw new CallError(
        'This Jira account cannot browse any project. Add it to a project, or check the token scopes, then connect again.',
        403,
        { code: 'NO_PROJECT_ACCESS' },
      );
    }

    const login = textOf(me.emailAddress) ?? textOf(me.displayName);
    const account: TrackerProviderDataByMethod['auth.verify']['account'] = { id, login };
    const name = textOf(me.displayName);
    if (name) account.name = name;
    const avatarUrl = textOf(me.avatarUrls?.['48x48']) ?? textOf(me.avatarUrls?.['24x24']);
    if (avatarUrl) account.avatarUrl = avatarUrl;
    return { account };
  },

  // `auth.status` is sent only to a tracker that declares `auth.login`; this
  // one does not, so there is no service-owned account to report. The server
  // answers it before a call is built, so this stub is unreachable.
  'auth.status': async (): Promise<TrackerProviderDataByMethod['auth.status']> => ({ account: null }),

  'items.list': async (call, input) => {
    const filters: JiraListFilters = {
      state: input.state,
      people: input.people,
      priority: input.priority,
      containerId: input.containerId,
      ...(input.query === undefined ? {} : { query: input.query }),
      ...(input.savedFilter === undefined || input.savedFilter === null ? {} : { savedFilter: input.savedFilter }),
    };

    // A board scope is its own saved filter, resolved through the Agile API
    // once per site; the board's JQL itself never leaves Jira (#7).
    if (input.containerId !== null && isBoardContainer(input.containerId)) {
      const filterId = await boardFilterId(call, boardIdOf(input.containerId));
      if (filterId === null) {
        throw new CallError(
          'This Jira board has no filter this account can read. Choose one of its sprints, or its project, instead.',
          400,
          { code: 'INVALID' },
        );
      }
      filters.boardFilter = filterId;
      filters.containerId = null;
    }
    const jqlFor = (names: readonly string[]) => {
      try {
        return buildJql(filters, names);
      } catch (error) {
        throw new CallError(error instanceof Error ? error.message : 'Jira filter is not valid.', 400, { code: 'INVALID' });
      }
    };

    // Validate the filters before any lookup; an invalid state or project key
    // should cost no request.
    jqlFor([]);
    // One /field read per site feeds the item rows; it is cached, so a board
    // read usually costs no extra request.
    const ids = await siteCustomFields(call);
    const needsPriorities = input.priority !== 'all' && input.priority !== 'none';
    const priorityNames = needsPriorities ? await sitePriorities(call) : [];
    const { jql, matchesNothing } = jqlFor(priorityNames);
    if (matchesNothing) return { items: [], cursor: null, hasMore: false };

    const query: Record<string, string> = {
      jql,
      maxResults: '100',
      fields: [...LIST_FIELDS.split(','), ...rowFieldsFor(ids)].join(','),
    };
    if (input.cursor) query.nextPageToken = input.cursor;
    const answer = await api<JiraSearch>(call, 'GET', '/rest/api/3/search/jql', { query });
    const items = (answer.issues ?? []).flatMap((issue) => {
      const value = summaryOf(call, issue, ids);
      return value ? [value] : [];
    });
    const next = textOf(answer.nextPageToken);
    const hasMore = next !== null && answer.isLast !== true;
    return { items, cursor: hasMore ? next : null, hasMore };
  },

  'items.get': async (call, input) => ({
    item: await loadItem(call, input.id, true),
  }),

  'items.updateState': async (call, input) => {
    // Read the issue before moving it: the board can hold a stale status, so
    // the transition is resolved against the issue Jira has. A missing issue
    // refuses the call instead of answering an empty move, and a move to the
    // status the issue already has answers the issue without a transition.
    const issue = await api<JiraIssue>(call, 'GET', `/rest/api/3/issue/${seg(input.id)}`, {
      query: { fields: ISSUE_FIELDS },
    });
    const summary = summaryOf(call, issue);
    if (!summary) throw new CallError('Jira answered with an issue this service cannot read.', 502, { code: 'JIRA_MALFORMED' });

    const currentId = summary.state ? summary.state.id : null;
    if (currentId !== null && currentId === input.stateId) {
      return { item: await loadItem(call, input.id, false) };
    }

    const answer = await api<JiraTransitions>(
      call,
      'GET',
      `/rest/api/3/issue/${seg(input.id)}/transitions`,
    );
    const transitions = Array.isArray(answer.transitions) ? answer.transitions : [];
    // `stateId` comes from `states.list`, so it is a status id: match the
    // transition that lands on it, never a transition id that happens to
    // share the number.
    const transition = transitions.find((entry) => String(entry.to?.id ?? '') === input.stateId);
    const transitionId = transition ? textOf(transition.id) : null;
    if (!transitionId) {
      const from = summary.state?.name ? ` from ${summary.state.name}` : " from this issue's current status";
      throw new CallError(`Jira has no transition${from} to status ${input.stateId}.`, 409, { code: 'NO_TRANSITION' });
    }

    await api(call, 'POST', `/rest/api/3/issue/${seg(input.id)}/transitions`, {
      body: { transition: { id: transitionId } },
    });
    return { item: await loadItem(call, input.id, false) };
  },

  'items.liveSummaries': async (call, input) => {
    const identifiers = [...new Set(input.identifiers
      .map((value) => value.trim())
      .filter((value) => isIssueKey(value))
      .map((value) => value.toUpperCase()))].slice(0, 50);
    if (identifiers.length === 0) return { items: [] };

    const jql = `key in (${identifiers.map((value) => `"${escapeJqlString(value)}"`).join(', ')})`;
    const answer = await api<JiraSearch>(call, 'GET', '/rest/api/3/search/jql', {
      query: { jql, maxResults: '50', fields: 'summary,status' },
    });
    const items = (answer.issues ?? []).flatMap((issue): TrackerProviderLiveSummary[] => {
      const key = textOf(issue.key);
      const status = issue.fields?.status;
      const name = textOf(status?.name);
      if (!key || !name) return [];
      return [{
        identifier: truncate(key.toUpperCase(), 128),
        title: truncate(textOf(issue.fields?.summary) ?? '(no summary)', 4_096),
        state: {
          name: truncate(name, 256),
          category: mapStatusCategory(status?.statusCategory) ?? 'todo',
        },
      }];
    });
    return { items };
  },

  'states.list': async (call, input) => {
    const projectKey = await containerProjectKey(call, input.containerId);
    if (projectKey === null) {
      throw new CallError(`"${input.containerId}" is not a Jira project key, sprint, or board.`, 400, { code: 'INVALID' });
    }
    const answer = await api<JiraProjectStatuses>(
      call,
      'GET',
      `/rest/api/3/project/${seg(projectKey)}/statuses`,
    );
    const seen = new Set<string>();
    const states: TrackerProviderWorkflowState[] = [];
    for (const group of Array.isArray(answer) ? answer : []) {
      for (const status of group.statuses ?? []) {
        const id = textOf(status.id);
        const name = textOf(status.name);
        if (!id || !name || seen.has(id)) continue;
        seen.add(id);
        states.push({
          id,
          name: truncate(name, 256),
          category: mapStatusCategory(status.statusCategory),
          position: states.length,
        });
        if (states.length >= 200) break;
      }
      if (states.length >= 200) break;
    }
    return { states };
  },

  'containers.list': async (call) => {
    // The tracker contract caps the answer at 500 entries. Projects keep the
    // first 400 so a site with many projects still shows its agile scopes.
    const CONTAINERS_MAX = 500;
    const PROJECTS_MAX = 400;
    const containers: TrackerProviderContainer[] = [];
    let startAt = 0;
    while (containers.length < PROJECTS_MAX) {
      const answer = await api<JiraProjectPage>(call, 'GET', '/rest/api/3/project/search', {
        query: { startAt: String(startAt), maxResults: '100' },
      });
      const values = Array.isArray(answer.values) ? answer.values : [];
      for (const project of values) {
        const key = textOf(project.key);
        const id = key ?? textOf(project.id);
        const name = textOf(project.name);
        if (!id || !name) continue;
        containers.push({ id: truncate(id, 1_024), key, name: truncate(name, 256) });
        if (containers.length >= PROJECTS_MAX) break;
      }
      if (values.length === 0) break;
      if (answer.isLast === true) break;
      startAt += values.length;
      // A short page is the last one even when the site omits `isLast`.
      if (values.length < 100) break;
    }

    // Boards and their active sprints (#7). A site without Jira Software
    // answers nothing here and the projects above still stand on their own.
    if (containers.length < CONTAINERS_MAX) {
      const boards = await siteBoards(call, CONTAINERS_MAX - containers.length);
      for (const board of boards) {
        if (containers.length >= CONTAINERS_MAX) break;
        const parent = board.projectKey !== null && board.projectName !== null
          ? { id: truncate(board.projectKey, 1_024), key: board.projectKey, name: truncate(board.projectName, 256) }
          : null;
        containers.push({
          id: boardContainerOf(board.id),
          key: null,
          name: truncate(board.name, 256),
          kind: 'board',
          ...(parent ? { parent } : {}),
        });
      }
      const withSprints = boards.filter((board) => board.type !== 'simple' && board.type !== 'kanban');
      for (let start = 0; start < withSprints.length && containers.length < CONTAINERS_MAX; start += AGILE_FETCH_BATCH) {
        const batch = withSprints.slice(start, start + AGILE_FETCH_BATCH);
        const sprintsPerBoard = await Promise.all(batch.map((board) => boardSprints(call, board)));
        for (let index = 0; index < batch.length && containers.length < CONTAINERS_MAX; index += 1) {
          const board = batch[index];
          if (!board) continue;
          for (const sprint of sprintsPerBoard[index] ?? []) {
            if (containers.length >= CONTAINERS_MAX) break;
            containers.push({
              id: sprintContainerOf(sprint.id),
              key: null,
              name: truncate(sprint.name, 256),
              kind: 'sprint',
              parent: { id: boardContainerOf(board.id), key: null, name: truncate(board.name, 256) },
            });
          }
        }
      }
    }
    return { containers };
  },

  // Called only when the manifest declares `capabilities.filters.saved`.
  // The filters belong to the account this call's handle reaches; their JQL
  // never leaves Jira, which evaluates it under that account's permissions.
  // The tracker contract caps a saved-filter answer at 100 entries.
  'filters.list': async (call): Promise<TrackerProviderDataByMethod['filters.list']> => {
    const answer = await api<Array<{ id?: unknown; name?: unknown }>>(call, 'GET', '/rest/api/3/filter/my');
    const filters = (Array.isArray(answer) ? answer : []).flatMap((filter) => {
      const id = filter === null || filter === undefined || filter.id === undefined || filter.id === null
        ? null
        : String(filter.id).trim();
      const name = textOf(filter?.name);
      return id && name ? [{ id: truncate(id, 1_024), name: truncate(name, 256) }] : [];
    }).slice(0, 100);
    return { filters };
  },

  'comments.create': async (call, input) => {
    let body: ReturnType<typeof markdownToAdf>;
    try {
      body = markdownToAdf(input.body);
    } catch {
      throw new CallError('The comment body is empty.', 400, { code: 'INVALID' });
    }

    const comment = await orNull(api<JiraComment>(
      call,
      'POST',
      `/rest/api/3/issue/${seg(input.identifier)}/comment`,
      { body: { body } },
    ));
    if (!comment) return { comment: null };
    const id = comment.id === undefined ? null : String(comment.id);
    if (!id) throw new CallError('Jira created the comment but answered no id.', 502, { code: 'JIRA_MALFORMED' });
    return { comment: { id: truncate(id, 1_024) } };
  },
};

const failureOf = (error: Error): TrackerProviderError => {
  const failure: TrackerProviderError = {
    message: truncate(error.message, TRACKER_PROVIDER_ERROR_MESSAGE_MAX) || 'Unexpected failure',
  };
  if (error instanceof TrackerOutboundError) {
    if (error.status >= 400 && error.status <= 599) failure.status = error.status;
    if (/^[A-Z_]{1,64}$/.test(error.code)) failure.code = error.code;
  } else if (error instanceof CallError) {
    if (error.status >= 400 && error.status <= 599) failure.status = error.status;
    if (error.code && /^[A-Z_]{1,64}$/.test(error.code)) failure.code = error.code;
  }
  return failure;
};

const answer = async <M extends TrackerProviderMethod>(
  method: M,
  call: Call,
  input: SourceControlJsonObject,
  account: string | null,
): Promise<TrackerProviderResult> => {
  try {
    // SAFETY: OpenChamber checked `input` for `method`; its shape is `TrackerProviderInputs[M]`.
    const data = await handlers[method](call, input as TrackerProviderInputs[M]);
    if (account === null) return { ok: true, data };
    if (method === 'auth.verify' || isTrackerProviderWriteMethod(method)) {
      // A connect or a successful write proves the earlier refusal is gone.
      healthNotes.delete(healthKey(call, account));
      return { ok: true, data, health: { state: 'ok' } };
    }
    const note = healthNotes.get(healthKey(call, account));
    if (note === undefined) return { ok: true, data };
    return { ok: true, data, health: { state: 'needs-attention', reason: note } };
  } catch (error) {
    let failure = error instanceof Error ? error : new Error(String(error));
    if (failure instanceof CallError && failure.fields.length > 0) {
      // A renamed field must not keep its old name (#34): the exact-id search
      // runs for every custom field the failure named and its answer wins
      // over the catalog; the raw id survives when neither knows the field.
      const searched = await searchedFieldNamesFor(call, failure.fields);
      const catalog = await fieldNamesFor(call);
      const names = new Map([...(catalog ?? []), ...searched]);
      if (names.size > 0) {
        failure = new CallError(explainFieldErrors(failure.message, failure.fields, names), failure.status, {
          code: failure.code,
        });
      }
    }
    if (
      account !== null && failure instanceof CallError && failure.status === 403
      && isTrackerProviderWriteMethod(method)
    ) {
      // The board keeps offering writes this account cannot make; say so on
      // the card until a connect or a write succeeds. A read refused for one
      // project does not mark the account.
      healthNotes.set(
        healthKey(call, account),
        truncate(failure.message, TRACKER_PROVIDER_HEALTH_REASON_MAX) || 'Jira refused the change.',
      );
    }
    return { ok: false, error: failureOf(failure) };
  }
};

const send = (
  res: http.ServerResponse,
  status: number,
  body: TrackerProviderResult | { ok: true } | { error: string },
): void => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

const readBody = (req: http.IncomingMessage): Promise<string> => new Promise((resolve, reject) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => resolve(body));
  req.on('error', reject);
});

// Instance -> handle cache for pinned attachment proxy.
// Tracker calls (items.list/get) populate this; the panel's fetch then needs only
// x-jira-instance, not x-jira-handle, so the 400 unreachable contract is fixed.
// No new cap — still pinned to call.instance from a prior authed call.
const instanceHandleCache = new Map<string, string>();

const server = http.createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${serviceToken}`) {
    send(res, 401, { error: 'unauthorized' });
    return;
  }
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (url.pathname === '/health' && req.method === 'GET') {
    send(res, 200, { ok: true });
    return;
  }
  // Pinned proxy for attachment content: panel's thumbs/lightbox fetch
  // through the outbound proxy, same auth pinning as other reads. No new
  // tracker capability — this is a thin read under call.instance.
  // The panel never sets <img src> directly to Jira; it fetches via this
  // route and uses a blob URL, so CSP/auth stays pinned.
  if (req.method === 'GET' && url.pathname.startsWith('/rest/api/3/attachment/content/')) {
    const id = url.pathname.slice('/rest/api/3/attachment/content/'.length);
    if (!id || /[?#]/.test(id)) {
      send(res, 400, { error: 'bad attachment id' });
      return;
    }
    const instanceHeader = req.headers['x-jira-instance'] as string | undefined;
    const handleHeader = req.headers['x-jira-handle'] as string | undefined;
    const instance = instanceHeader?.trim() || null;
    // Prefer explicit handle header, else lookup cached handle for instance.
    // Auth is still host-injected Bearer via the outbound proxy (no explicit
    // token here); the service resolves the handle from prior tracker calls
    // (instanceHandleCache) so the panel only needs x-jira-instance.
    const handle = handleHeader?.trim() || (instance ? instanceHandleCache.get(instance) ?? null : null);
    if (!instance) {
      send(res, 400, { error: 'missing instance — set x-jira-instance' });
      return;
    }
    if (!handle) {
      // First thumb after service restart before any tracker call — cache empty.
      // Client should retry after a tracker request repopulates instanceHandleCache.
      send(res, 400, { error: 'unknown instance — retry after tracker call' });
      return;
    }
    const call: Call = { instance, handle };
    void (async () => {
      try {
        const response = await outbound().request(call.handle, {
          method: 'GET',
          path: `/rest/api/3/attachment/content/${seg(id)}`,
          headers: { accept: 'image/*, application/octet-stream' },
        });
        if (response.status >= 400) {
          send(res, response.status, { error: response.body.slice(0, 500) });
          return;
        }
        // Preserve binary: host relays body as string; treat as binary (latin1) bytes
        // to avoid utf8 corruption of image data. Content-Length must match bytes.
        const bodyBuf = Buffer.from(response.body, 'binary');
        res.writeHead(response.status, {
          'Content-Type': response.headers?.['content-type'] ?? response.headers?.['Content-Type'] ?? 'application/octet-stream',
          'Content-Length': bodyBuf.length.toString(),
        });
        res.end(bodyBuf);
      } catch (e) {
        send(res, 502, { error: e instanceof Error ? e.message.slice(0, 500) : 'proxy error' });
      }
    })();
    return;
  }

  if (url.pathname !== TRACKER_PROVIDER_PATH || req.method !== 'POST') {
    send(res, 404, { error: 'not-found' });
    return;
  }
  readBody(req).then(async (body) => {
    const request = readTrackerProviderRequest(body);
    if (!request) {
      send(res, 400, { error: 'not a tracker call this service understands' });
      return;
    }
    if (request.session.instance === null) {
      // `auth.status` is sent only to a tracker that declares `auth.login`;
      // this one does not, so there is no service-owned account to report.
      send(res, 200, { ok: true, data: { account: null } });
      return;
    }
    // Cache instance->handle for subsequent attachment proxy fetches (panel only sends instance)
    instanceHandleCache.set(request.session.instance, request.session.handle);
    send(res, 200, await answer(
      request.method,
      { instance: request.session.instance, handle: request.session.handle },
      request.input,
      request.session.account?.id ?? null,
    ));
  }).catch(() => send(res, 500, { error: 'could not read the request' }));
});

server.listen(port, '127.0.0.1');
