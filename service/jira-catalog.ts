// A site's catalogs: its priority names for the priority filter, and its field
// display names for the errors a screen-gated transition returns. Both are
// cached per site.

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
/** A failed catalog read is retried sooner than a successful one. */
const FIELD_NAME_RETRY_MS = 60 * 1000;
const fieldNameCache = new Map<string, { names: Map<string, string> | null; expiresAt: number }>();

/**
 * A site's field display names from `/field`, kept for a few minutes. A failed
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

/** A searched name is kept for a minute: long enough that a screen failing
 * repeatedly does not repeat the request, short enough that a renamed field
 * loses its old name quickly (#34). */
const FIELD_SEARCH_TTL_MS = 60 * 1000;
const FIELD_SEARCH_MAX = 10;
const fieldSearchCache = new Map<string, { name: string | null; expiresAt: number }>();

/**
 * The names an exact-id `/field/search` returns for the custom fields a
 * failure named, one id at a time. The search runs for every named id, so a
 * field renamed after the catalog was cached still shows its fresh name. A
 * lookup that fails is not fatal: the caller falls back to the catalog, then
 * to the raw id.
 */
export const searchedFieldNamesFor = async (
  call: Call,
  ids: readonly string[],
): Promise<Map<string, string>> => {
  const names = new Map<string, string>();
  const wanted = [...new Set(ids)].filter((id) => isCustomFieldId(id)).slice(0, FIELD_SEARCH_MAX);
  for (const id of wanted) {
    const key = `${call.instance}\n${id}`;
    const cached = fieldSearchCache.get(key);
    let name: string | null;
    if (cached && cached.expiresAt > Date.now()) {
      name = cached.name;
    } else {
      try {
        name = jiraFieldSearchName(
          await api<unknown>(call, 'GET', '/rest/api/3/field/search', { query: { query: id } }),
          id,
        );
      } catch {
        name = null;
      }
      fieldSearchCache.set(key, { name, expiresAt: Date.now() + FIELD_SEARCH_TTL_MS });
    }
    if (name) names.set(id, name);
  }
  return names;
};
