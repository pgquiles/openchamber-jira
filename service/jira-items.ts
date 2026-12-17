// Jira issues mapped to the neutral tracker shape: summaries, the detail item
// with description, parent, children and comments, and the Epic Link discovery
// that finds a company-managed epic's children.

import type {
  TrackerProviderComment,
  TrackerProviderContainer,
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
import { epicChildrenJql, epicLinkFieldId, isEpicIssueType, isIssueKey, mapPriorityName, mapStatusCategory } from './jira.ts';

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

export const summaryOf = (call: Call, issue: JiraIssue): TrackerProviderItemSummary | null => {
  const key = textOf(issue.key) ?? (issue.id === undefined ? null : String(issue.id));
  if (!key) return null;
  const fields = issue.fields ?? {};
  const title = textOf(fields.summary) ?? '(no summary)';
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

export const ISSUE_FIELDS = 'summary,status,priority,labels,assignee,reporter,project,updated,description,parent,subtasks,issuetype';
export const LIST_FIELDS = 'summary,status,priority,labels,assignee,project,updated';

const EPIC_FIELD_TTL_MS = 5 * 60 * 1000;
const epicFieldCache = new Map<string, { id: string | null; expiresAt: number }>();

// The host refuses a tracker answer over 2 MB; leave room for the description
// and the item around the comments.
const COMMENTS_BYTE_BUDGET = 1_000_000;

/**
 * The Epic Link custom field id for a site, discovered once. A site without
 * the field answers null quickly instead of failing every detail read.
 */
const epicLinkField = async (call: Call): Promise<string | null> => {
  const cached = epicFieldCache.get(call.instance);
  if (cached && cached.expiresAt > Date.now()) return cached.id;
  let id: string | null = null;
  try {
    id = epicLinkFieldId(await api<unknown>(call, 'GET', '/rest/api/3/field'));
  } catch {
    id = null;
  }
  epicFieldCache.set(call.instance, {
    id,
    // A missing field is cheap to recheck; a found one is stable.
    expiresAt: Date.now() + (id === null ? 60_000 : EPIC_FIELD_TTL_MS),
  });
  return id;
};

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
  const epicFieldId = await epicLinkField(call);
  const extraFields = epicFieldId ? [epicFieldId] : [];
  const issue = await loadIssue(call, id, extraFields);
  if (!issue) return null;
  const summary = summaryOf(call, issue);
  if (!summary) return null;

  const item: TrackerProviderItem = {
    ...summary,
    description: descriptionOf(issue, call.instance),
  };

  const fields = issue.fields ?? {};
  let parent = fields.parent ? summaryOf(call, fields.parent) : null;
  if (!parent && epicFieldId) {
    const epicKey = epicLinkOf(fields[epicFieldId]);
    if (epicKey && epicKey.toUpperCase() !== summary.identifier.toUpperCase()) {
      const epic = await loadIssue(call, epicKey, extraFields);
      parent = epic ? summaryOf(call, epic) : null;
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
        jql: epicChildrenJql(summary.identifier, epicFieldId),
        maxResults: '100',
        fields: LIST_FIELDS,
      },
    });
    for (const child of answer.issues ?? []) {
      const value = summaryOf(call, child);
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
