// A site's catalogs: its priority names for the priority filter, and its field
// display names for the errors a screen-gated transition returns. Both are
// cached per site for a few minutes.

import { type Call, api } from './jira-api.ts';
import { isCustomFieldId, jiraFieldNames, jiraFieldSearchName } from './jira.ts';

const PRIORITY_TTL_MS = 5 * 60 * 1000;
const priorityCache = new Map<string, { names: string[]; expiresAt: number }>();

export const sitePriorities = async (call: Call): Promise<string[]> => {
  const cached = priorityCache.get(call.instance);
  if (cached && cached.expiresAt > Date.now()) return cached.names;
  const answer = await api<Array<{ name?: unknown }>>(call, 'GET', '/rest/api/3/priority');
  const names = Array.isArray(answer)
    ? answer.flatMap((priority) => (typeof priority?.name === 'string' ? [priority.name] : []))
    : [];
  priorityCache.set(call.instance, { names, expiresAt: Date.now() + PRIORITY_TTL_MS });
  return names;
};

const FIELD_NAME_TTL_MS = 5 * 60 * 1000;
/** A failed read, or a lookup that found nothing, is retried sooner. */
const FIELD_NAME_RETRY_MS = 60 * 1000;
const FIELD_SEARCH_MAX = 10;
const fieldNameCache = new Map<string, { names: Map<string, string> | null; expiresAt: number }>();
/** Names found only by an exact-id search, for ids the site's `/field` answer
 * did not have yet (a field newly associated with the field scheme, or a list
 * read before Jira began returning it). */
const fieldSearchCache = new Map<string, { name: string | null; expiresAt: number }>();

/**
 * A site's field display names, read once and kept for a few minutes. A failed
 * read is not fatal: the caller keeps the raw id. The read is forced through
 * the same outbound handle the failing call already holds.
 */
export const fieldNamesFor = async (call: Call): Promise<Map<string, string> | null> => {
  const cached = fieldNameCache.get(call.instance);
  if (cached && cached.expiresAt > Date.now()) return cached.names;
  let names: Map<string, string> | null = null;
  try {
    names = jiraFieldNames(await api<unknown>(call, 'GET', '/rest/api/3/field'));
  } catch {
    names = null;
  }
  fieldNameCache.set(call.instance, {
    names,
    // A site that could not be read is worth retrying sooner than one that
    // simply has no custom fields.
    expiresAt: Date.now() + (names === null ? FIELD_NAME_RETRY_MS : FIELD_NAME_TTL_MS),
  });
  return names;
};

/**
 * The names `/field` left out, one exact-id search at a time. A lookup that
 * fails is not fatal: the caller keeps the raw id, and the id is retried after
 * a minute rather than on every failure on the same screen.
 */
export const missingFieldNamesFor = async (
  call: Call,
  ids: readonly string[],
  known: ReadonlyMap<string, string>,
): Promise<Map<string, string>> => {
  const names = new Map<string, string>();
  const missing = [...new Set(ids)]
    .filter((id) => isCustomFieldId(id) && !known.has(id))
    .slice(0, FIELD_SEARCH_MAX);
  for (const id of missing) {
    const key = `${call.instance}\n${id}`;
    const cached = fieldSearchCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      if (cached.name) names.set(id, cached.name);
      continue;
    }
    let name: string | null = null;
    try {
      name = jiraFieldSearchName(
        await api<unknown>(call, 'GET', '/rest/api/3/field/search', { query: { query: id } }),
        id,
      );
    } catch {
      name = null;
    }
    fieldSearchCache.set(key, {
      name,
      expiresAt: Date.now() + (name === null ? FIELD_NAME_RETRY_MS : FIELD_NAME_TTL_MS),
    });
    if (name) names.set(id, name);
  }
  return names;
};
