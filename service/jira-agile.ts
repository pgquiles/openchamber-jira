// Jira's Agile API: the boards a site has, the active sprints under them, and
// the resolution of a board or sprint container to the JQL and the project it
// belongs to. The Agile API is optional: a site without Jira Software answers
// 404 to /board, and everything here fails soft to an empty answer so the
// project containers still work.

import { CallError, type Call, api, seg } from './jira-api.ts';

const AGILE_PAGE_MAX = 50;
/** The tracker contract caps a containers answer at 500 entries; this module
 * walks boards in small parallel batches to stay inside the read deadline. */
export const AGILE_FETCH_BATCH = 5;

export type AgileBoard = {
  id: string;
  name: string;
  type: string;
  projectKey: string | null;
  projectName: string | null;
};

const boardOf = (value: unknown): AgileBoard | null => {
  if (!value || typeof value !== 'object') return null;
  const board = value as {
    id?: unknown;
    name?: unknown;
    type?: unknown;
    location?: { projectKey?: unknown; projectName?: unknown } | null;
  };
  const id = board.id === undefined || board.id === null ? null : String(board.id).trim();
  const name = typeof board.name === 'string' && board.name.trim() !== '' ? board.name.trim() : null;
  if (id === null || id === '' || name === null) return null;
  const location = board.location && typeof board.location === 'object' ? board.location : null;
  return {
    id,
    name,
    type: typeof board.type === 'string' ? board.type : '',
    projectKey: typeof location?.projectKey === 'string' && location.projectKey !== '' ? location.projectKey : null,
    projectName: typeof location?.projectName === 'string' && location.projectName !== '' ? location.projectName : null,
  };
};

/**
 * The boards the account can see, one Agile page at a time. A site without
 * Jira Software answers 404 to the first page: that is the documented
 * "projects only" case, not a failure (#7).
 */
export const siteBoards = async (call: Call, budget: number): Promise<AgileBoard[]> => {
  const boards: AgileBoard[] = [];
  let startAt = 0;
  while (boards.length < budget) {
    let answer: { values?: unknown; isLast?: unknown };
    try {
      answer = await api<{ values?: unknown; isLast?: unknown }>(call, 'GET', '/rest/agile/1.0/board', {
        query: { startAt: String(startAt), maxResults: String(AGILE_PAGE_MAX) },
      });
    } catch (error) {
      // No Jira Software, or no boards this account may see: projects only.
      if (error instanceof CallError && (error.status === 401 || error.status === 403 || error.status === 404)) return boards;
      throw error;
    }
    const values = Array.isArray(answer.values) ? answer.values : [];
    for (const value of values) {
      const board = boardOf(value);
      if (board) boards.push(board);
      if (boards.length >= budget) break;
    }
    if (values.length === 0 || answer.isLast === true) break;
    startAt += values.length;
    // A short page is the last one even when the site omits `isLast`.
    if (values.length < AGILE_PAGE_MAX) break;
  }
  return boards;
};

/** A board type that never carries sprints; querying them answers 400. */
const isSprintless = (board: AgileBoard): boolean => board.type === 'simple' || board.type === 'kanban';

/**
 * A board's active sprints. Kanban boards are skipped without a request, and a
 * board whose sprints cannot be read is simply listed without them: one
 * unreadable board must not cost the whole container list.
 */
export const boardSprints = async (call: Call, board: AgileBoard): Promise<Array<{ id: string; name: string }>> => {
  if (isSprintless(board)) return [];
  let answer: { values?: unknown; isLast?: unknown };
  try {
    answer = await api<{ values?: unknown; isLast?: unknown }>(call, 'GET', `/rest/agile/1.0/board/${seg(board.id)}/sprint`, {
      query: { state: 'active', maxResults: String(AGILE_PAGE_MAX) },
    });
  } catch (error) {
    if (error instanceof CallError && (error.status === 400 || error.status === 403 || error.status === 404)) return [];
    throw error;
  }
  const sprints: Array<{ id: string; name: string }> = [];
  const values = Array.isArray(answer.values) ? answer.values : [];
  for (const value of values.slice(0, AGILE_PAGE_MAX)) {
    if (!value || typeof value !== 'object') continue;
    const sprint = value as { id?: unknown; name?: unknown };
    const id = sprint.id === undefined || sprint.id === null ? null : String(sprint.id).trim();
    const name = typeof sprint.name === 'string' && sprint.name.trim() !== '' ? sprint.name.trim() : null;
    if (id && id !== '' && name) sprints.push({ id, name });
    if (sprints.length >= AGILE_PAGE_MAX) break;
  }
  return sprints;
};

// ---- container ids ----------------------------------------------------------

export const isBoardContainer = (id: string): boolean => /^board-\d+$/.test(id);
export const isSprintContainer = (id: string): boolean => /^sprint-\d+$/.test(id);
export const boardContainerOf = (boardId: string): string => `board-${boardId}`;
export const sprintContainerOf = (sprintId: string): string => `sprint-${sprintId}`;
export const boardIdOf = (containerId: string): string => containerId.slice('board-'.length);
export const sprintIdOf = (containerId: string): string => containerId.slice('sprint-'.length);

// ---- per-site caches --------------------------------------------------------

const CACHE_TTL_MS = 5 * 60 * 1000;
const boardFilterCache = new Map<string, { id: string | null; expiresAt: number }>();
const boardProjectCache = new Map<string, { key: string | null; expiresAt: number }>();

/**
 * A board's saved-filter id, from its configuration: the board's own
 * definition, which Jira evaluates under the account's permissions. Searched
 * only when a board is picked as a scope, then cached per site.
 */
export const boardFilterId = async (call: Call, boardId: string): Promise<string | null> => {
  const key = `${call.instance}\n${boardId}`;
  const cached = boardFilterCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.id;
  let id: string | null = null;
  try {
    const config = await api<{ filter?: { id?: unknown } | null }>(call, 'GET', `/rest/agile/1.0/board/${seg(boardId)}/configuration`);
    id = config?.filter?.id === undefined || config?.filter?.id === null ? null : String(config.filter.id).trim();
    if (id === '') id = null;
  } catch {
    // An unreadable configuration surfaces when the scope is used; here the
    // caller only needs to know there is no filter to scope by.
    id = null;
  }
  boardFilterCache.set(key, { id, expiresAt: Date.now() + CACHE_TTL_MS });
  return id;
};

/** The project a board sits in, for a board or sprint scope's statuses. */
export const boardProjectKey = async (call: Call, boardId: string): Promise<string | null> => {
  const key = `${call.instance}\n${boardId}`;
  const cached = boardProjectCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.key;
  let projectKey: string | null = null;
  try {
    const answer = await api<unknown>(call, 'GET', `/rest/agile/1.0/board/${seg(boardId)}`);
    projectKey = boardOf(answer)?.projectKey ?? null;
  } catch {
    projectKey = null;
  }
  boardProjectCache.set(key, { key: projectKey, expiresAt: Date.now() + CACHE_TTL_MS });
  return projectKey;
};

/** The board a sprint belongs to, from the sprint's own record. */
export const sprintBoardId = async (call: Call, sprintId: string): Promise<string | null> => {
  try {
    const sprint = await api<{ originBoardId?: unknown }>(call, 'GET', `/rest/agile/1.0/sprint/${seg(sprintId)}`);
    return sprint?.originBoardId === undefined || sprint?.originBoardId === null
      ? null
      : String(sprint.originBoardId);
  } catch {
    return null;
  }
};
