// Jira issues mapped to the neutral tracker shape: summaries, the detail item
// with description, parent, children and comments, and the Epic Link discovery
// that finds a company-managed epic's children.

import type {
  TrackerProviderComment,
  TrackerProviderContainer,
  TrackerProviderField,
  TrackerProviderItem,
  TrackerProviderItemSummary,
  TrackerProviderPerson,
} from '@openchamber/sdk';

import { adfToMarkdown } from './adf.ts';
import {
  type Call,
  type JiraComment,
  type JiraIssue,
  type JiraPerson,
  type JiraProject,
  type JiraSearch,
  type JiraStatus,
  api,
  orNull,
  seg,
  textOf,
  truncate,
} from './jira-api.ts';
import { epicChildrenJql, epicLinkFieldId, isEpicIssueType, isIssueKey, mapPriorityName, mapStatusCategory, schemaCustomFieldId } from './jira.ts';

const itemUrl = (instance: string, key: string): string => `${instance.replace(/\/+$/, '')}/browse/${seg(key)}`;

const personOf = (person: JiraPerson | null | undefined): TrackerProviderPerson | null => {
  if (!person || typeof person !== 'object') return null;
  const name = textOf(person.displayName) ?? textOf(person.emailAddress);
  const avatar = textOf(person.avatarUrls?.['48x48']) ?? textOf(person.avatarUrls?.['24x24']);
  return {
    name: name === null ? null : truncate(name, 256),
    avatarUrl: avatar === null ? null : truncate(avatar, 2_048),
  };
};

const stateOf = (status: JiraStatus | undefined): TrackerProviderItemSummary['state'] => {
  if (!status || typeof status !== 'object') return null;
  const id = textOf(status.id);
  const name = textOf(status.name);
  if (!name) return null;
  return {
    id,
    name: truncate(name, 256),
    category: mapStatusCategory(status.statusCategory),
  };
};

const containerOf = (project: JiraProject | null | undefined): TrackerProviderContainer | null => {
  if (!project || typeof project !== 'object') return null;
  const key = textOf(project.key);
  const id = key ?? textOf(project.id);
  const name = textOf(project.name);
  if (!id || !name) return null;
  return { id, key, name: truncate(name, 256) };
};

const labelsOf = (labels: unknown): TrackerProviderItemSummary['labels'] => {
  if (!Array.isArray(labels)) return [];
  return labels.flatMap((value) => {
    if (typeof value !== 'string' || value.trim() === '') return [];
    const name = truncate(value, 256);
    return [{ id: truncate(value, 1_024), name, color: null }];
  }).slice(0, 100);
};

export const summaryOf = (
  call: Call,
  issue: JiraIssue,
  ids: SiteCustomFields = { epicLink: null, sprint: null, estimate: null },
): TrackerProviderItemSummary | null => {
  const key = textOf(issue.key) ?? (issue.id === undefined ? null : String(issue.id));
  if (!key) return null;
  const fields = issue.fields ?? {};
  const title = textOf(fields.summary) ?? '(no summary)';
  const rows = itemRowsOf(issue, ids);
  return {
    id: truncate(key, 1_024),
    identifier: truncate(key, 128),
    title: truncate(title, 4_096),
    url: itemUrl(call.instance, key),
    state: stateOf(fields.status),
    priority: fields.priority ? mapPriorityName(fields.priority.name) : 'none',
    labels: labelsOf(fields.labels),
    assignee: personOf(fields.assignee),
    container: containerOf(fields.project),
    updatedAt: textOf(fields.updated),
    ...(rows.length > 0 ? { fields: rows } : {}),
  };
};

const progressOf = (children: TrackerProviderItemSummary[], more: boolean): TrackerProviderItem['progress'] => {
  if (children.length === 0) return null;
  const done = children.filter((child) => child.state?.category === 'done').length;
  return { total: children.length, done, more };
};

const descriptionOf = (issue: JiraIssue, instance: string): string | null => {
  const markdown = adfToMarkdown(issue.fields?.description, { baseUrl: instance });
  return markdown === '' ? null : truncate(markdown, 262_144);
};

const commentOf = (comment: JiraComment, instance: string): TrackerProviderComment | null => {
  const id = comment.id === undefined ? null : String(comment.id);
  if (!id) return null;
  return {
    id: truncate(id, 1_024),
    body: truncate(adfToMarkdown(comment.body, { baseUrl: instance }), 65_536),
    createdAt: textOf(comment.created),
    author: personOf(comment.author),
  };
};

export const ISSUE_FIELDS = 'summary,status,priority,labels,assignee,reporter,project,updated,description,parent,subtasks,issuetype,attachment';
export const LIST_FIELDS = 'summary,status,priority,labels,assignee,project,updated';

export type JiraAttachment = {
  id?: unknown;
  filename?: unknown;
  mimeType?: unknown;
  size?: unknown;
  content?: unknown;
  thumbnail?: unknown;
};

export const isImageMime = (mime: string): boolean => mime.toLowerCase().startsWith('image/');

export const attachmentOf = (
  issue: JiraIssue,
  instance: string,
): Array<{ id: string; filename: string; mime: string; size: number; url: string; thumbUrl: string | null }> => {
  const raw = (issue.fields as Record<string, unknown> | undefined)?.attachment;
  if (!Array.isArray(raw)) return [];
  const base = instance.replace(/\/+$/, '');
  return raw.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const rec = entry as Record<string, unknown>;
    const id = textOf(rec.id);
    if (!id) return [];
    const filename = textOf(rec.filename) ?? 'attachment';
    const mime = textOf(rec.mimeType) ?? 'application/octet-stream';
    const sizeRaw = rec.size;
    const size = typeof sizeRaw === 'number' ? sizeRaw : Number(sizeRaw) || 0;
    const content = textOf(rec.content);
    const thumb = textOf(rec.thumbnail);
    const url = content ?? `${base}/rest/api/3/attachment/content/${seg(id)}`;
    const thumbUrl = thumb ?? null;
    return [{ id: truncate(id, 1_024), filename: truncate(filename, 256), mime: truncate(mime, 256), size, url: truncate(url, 2_048), thumbUrl: thumbUrl ? truncate(thumbUrl, 2_048) : null }];
  });
};

/** The custom fields the tracker reads by schema id, discovered once per
 * site. Schema ids are stable where display names are localized. */
export type SiteCustomFields = { epicLink: string | null; sprint: string | null; estimate: string | null };

const CUSTOM_FIELD_TTL_MS = 5 * 60 * 1000;
const customFieldsCache = new Map<string, { ids: SiteCustomFields; expiresAt: number }>();

/**
 * The Epic Link, Sprint and Story point estimate field ids for a site,
 * discovered once. The catalog (`/field`) answers most fields; the Story
 * point estimate is catalog-absent on real sites, so a `/field/search` fallback
 * looks for it — the search text is only a hint, the schema prefix decides,
 * so a same-named field of another type (a plain float "Story Points") never
 * matches. A site without a field answers null quickly instead of failing
 * every read that wants its rows (#6).
 */
export const siteCustomFields = async (call: Call): Promise<SiteCustomFields> => {
  const cached = customFieldsCache.get(call.instance);
  if (cached && cached.expiresAt > Date.now()) return cached.ids;
  let ids: SiteCustomFields = { epicLink: null, sprint: null, estimate: null };
  try {
    const fields = await api<unknown>(call, 'GET', '/rest/api/3/field');
    ids = {
      epicLink: epicLinkFieldId(fields),
      sprint: schemaCustomFieldId(fields, 'com.pyxis.greenhopper.jira:gh-sprint'),
      estimate: schemaCustomFieldId(fields, 'com.pyxis.greenhopper.jira:jsw-story-points')
        ?? schemaCustomFieldId(fields, 'com.pyxis.greenhopper.jira:gh-estimate'),
    };
  } catch {
    ids = { epicLink: null, sprint: null, estimate: null };
  }
  if (ids.sprint === null || ids.estimate === null) {
    // The catalog omits some Jira Software fields; search for what is missing,
    // one hint per field, and let the schema prefix filter the answer.
    const searchFor = async (hint: string): Promise<unknown> => {
      try {
        const answer = await api<{ values?: unknown } | unknown[]>(call, 'GET', '/rest/api/3/field/search', { query: { query: hint } });
        // /field answers a bare array; /field/search answers a page.
        if (Array.isArray(answer)) return answer;
        if (answer && typeof answer === 'object' && Array.isArray((answer as { values?: unknown }).values)) {
          return (answer as { values: unknown[] }).values;
        }
        return null;
      } catch {
        return null;
      }
    };
    if (ids.sprint === null) {
      ids.sprint = schemaCustomFieldId(await searchFor('Sprint'), 'com.pyxis.greenhopper.jira:gh-sprint');
    }
    if (ids.estimate === null) {
      const searched = await searchFor('Story point');
      ids.estimate = schemaCustomFieldId(searched, 'com.pyxis.greenhopper.jira:jsw-story-points')
        ?? schemaCustomFieldId(searched, 'com.pyxis.greenhopper.jira:gh-estimate');
    }
  }
  const found = ids.epicLink !== null || ids.sprint !== null || ids.estimate !== null;
  customFieldsCache.set(call.instance, {
    ids,
    // A missing field is cheap to recheck; a found one is stable.
    expiresAt: Date.now() + (found ? CUSTOM_FIELD_TTL_MS : 60_000),
  });
  return ids;
};

/** The issue fields a read must request for the item rows to be there. */
export const rowFieldsFor = (ids: SiteCustomFields): readonly string[] => [
  'duedate',
  'components',
  'fixVersions',
  ...(ids.sprint ? [ids.sprint] : []),
  ...(ids.estimate ? [ids.estimate] : []),
];

const namesOf = (values: unknown): string | null => {
  if (!Array.isArray(values)) return null;
  const names = values.flatMap((value) => {
    if (typeof value === 'object' && value !== null) return [textOf((value as { name?: unknown }).name)];
    if (typeof value === 'string') return [textOf(value)];
    return [null];
  }).filter((name): name is string => name !== null);
  return names.length > 0 ? names.join(', ') : null;
};

/**
 * The rows the neutral shape has no slot for (#6): sprint, story points, due
 * date, components, fix version. A field the issue does not have is left out,
 * never sent empty, and ids stay stable so `items.list` and `items.get` show
 * the same rows for one revision.
 */
export const itemRowsOf = (issue: JiraIssue, ids: SiteCustomFields): TrackerProviderField[] => {
  const fields = issue.fields ?? {};
  const rows: TrackerProviderField[] = [];
  const push = (id: string, label: string, value: string | null): void => {
    const trimmed = value === null ? null : value.trim();
    if (trimmed === null || trimmed === '') return;
    rows.push({ id, label, value: truncate(trimmed, 1_024) });
  };
  if (ids.sprint) push('sprint', 'Sprint', namesOf(fields[ids.sprint]));
  if (ids.estimate) {
    const estimate = fields[ids.estimate];
    push('story-points', 'Story points', typeof estimate === 'number' ? String(estimate) : textOf(estimate));
  }
  push('due-date', 'Due date', textOf(fields.duedate));
  push('components', 'Components', namesOf(fields.components));
  push('fix-version', 'Fix version', namesOf(fields.fixVersions));
  return rows;
};

// The host refuses a tracker answer over 2 MB; leave room for the description
// and the item around the comments.
const COMMENTS_BYTE_BUDGET = 1_000_000;

export const loadIssue = async (call: Call, id: string, extraFields: readonly string[] = []): Promise<JiraIssue | null> => {
  const fields = [...new Set([...ISSUE_FIELDS.split(','), ...extraFields])].join(',');
  return orNull(api<JiraIssue>(call, 'GET', `/rest/api/3/issue/${seg(id)}`, { query: { fields } }));
};

/** The epic key a company-managed Epic Link holds, whether string or object. */
const epicLinkOf = (value: unknown): string | null => {
  const direct = textOf(value);
  if (direct) return isIssueKey(direct) ? direct : null;
  if (typeof value !== 'object' || value === null) return null;
  const key = textOf((value as { key?: unknown }).key);
  return key && isIssueKey(key) ? key : null;
};

export const loadItem = async (call: Call, id: string, withComments: boolean): Promise<TrackerProviderItem | null> => {
  const ids = await siteCustomFields(call);
  const extraFields = [...rowFieldsFor(ids), ...(ids.epicLink ? [ids.epicLink] : [])];
  const issue = await loadIssue(call, id, extraFields);
  if (!issue) return null;
  const summary = summaryOf(call, issue, ids);
  if (!summary) return null;

  const item: TrackerProviderItem = {
    ...summary,
    description: descriptionOf(issue, call.instance),
  };

  const fields = issue.fields ?? {};
  let parent = fields.parent ? summaryOf(call, fields.parent) : null;
  if (!parent && ids.epicLink) {
    const epicKey = epicLinkOf(fields[ids.epicLink]);
    if (epicKey && epicKey.toUpperCase() !== summary.identifier.toUpperCase()) {
      const epic = await loadIssue(call, epicKey, extraFields);
      parent = epic ? summaryOf(call, epic, ids) : null;
    }
  }
  if (parent) item.parent = parent;

  const children: TrackerProviderItemSummary[] = [];
  const seen = new Set<string>();
  for (const child of fields.subtasks ?? []) {
    const value = summaryOf(call, child);
    if (!value || seen.has(value.id)) continue;
    seen.add(value.id);
    children.push(value);
  }

  // Native (team-managed) epics use `parent`, company-managed ones the Epic
  // Link field; the combined query answers either.
  let moreChildren = false;
  if (isEpicIssueType(fields.issuetype)) {
    const answer = await api<JiraSearch>(call, 'GET', '/rest/api/3/search/jql', {
      query: {
        jql: epicChildrenJql(summary.identifier, ids.epicLink),
        maxResults: '100',
        fields: [...LIST_FIELDS.split(','), ...rowFieldsFor(ids)].join(','),
      },
    });
    for (const child of answer.issues ?? []) {
      const value = summaryOf(call, child, ids);
      if (!value || seen.has(value.id) || value.id === summary.id) continue;
      seen.add(value.id);
      children.push(value);
    }
    moreChildren = textOf(answer.nextPageToken) !== null || answer.isLast === false;
  }

  const shown = children.slice(0, 100);
  if (shown.length > 0) item.children = shown;
  const truncated = moreChildren || children.length > shown.length;
  if (truncated) item.childrenMore = true;
  const progress = progressOf(shown, truncated);
  if (progress) item.progress = progress;

  // Attachments: encode as synthetic fields so panel can render thumbs + lightbox via proxy.
  // The tracker schema allows arbitrary field ids; panel reconstructs URL from instance + id.
  try {
    const attachments = attachmentOf(issue, call.instance);
    if (attachments.length > 0) {
      const existing: TrackerProviderField[] = (item.fields ?? []) as TrackerProviderField[];
      const capacity = Math.max(0, 20 - existing.length);
      const attachmentFields: TrackerProviderField[] = attachments.slice(0, capacity).map((a) => ({
        id: `attachment:${a.id}`,
        label: truncate(a.filename, 128),
        value: truncate(`${a.mime} ${a.size}`, 1_024),
      }));
      if (attachmentFields.length > 0) {
        item.fields = [...existing, ...attachmentFields];
      }
    }
  } catch {}

  if (withComments) {
    const answer = await api<{ comments?: JiraComment[] }>(
      call,
      'GET',
      `/rest/api/3/issue/${seg(summary.identifier)}/comment`,
      { query: { maxResults: '100', orderBy: '-created' } },
    );
    const comments = (answer.comments ?? []).flatMap((comment) => {
      const value = commentOf(comment, call.instance);
      return value ? [value] : [];
    }).reverse(); // newest first from Jira, chronological in the preview
    // Keep the preview inside the host's response budget: drop the oldest
    // comments first, so the recent conversation survives.
    const byteLength = (comment: TrackerProviderComment): number => Buffer.byteLength(comment.body, 'utf8');
    let total = comments.reduce((sum, comment) => sum + byteLength(comment), 0);
    let first = 0;
    while (first < comments.length - 1 && total > COMMENTS_BYTE_BUDGET) {
      total -= byteLength(comments[first] as TrackerProviderComment);
      first += 1;
    }
    item.comments = comments.slice(first);
  }

  return item;
};
