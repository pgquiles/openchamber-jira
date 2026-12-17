// The Jira HTTP layer: the wire types Jira answers with, the call context, and
// the one `api` helper every Jira read and write goes through. OpenChamber's
// outbound proxy holds the credential; this module never sees a token.

import {
  createTrackerOutbound,
  type SourceControlOutboundResponse,
} from '@openchamber/sdk';

import { failureCode, isCustomFieldId, refusalMessage } from './jira.ts';

/**
 * OpenChamber's outbound proxy client, created on first use so importing this
 * module costs nothing: tests exercise its pure helpers directly.
 */
let outboundClient: ReturnType<typeof createTrackerOutbound> | null = null;
export const outbound = (): ReturnType<typeof createTrackerOutbound> => {
  if (outboundClient === null) outboundClient = createTrackerOutbound({ env: process.env });
  return outboundClient;
};

export type JiraPerson = {
  accountId?: unknown;
  displayName?: unknown;
  emailAddress?: unknown;
  avatarUrls?: Record<string, unknown>;
};

export type JiraStatus = {
  id?: unknown;
  name?: unknown;
  statusCategory?: { key?: unknown; name?: unknown };
};

export type JiraProject = { id?: unknown; key?: unknown; name?: unknown };

export type JiraIssue = {
  id?: unknown;
  key?: unknown;
  fields?: {
    summary?: unknown;
    status?: JiraStatus;
    priority?: { name?: unknown } | null;
    labels?: unknown;
    assignee?: JiraPerson | null;
    reporter?: JiraPerson | null;
    project?: JiraProject | null;
    updated?: unknown;
    description?: unknown;
    parent?: JiraIssue;
    subtasks?: JiraIssue[];
    issuetype?: { name?: unknown; subtask?: unknown; hierarchyLevel?: unknown };
    /** Custom fields, including a company-managed Epic Link, arrive by id. */
    [field: string]: unknown;
  };
};

export type JiraSearch = {
  issues?: JiraIssue[];
  nextPageToken?: unknown;
  isLast?: unknown;
};

export type JiraComment = {
  id?: unknown;
  body?: unknown;
  author?: JiraPerson | null;
  created?: unknown;
};

export type JiraTransitions = {
  transitions?: Array<{ id?: unknown; name?: unknown; to?: JiraStatus }>;
};

export type JiraProjectStatuses = Array<{ id?: unknown; name?: unknown; statuses?: JiraStatus[] }>;

export type JiraProjectPage = {
  values?: Array<{ id?: unknown; key?: unknown; name?: unknown }>;
  isLast?: unknown;
};

/** The per-call context: which site this call reaches, and its proxy handle. */
export type Call = { instance: string; handle: string };

export class CallError extends Error {
  readonly status: number;
  /** OpenChamber keeps a non-2xx status only when the extension also sends a
   * machine code, so every failure that should keep Jira's status carries one. */
  readonly code: string | undefined;
  /** The custom-field ids a Jira `errors` object named, for the display name. */
  readonly fields: readonly string[];
  constructor(message: string, status: number, details: { code?: string; fields?: readonly string[] } = {}) {
    super(message);
    this.status = status;
    this.code = details.code;
    this.fields = details.fields ?? [];
  }
}

export const truncate = (value: string, max: number): string => (value.length <= max ? value : value.slice(0, max));

type JiraFailure = { detail: string; fields: string[] };

const jiraFailure = (response: SourceControlOutboundResponse): JiraFailure => {
  const fields: string[] = [];
  try {
    const parsed = JSON.parse(response.body) as { errorMessages?: unknown; errors?: unknown };
    const messages: string[] = [];
    if (Array.isArray(parsed.errorMessages)) {
      messages.push(...parsed.errorMessages.filter((value): value is string => typeof value === 'string'));
    }
    if (parsed.errors && typeof parsed.errors === 'object' && !Array.isArray(parsed.errors)) {
      for (const [field, value] of Object.entries(parsed.errors)) {
        if (typeof value !== 'string') continue;
        messages.push(`${field}: ${value}`);
        if (isCustomFieldId(field)) fields.push(field);
      }
    }
    if (messages.length > 0) return { detail: messages.join(' '), fields };
  } catch {
    // The status and the raw body say what they can.
  }
  return { detail: response.body.trim().slice(0, 300), fields };
};

const serverFailure = (response: SourceControlOutboundResponse): CallError => {
  const { detail, fields } = jiraFailure(response);
  const message = refusalMessage(response.status, detail, retryAfterMs(response.headers));
  return new CallError(message, response.status, { code: failureCode(response.status), fields });
};

/** A header by name, whatever its case; the host relays lower-case names. */
const headerValue = (headers: Record<string, string> | undefined, name: string): string | null => {
  if (!headers) return null;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name) continue;
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  return null;
};

/**
 * `Retry-After` in milliseconds: delta-seconds, or the HTTP-date form some
 * proxies send instead. Null when Jira asked for no particular wait.
 */
const retryAfterMs = (headers: Record<string, string> | undefined): number | null => {
  const value = headerValue(headers, 'retry-after');
  if (value === null) return null;
  if (/^\d+$/.test(value)) return Number(value) * 1_000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

const RETRY_MAX_ATTEMPTS = 3;
const RETRY_BUDGET_MS = 10_000;

/**
 * Reads Jira's reset time and retries a read while the wait fits the budget.
 * Writes are never retried: a 429 means the request was refused, but a 503 or
 * a timeout can arrive after Jira acted, and repeating a comment or a
 * transition would duplicate it.
 */
const retryableRead = (method: 'GET' | 'POST', status: number, attempt: number): boolean => (
  method === 'GET' && (status === 429 || status === 503) && attempt < RETRY_MAX_ATTEMPTS
);

export const api = async <T,>(
  call: Call,
  method: 'GET' | 'POST',
  path: string,
  options: { query?: Record<string, string>; body?: unknown } = {},
): Promise<T> => {
  const deadline = Date.now() + RETRY_BUDGET_MS;
  for (let attempt = 1; ; attempt += 1) {
    const response = await outbound().request(call.handle, {
      method,
      path,
      ...(options.query ? { query: options.query } : {}),
      headers: options.body
        ? { accept: 'application/json', 'content-type': 'application/json' }
        : { accept: 'application/json' },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    });
    if (response.status >= 400) {
      const failure = serverFailure(response);
      if (!retryableRead(method, response.status, attempt)) throw failure;
      // Nothing to wait on, or a wait past the budget: report it now rather
      // than holding the host's read open.
      const wait = retryAfterMs(response.headers);
      if (wait === null || Date.now() + wait > deadline) throw failure;
      await sleep(wait);
      continue;
    }
    if (response.status === 204 || response.body.trim() === '') return undefined as T;
    try {
      return JSON.parse(response.body) as T;
    } catch {
      throw new CallError('Jira answered with something other than JSON.', 502, { code: 'JIRA_MALFORMED' });
    }
  }
};

/** A 404 becomes null: the issue, project or filter is gone or not visible. */
export const orNull = async <T,>(request: Promise<T>): Promise<T | null> => {
  try {
    return await request;
  } catch (error) {
    if (error instanceof CallError && error.status === 404) return null;
    throw error;
  }
};

export const seg = encodeURIComponent;

export const textOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
