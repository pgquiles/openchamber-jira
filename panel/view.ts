// Pure helpers for the Jira rail panel: turning tracker answers into list
// rows and labels. No DOM here, so the contract tests can exercise them.

import type {
  GuestTrackerItem,
  GuestTrackerItemSummary,
} from '@openchamber/sdk';

import { isImageMime } from '../lib/is-image-mime.ts';
export { isImageMime };

export type PanelTone = 'neutral' | 'primary' | 'info' | 'success' | 'warning' | 'error';

/** The state badge tone per category, the way the board colors them. */
export const stateTone = (category: string | null | undefined): PanelTone => {
  switch (category) {
    case 'done':
      return 'success';
    case 'in-progress':
      return 'info';
    case 'backlog':
    case 'triage':
      return 'warning';
    default:
      return 'neutral';
  }
};

/** "2 h ago" style age for `updatedAt`; empty when Jira sent none. */
export const ageOf = (updatedAt: string | null | undefined, now: number = Date.now()): string => {
  if (typeof updatedAt !== 'string' || updatedAt === '') return '';
  const at = Date.parse(updatedAt);
  if (Number.isNaN(at)) return '';
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes} m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} d ago`;
  const months = Math.floor(days / 30);
  return `${months} mo ago`;
};

export type PanelRow = {
  id: string;
  title: string;
  subtitle: string;
  leading: string;
  meta: string;
  badge: { label: string; tone: PanelTone };
};

/** A list row per issue: the key leads, the title names, the age trails. */
export const rowOf = (item: GuestTrackerItemSummary, now: number = Date.now()): PanelRow => ({
  id: item.identifier,
  title: item.title,
  subtitle: [
    item.container?.name ?? '',
    item.priority && item.priority !== 'none' ? item.priority : '',
  ].filter((part) => part !== '').join(' · '),
  leading: item.identifier,
  meta: ageOf(item.updatedAt, now),
  badge: {
    label: item.state?.name ?? '—',
    tone: stateTone(item.state?.category),
  },
});

export type AttachmentSummary = {
  id: string;
  filename: string;
  mime: string;
  size: number;
  url: string; // Jira URL for host.openUrl fallback (direct, never for <img>)
  proxyUrl: string; // service proxy URL for blob fetch (pinned, never direct Jira for <img>)
  thumbUrl: string | null; // proxyUrl if image, else null (kept for compat)
  instance: string; // origin base for x-jira-instance header
};

const instanceBaseOf = (url: string | null | undefined): string => {
  if (typeof url !== 'string' || url === '') return '';
  try {
    return new URL(url).origin.replace(/\/+$/, '');
  } catch {
    return '';
  }
};

export const attachmentSummaries = (item: GuestTrackerItem): AttachmentSummary[] => {
  const fields = item.fields ?? [];
  const out: AttachmentSummary[] = [];
  const origin = instanceBaseOf(item.url);
  for (const field of fields) {
    if (!field.id.startsWith('attachment:')) continue;
    const id = field.id.slice('attachment:'.length);
    if (!id) continue;
    const filename = field.label || 'attachment';
    const parts = field.value.trim().split(/\s+/);
    const mime = parts[0] ?? 'application/octet-stream';
    const size = Number(parts[1]) || 0;
    // Jira URL for fallback openUrl only; proxyUrl for <img> via pinned service
    const jiraUrl = origin ? `${origin}/rest/api/3/attachment/content/${encodeURIComponent(id)}` : `/rest/api/3/attachment/content/${encodeURIComponent(id)}`;
    const proxyUrl = `/rest/api/3/attachment/content/${encodeURIComponent(id)}`;
    const thumbViaProxy = isImageMime(mime) ? proxyUrl : null;
    out.push({ id, filename, mime, size, url: jiraUrl, proxyUrl, thumbUrl: thumbViaProxy, instance: origin });
  }
  return out;
};

/** Fetch an attachment via the pinned service proxy → blob URL.
 *  Auth is host-injected Bearer via the outbound proxy (service/main.ts
 *  outbound().request(handle) with call.instance pinning); the panel only
 *  sends `x-jira-instance` so the service can look up the handle from its
 *  instanceHandleCache populated on every tracker POST. If the service
 *  restarted, the cache is empty and the first thumb gets
 *  400 "unknown instance — retry after tracker call"; this function retries
 *  once after 200 ms (by then a tracker call often repopulates the cache).
 *  Uses GET /rest/api/3/attachment/content/{id} with x-jira-instance header
 *  (service looks up handle from instance->handle cache, no new cap).
 *  Returns a blob: URL that must be revoked by the caller, or null on 401/404.
 *  Never sets <img>.src to a direct Jira URL. */
export const fetchAttachmentBlobUrl = async (
  id: string,
  instance: string,
  fetcher: typeof fetch = globalThis.fetch,
): Promise<string | null> => {
  if (!id) return null;
  const proxy = `/rest/api/3/attachment/content/${encodeURIComponent(id)}`;
  const doFetch = async (): Promise<Response> =>
    fetcher(proxy, { headers: instance ? { 'x-jira-instance': instance } : {} }) as Promise<Response>;
  try {
    let res = await doFetch();
    // 400 unknown instance — retry once after 200 ms (service cache may fill
    // after a tracker call). Distinguishable from 401/404 which are final.
    if (res.status === 400) {
      await new Promise((r) => setTimeout(r, 200));
      try {
        res = await doFetch();
      } catch {
        return null;
      }
    }
    if (!res.ok) return null;
    const blob = await res.blob();
    // non-image mime still returns blob but caller should show link+mime; we still return blob for image path
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
};

/** The item detail as label/value pairs, for the panel's peek section. */
export const detailRows = (item: GuestTrackerItem): Array<{ label: string; value: string }> => {
  const rows: Array<{ label: string; value: string }> = [];
  const count = item.comments?.length ?? 0;
  rows.push({ label: 'State', value: item.state?.name ?? '—' });
  rows.push({ label: 'Priority', value: item.priority && item.priority !== 'none' ? item.priority : 'none' });
  rows.push({ label: 'Project', value: item.container?.name ?? '—' });
  rows.push({ label: 'Comments', value: count === 0 ? 'none' : String(count) });
  // Attachments count row (if any), filtered from raw fields
  const attachments = attachmentSummaries(item);
  if (attachments.length > 0) {
    rows.push({ label: 'Attachments', value: String(attachments.length) });
  }
  for (const field of item.fields ?? []) {
    if (field.id.startsWith('attachment:')) continue;
    rows.push({ label: field.label, value: field.value });
  }
  return rows;
};

/** The people filter the panel offers; the guest contract has no Watching. */
export const PEOPLE_OPTIONS = [
  { id: 'me', label: 'Assigned to me' },
  { id: 'created', label: 'Created by me' },
  { id: 'any', label: 'Anyone' },
] as const;

/** The declared state filters, with Open first and the rest in order. */
export const stateOptionsOf = (stateFilters: readonly string[]): Array<{ id: string; label: string }> => {
  const labels: Record<string, string> = {
    open: 'Open',
    all: 'All states',
    todo: 'To do',
    'in-progress': 'In progress',
    done: 'Done',
    canceled: 'Canceled',
  };
  const wanted = stateFilters.length > 0 ? [...stateFilters] : ['open', 'all'];
  return wanted
    .slice()
    .sort((left, right) => (left === 'open' ? -1 : right === 'open' ? 1 : 0))
    .map((id) => ({ id, label: labels[id] ?? id }));
};

export const PRESET_DEFS = [
  { id: 'my-open', label: 'My open', people: 'me', state: 'open', jql: null as string | null },
  { id: 'in-progress', label: 'In progress', people: 'me', state: 'in-progress', jql: null as string | null },
  { id: 'my-bugs', label: 'My bugs', people: 'me', state: 'open', query: 'bug', jql: 'assignee = currentUser() AND issuetype = Bug' as string | null },
] as const;

export type PresetId = (typeof PRESET_DEFS)[number]['id'];

export type PresetFilters = {
  people: string;
  state: string;
  query?: string | null;
  jql: string | null;
};

export const presetToFilters = (id: string): PresetFilters => {
  const found = PRESET_DEFS.find((p) => p.id === id);
  if (!found) throw new Error(`Unknown preset: ${id}`);
  return {
    people: found.people,
    state: found.state,
    query: (found as { query?: string | null }).query ?? null,
    jql: (found.jql ?? null) as string | null,
  };
};

export const PRESET_LABELS: ReadonlySet<string> = new Set(PRESET_DEFS.map((p) => p.label));

export const recentKey = (accountName: string | null): string => `jira:recent:${accountName ?? 'anon'}`;

export const shouldStoreRecent = (value: string): boolean => {
  const t = value.trim();
  return t.length > 0 && t.length <= 100 && !PRESET_LABELS.has(t);
};

export const dedupeRecent = (list: string[], value: string): string[] => {
  const filtered = list.filter((v) => v !== value);
  return [value, ...filtered].slice(0, 3);
};

/** Uppercase-only `KEY-number` match (e.g. `PROJ-123`). Global (`/g`) for `String#match` scanning; do not use with `RegExp#test` without resetting `lastIndex = 0`. For case-insensitive input, use `detectKeys` which uppercases before validating with `KEY_RE`. */
export const issueKeyRe = /\b[A-Z][A-Z0-9]+-\d+\b/g;

/** Single-key validator in uppercase form; shared by `detectKeys` and hover guards. */
export const KEY_RE = /^[A-Z][A-Z0-9]+-\d+$/;

export const detectKeys = (text: string): string[] => {
  if (typeof text !== 'string' || text === '') return [];
  const candidates = text.match(/\b[A-Z][A-Z0-9]+-\d+\b/gi) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of candidates) {
    const up = raw.toUpperCase();
    if (!KEY_RE.test(up)) continue;
    if (!seen.has(up)) {
      seen.add(up);
      out.push(up);
    }
  }
  return out;
};

export const branchSlugOf = (title: string): string => {
  const lower = title.toLowerCase();
  // Replace any run of non-alphanumeric with a single dash
  let slug = lower.replace(/[^a-z0-9]+/g, '-');
  // Trim leading/trailing dashes
  slug = slug.replace(/^-+/, '').replace(/-+$/, '');
  if (slug === '') return 'issue';
  if (slug.length > 64) {
    slug = slug.slice(0, 64);
    slug = slug.replace(/-+$/, '');
    if (slug === '') return 'issue';
  }
  return slug;
};

export const branchHintFor = (item: Pick<GuestTrackerItem, 'identifier' | 'title'>): string =>
  `feature/${item.identifier}-${branchSlugOf(item.title ?? '')}`;

export type PreviewCache = {
  fetch: (key: string) => Promise<GuestTrackerItem | null>;
  clear: () => void;
};

// host 2MB cap — keep summarizeForChat under 1M with headroom for header+comments
const DESC_PRE_CAP = 800_000;
const COMMENT_PRE_CAP = 65_536;
const TOTAL_CAP = 950_000;

export const summarizeForChat = (item: GuestTrackerItem): string => {
  const escapedTitle = (item.title ?? '').replace(/\\/g, '\\\\').replace(/[*_`~]/g, '\\$&');
  const header = `**${item.identifier} · ${escapedTitle}**`;
  const meta: string[] = [];
  if (item.state?.name) meta.push(item.state.name);
  if (item.priority && item.priority !== 'none') meta.push(item.priority);
  if (item.container?.name) meta.push(item.container.name);
  const firstLine = meta.length > 0 ? `${header} — ${meta.join(' · ')}` : header;

  const parts: string[] = [firstLine];

  const desc = typeof item.description === 'string' ? item.description.trim() : '';
  if (desc !== '') {
    // truncate description to keep headroom for header+comments within 1M
    const truncated = desc.length > DESC_PRE_CAP ? `${desc.slice(0, DESC_PRE_CAP)}\n… (truncated)` : desc;
    parts.push(truncated);
  }

  const comments = item.comments ?? [];
  if (comments.length > 0) {
    const newest = comments.slice(-3);
    if (newest.length > 0) {
      const commentBlocks = newest.map((c) => {
        const author = c.author?.name?.trim() || 'Unknown';
        const body = typeof c.body === 'string' ? c.body : '';
        const clipped = body.length > COMMENT_PRE_CAP ? `${body.slice(0, COMMENT_PRE_CAP)}\n… (truncated)` : body;
        return `**${author}**: ${clipped}`;
      });
      parts.push(commentBlocks.join('\n\n'));
    }
  }

  let out = parts.join('\n\n');
  if (out.length >= 1_000_000) {
    out = `${out.slice(0, TOTAL_CAP)}\n\n… (truncated to host cap)`;
  }
  return out;
};

/** Pure helper for Explain Q&A (#93): builds the host.compose text via summarizeForChat
 *  (desc 800k + 3 comments 65k each, 950k cap). Returns plain text (no HTML exec),
 *  capped at 2MB. No host call. */
export const formatExplainPrompt = (
  item: GuestTrackerItem | { key?: string; summary?: string; url?: string; identifier?: string; title?: string; description?: string | null; comments?: GuestTrackerItem['comments'] } | any,
  question: string,
): string => {
  const key =
    typeof item?.identifier === 'string' && item.identifier.trim() !== ''
      ? item.identifier.trim()
      : typeof item?.key === 'string' && item.key.trim() !== ''
        ? item.key.trim().toUpperCase()
        : 'UNKNOWN';
  const url =
    typeof item?.url === 'string' && item.url.trim() !== ''
      ? item.url.trim()
      : typeof item?.identifier === 'string' && item.identifier
        ? `https://unknown/browse/${item.identifier}`
        : '';
  const normalized: GuestTrackerItem = (() => {
    // If item already looks like GuestTrackerItem (has identifier), reuse
    if (item && typeof item.identifier === 'string' && typeof item.title === 'string') {
      return item as GuestTrackerItem;
    }
    // Synthesize minimal GuestTrackerItem for summarizeForChat from key/summary shape
    const title = typeof item?.title === 'string' ? item.title : typeof item?.summary === 'string' ? item.summary : '';
    const description = typeof item?.description === 'string' ? item.description : '';
    const comments = Array.isArray(item?.comments) ? item.comments : [];
    return {
      provider: (item?.provider as string) ?? 'ext-jira-tracker',
      id: (item?.id as string) ?? key,
      identifier: key,
      title,
      url,
      state: item?.state ?? null,
      priority: item?.priority ?? null,
      container: item?.container ?? null,
      description,
      comments,
      updatedAt: item?.updatedAt ?? null,
    } as unknown as GuestTrackerItem;
  })();
  let summarize = '';
  try {
    summarize = summarizeForChat(normalized);
  } catch {
    // Fallback inline truncate if summarizeForChat fails (should not happen)
    const descRaw = typeof normalized.description === 'string' ? normalized.description.trim() : '';
    const desc = descRaw.length > DESC_PRE_CAP ? `${descRaw.slice(0, DESC_PRE_CAP)}\n… (truncated)` : descRaw;
    const cmts = (normalized.comments ?? []).slice(-3).map((c: any) => {
      const author = c?.author?.name?.trim() || 'Unknown';
      const body = typeof c?.body === 'string' ? c.body : '';
      const clipped = body.length > COMMENT_PRE_CAP ? `${body.slice(0, COMMENT_PRE_CAP)}\n… (truncated)` : body;
      return `**${author}**: ${clipped}`;
    }).join('\n\n');
    const parts = [`**${key} · ${normalized.title ?? ''}**`];
    if (desc) parts.push(desc);
    if (cmts) parts.push(cmts);
    summarize = parts.join('\n\n');
    if (summarize.length >= 1_000_000) summarize = `${summarize.slice(0, TOTAL_CAP)}\n\n… (truncated to host cap)`;
  }
  const q = typeof question === 'string' ? question.trim() : '';
  const qLine = q !== '' ? q : 'Explain this issue';
  let out = `About ${key}: ${summarize}\n\nQ: ${qLine}\n\nIssue: ${key} ${url}`;
  if (out.length > 2_000_000) out = out.slice(0, 2_000_000);
  return out;
};

/** Ask about issue via host.compose with fallback chip+toast when host.compose missing.
 *  Pure wiring helper for T2 reuse; never leaks token. Returns the prompt text. */
export const askAboutIssue = async (
  item: GuestTrackerItem | { key?: string; summary?: string; url?: string; identifier?: string; title?: string } | any,
  question: string = '',
  hostLike?: { compose?: (opts: { text: string; mode?: string }) => Promise<unknown>; toast?: (opts: { message: string; kind?: string; copy?: { text: string } }) => Promise<unknown> },
): Promise<string> => {
  const text = formatExplainPrompt(item, question);
  try {
    if (hostLike && typeof (hostLike as any).compose === 'function') {
      await (hostLike as any).compose({ text, mode: 'append' });
      return text;
    }
    // compose missing -> fallback chip + toast "Copied for chat"
    if (hostLike && typeof (hostLike as any).toast === 'function') {
      try {
        await (hostLike as any).toast({ kind: 'info', message: 'Copied for chat', copy: { text } });
      } catch {}
    }
  } catch {}
  return text;
};

/** Pure helper for Commit/PR (#95): commit message from issue key+summary+url.
 *  Returns `${key}: ${summary?.trim() || '(no summary)'}\n\nIssue: ${key} ${url}`.
 *  Handles missing url gracefully (omits url, never 'undefined'), pure, no host call.
 *  Key uppercased; summary falls back to '(no summary)' when empty. */
export const formatCommitMessage = (
  item: GuestTrackerItem | { key?: string; summary?: string; url?: string; identifier?: string; title?: string; id?: string } | any,
): string => {
  if (item == null || typeof item !== 'object') {
    return `UNKNOWN: (no summary)\n\nIssue: UNKNOWN`;
  }
  const rawKey =
    typeof (item as any).identifier === 'string' && (item as any).identifier.trim() !== ''
      ? (item as any).identifier.trim()
      : typeof (item as any).key === 'string' && (item as any).key.trim() !== ''
        ? (item as any).key.trim()
        : typeof (item as any).id === 'string' && (item as any).id.trim() !== ''
          ? (item as any).id.trim()
          : 'UNKNOWN';
  const key = rawKey.toUpperCase();
  const rawSummary =
    typeof (item as any).summary === 'string'
      ? (item as any).summary
      : typeof (item as any).title === 'string'
        ? (item as any).title
        : '';
  const summary = typeof rawSummary === 'string' && rawSummary.trim() !== '' ? rawSummary.trim() : '(no summary)';
  const urlRaw = typeof (item as any).url === 'string' ? (item as any).url.trim() : '';
  const url = urlRaw;
  if (url !== '') {
    return `${key}: ${summary}\n\nIssue: ${key} ${url}`;
  }
  return `${key}: ${summary}\n\nIssue: ${key}`;
};

/** Pure helper for PR description (#95): summary + summarizeForChat with caps.
 *  Reuses summarizeForChat (desc 800k + 3×65k, 950k cap) + total 2MB slice.
 *  Handles flexible item shape (GuestTrackerItem or minimal {key,summary,url,description,comments}).
 *  XSS safe — plain text, preserves <script> as text, never executes. */
export const formatPrDescription = (
  item: GuestTrackerItem | { key?: string; summary?: string; url?: string; identifier?: string; title?: string; description?: string | null; comments?: GuestTrackerItem['comments'] } | any,
): string => {
  if (item == null || typeof item !== 'object') return '';
  const key =
    typeof (item as any).identifier === 'string' && (item as any).identifier.trim() !== ''
      ? (item as any).identifier.trim()
      : typeof (item as any).key === 'string' && (item as any).key.trim() !== ''
        ? (item as any).key.trim().toUpperCase()
        : typeof (item as any).id === 'string' && (item as any).id.trim() !== ''
          ? (item as any).id.trim().toUpperCase()
          : 'UNKNOWN';
  const url =
    typeof (item as any).url === 'string' && (item as any).url.trim() !== ''
      ? (item as any).url.trim()
      : typeof (item as any).identifier === 'string' && (item as any).identifier
        ? `https://unknown/browse/${(item as any).identifier}`
        : '';
  const summaryRaw =
    typeof (item as any).summary === 'string'
      ? (item as any).summary
      : typeof (item as any).title === 'string'
        ? (item as any).title
        : '';
  const summary = typeof summaryRaw === 'string' ? summaryRaw.trim() : '';
  const normalized: GuestTrackerItem = (() => {
    if (item && typeof (item as any).identifier === 'string' && typeof (item as any).title === 'string') {
      return item as GuestTrackerItem;
    }
    const description = typeof (item as any).description === 'string' ? (item as any).description : '';
    const comments = Array.isArray((item as any).comments) ? (item as any).comments : [];
    return {
      provider: ((item as any).provider as string) ?? 'ext-jira-tracker',
      id: ((item as any).id as string) ?? key,
      identifier: key,
      title: summary,
      url,
      state: (item as any).state ?? null,
      priority: (item as any).priority ?? null,
      container: (item as any).container ?? null,
      description,
      comments,
      updatedAt: (item as any).updatedAt ?? null,
    } as unknown as GuestTrackerItem;
  })();
  let summarize = '';
  try {
    summarize = summarizeForChat(normalized);
  } catch {
    // fallback inline truncate if summarizeForChat fails
    const descRaw = typeof normalized.description === 'string' ? normalized.description.trim() : '';
    const desc = descRaw.length > DESC_PRE_CAP ? `${descRaw.slice(0, DESC_PRE_CAP)}\n… (truncated)` : descRaw;
    const cmts = (normalized.comments ?? []).slice(-3).map((c: any) => {
      const author = c?.author?.name?.trim() || 'Unknown';
      const body = typeof c?.body === 'string' ? c.body : '';
      const clipped = body.length > COMMENT_PRE_CAP ? `${body.slice(0, COMMENT_PRE_CAP)}\n… (truncated)` : body;
      return `**${author}**: ${clipped}`;
    }).join('\n\n');
    const parts = [`**${key} · ${normalized.title ?? ''}**`];
    if (desc) parts.push(desc);
    if (cmts) parts.push(cmts);
    summarize = parts.join('\n\n');
    if (summarize.length >= 1_000_000) summarize = `${summarize.slice(0, TOTAL_CAP)}\n\n… (truncated to host cap)`;
  }
  // summary prefix + summarize; if summary empty, just summarize (still contains key via header)
  let out = summary ? `${summary}\n\n${summarize}` : summarize;
  // Cap total at 2MB for host
  if (out.length > 2_000_000) out = out.slice(0, 2_000_000);
  return out;
};

export type PaletteItem = { id: string; label: string; action: string };

/** One entry per detail action + per preset, with exact button labels. No new strings. */
export const paletteItems = (): PaletteItem[] => {
  const base: PaletteItem[] = [
    { id: 'linkToChat', label: 'Link to chat', action: 'linkToChat' },
    { id: 'openIssue', label: 'Open issue', action: 'openIssue' },
    { id: 'copyBranch', label: 'Copy', action: 'copyBranch' },
    { id: 'startWork', label: 'Start work', action: 'startWork' },
    { id: 'summarizeToChat', label: 'Summarize to chat', action: 'summarizeToChat' },
  ];
  for (const p of PRESET_DEFS) {
    base.push({ id: `preset:${p.id}`, label: p.label, action: `preset:${p.id}` });
  }
  return base;
};

/** Filter palette items by typed prefix (case-insensitive prefix of label/id). */
export const filterPaletteItems = (prefix: string, items: PaletteItem[] = paletteItems()): PaletteItem[] => {
  const q = prefix.trim().toLowerCase();
  if (q === '') return items;
  return items.filter((it) => it.label.toLowerCase().startsWith(q) || it.id.toLowerCase().startsWith(q));
};

/** Next focused index clamped to list bounds; returns -1 when list empty, else 0..length-1. */
export const nextFocusedIndex = (current: number, dir: 1 | -1, length: number): number => {
  if (length === 0) return -1;
  if (current < 0) return dir === 1 ? 0 : length - 1;
  const next = current + dir;
  if (next < 0) return 0;
  if (next >= length) return length - 1;
  return next;
};

export const createPreviewCache = (
  get: (id: string) => Promise<{ connected: false } | { connected: true; item: GuestTrackerItem | null }>,
  ttlMs = 60_000,
): PreviewCache => {
  const cache = new Map<string, { item: GuestTrackerItem | null; at: number }>();
  return {
    async fetch(key: string): Promise<GuestTrackerItem | null> {
      const now = Date.now();
      const cached = cache.get(key);
      if (cached && now - cached.at < ttlMs) return cached.item;
      try {
        const answer = await get(key);
        if (!answer.connected) {
          cache.set(key, { item: null, at: now });
          return null;
        }
        const item = (answer as { connected: true; item: GuestTrackerItem | null }).item ?? null;
        cache.set(key, { item, at: now });
        return item;
      } catch {
        return cached?.item ?? null;
      }
    },
    clear(): void {
      cache.clear();
    },
  };
};

// ---- Inbox local-first helpers (Task 2 #85) ----
export const INBOX_TABS = ['recent', 'assigned'] as const;
export type InboxTab = (typeof INBOX_TABS)[number];

export const inboxFilters = (tab: InboxTab): { state: string; people: 'me' | 'any' | 'created'; priority: 'all'; containerId: null; query?: string | null } => {
  if (tab === 'recent') {
    // Recent = assigned or reported, but local-first reuses existing buildJql
    // people=me + state:any gives "all assigned to me, sorted updated" — closest
    // without watcher/mentions JQL (needs #81). Spec: keep per-account host.storage.
    return { state: 'any', people: 'me', priority: 'all', containerId: null };
  }
  // assigned = currentUser() open
  return { state: 'open', people: 'me', priority: 'all', containerId: null };
};

export const inboxBadgeKey = (account: string | null, tab?: string): string => {
  const name = typeof account === 'string' && account.trim() !== '' ? account.trim() : 'anon';
  if (typeof tab === 'string' && tab !== '') return `jira:inbox:read:${name}:${tab}`;
  return `jira:inbox:read:${name}`;
};

export const inboxSeenKey = (account: string | null, tab?: string): string => {
  const name = typeof account === 'string' && account.trim() !== '' ? account.trim() : 'anon';
  if (typeof tab === 'string' && tab !== '') return `jira:inbox:seen:${name}:${tab}`;
  return `jira:inbox:seen:${name}`;
};

export const getUnreadCount = (allIds: string[], readIds: string[]): number => {
  if (allIds.length === 0) return 0;
  const read = new Set(readIds);
  let unread = 0;
  for (const id of allIds) if (!read.has(id)) unread += 1;
  return unread;
};

export type InboxCacheEntry = { items: GuestTrackerItemSummary[]; at: number };

export const createInboxCache = (ttlMs = 5 * 60 * 1000) => {
  const store = new Map<string, InboxCacheEntry>();
  return {
    get(key: string): InboxCacheEntry | null {
      const entry = store.get(key);
      if (!entry) return null;
      if (Date.now() - entry.at > ttlMs) {
        store.delete(key);
        return null;
      }
      return entry;
    },
    set(key: string, value: InboxCacheEntry): void {
      store.set(key, value);
    },
    clear(): void {
      store.clear();
    },
  };
};

// ---- Phone layout gate (#96) ----

/** True when the panel is on a phone-width viewport (≤720px) or when
 *  document.documentElement.dataset.phoneLayout is truthy (set from manifest flag).
 *  Pure: no host call. Default false on desktop. */
export const isPhoneLayout = (): boolean => {
  try {
    if (typeof document !== 'undefined') {
      const ds = (document.documentElement as HTMLElement | null)?.dataset as Record<string, string | undefined> | undefined;
      if (ds && ds.phoneLayout === 'true') return true;
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        if (window.matchMedia('(max-width: 720px)').matches) return true;
      }
    }
  } catch {}
  return false;
};

/** Per-account offline queue key for T2. Mirrors recentKey/inboxBadgeKey shape.
 *  50-cap, oldest evicted — storage layer in main.ts; this is just the key. */
export const offlineQueueKey = (account: string | null): string => {
  const name = typeof account === 'string' && account.trim() !== '' ? account.trim() : 'anon';
  return `jira:offline-queue:${name}`;
};

export const offlineQueueLimit = 50;

// ---- Calendar intent (#103) ----

/** All-day Google Calendar URL for a due-date string (YYYY-MM-DD).
 *  Uses YYYYMMDD/YYYYMMDD+1 (no time) to avoid off-by-one UTC midnight.
 *  Title is encoded; details link back to Jira. */
export const calendarIntentFor = (dueDate: string, title: string): string => {
  // Parse as local date: YYYY-MM-DD → Date(year, month-1, day) so no UTC shift.
  const parts = dueDate.trim().split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    // Degrade: no valid date → empty intent is never used as href
    return '';
  }
  const start = new Date(y, m - 1, d);
  if (Number.isNaN(start.getTime())) return '';
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  const fmt = (date: Date): string => {
    const yy = String(date.getFullYear()).padStart(4, '0');
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${yy}${mm}${dd}`;
  };
  const startStr = fmt(start);
  const endStr = fmt(end);
  const encodedTitle = encodeURIComponent(title);
  const encodedDetails = encodeURIComponent(`From Jira ${title}`);
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&dates=${startStr}/${endStr}&text=${encodedTitle}&details=${encodedDetails}`;
};

// ---- Offline queue helpers (pure, 50-cap evict oldest) ----

export type OfflineQueueEntry = {
  containerId: string | null;
  summary: string;
  priority: string | null;
  assignee: string | null;
  createdAt: number;
  // For 429 dedup + error display — set on enqueue, used on sync
  syncAttemptId?: string;
  lastError?: { field: string; id: string; message: string } | null;
};

export const appendOfflineQueue = (queue: OfflineQueueEntry[], entry: OfflineQueueEntry): OfflineQueueEntry[] => {
  // Assign syncAttemptId if missing (dedup on 429 retry)
  const withId: OfflineQueueEntry = entry.syncAttemptId ? entry : { ...entry, syncAttemptId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` };
  const next = [...queue, withId];
  if (next.length > offlineQueueLimit) {
    // Evict oldest (front) to keep 50-cap
    return next.slice(next.length - offlineQueueLimit);
  }
  return next;
};

export const removeOfflineQueueEntry = (queue: OfflineQueueEntry[], syncAttemptId: string): OfflineQueueEntry[] =>
  queue.filter((e) => e.syncAttemptId !== syncAttemptId);

// ---- Dashboard My Work (#92) — pure helpers for T1/T2 reuse ----

export const dashboardStorageKey = (account: string | null): string => {
  const name = typeof account === 'string' && account.trim() !== '' ? account.trim() : 'anon';
  return `jira:dashboard:collapsed:${name}`;
};

export type DashboardGroup = {
  id: 'assigned' | 'watching' | 'reported' | 'recent';
  label: string;
  jql: string;
  cacheKey: string;
  badge?: number;
};

export const dashboardGroups = (account: string | null): DashboardGroup[] => {
  const name = typeof account === 'string' && account.trim() !== '' ? account.trim() : 'anon';
  return [
    {
      id: 'assigned',
      label: 'Assigned to me',
      jql: 'assignee = currentUser()',
      cacheKey: `${name}:dashboard:assigned`,
    },
    {
      id: 'watching',
      label: 'Watching',
      jql: 'watcher = currentUser()',
      cacheKey: `${name}:dashboard:watching`,
    },
    {
      id: 'reported',
      label: 'Reported by me',
      jql: 'reporter = currentUser()',
      cacheKey: `${name}:dashboard:reported`,
    },
    {
      id: 'recent',
      label: 'Recent',
      jql: '(assignee = currentUser() OR reporter = currentUser()) AND updated > -7d ORDER BY updated DESC',
      cacheKey: `${name}:dashboard:recent`,
    },
  ];
};

// ---- Deep links (#91) — pure helpers for paste/unfurl + bulk selection ----

/** Alias for KEY_RE validator, case-insensitive. Shared with parseJiraUrl. */
export const isJiraKey = (value: string): boolean => {
  if (typeof value !== 'string') return false;
  const t = value.trim().toUpperCase();
  if (t === '') return false;
  return KEY_RE.test(t);
};

/** Extract key-number from a Jira URL, validating pinned host origin.
 *  - Valid hosts: exact `hostOrigin` when provided, else any `*.atlassian.net`.
 *  - Key extraction via /([A-Z][A-Z0-9]+-\d+)/ case-insensitive + isJiraKey guard.
 *  - Handles /browse/KEY, ?selectedIssue=KEY, ?focusedCommentId etc. by scanning full URL.
 *  - Strips extra query: returns clean `${origin}/browse/${KEY}`.
 *  - Returns null on unknown host or no key. Never throws. */
export const parseJiraUrl = (raw: string, hostOrigin?: string): { key: string; url: string } | null => {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const trimmed = raw.trim();
  let urlObj: URL;
  try {
    urlObj = new URL(trimmed);
  } catch {
    return null;
  }
  const origin = urlObj.origin;
  // Host validation: pinned origin when provided, else *.atlassian.net
  if (typeof hostOrigin === 'string' && hostOrigin.trim() !== '') {
    let pinnedOrigin: string;
    try {
      pinnedOrigin = new URL(hostOrigin.trim()).origin;
    } catch {
      pinnedOrigin = hostOrigin.trim().replace(/\/+$/, '');
    }
    if (origin !== pinnedOrigin) return null;
  } else {
    const host = urlObj.hostname.toLowerCase();
    if (!host.endsWith('.atlassian.net')) return null;
  }
  // Extract key-number via regex + isJiraKey guard (handles lower-case paste)
  const candidates = trimmed.match(/\b[A-Z][A-Z0-9]+-\d+\b/gi) ?? [];
  let found: string | null = null;
  for (const rawKey of candidates) {
    const up = rawKey.toUpperCase();
    if (!isJiraKey(up)) continue;
    found = up;
    break;
  }
  if (!found) return null;
  const cleanUrl = `${origin}/browse/${found}`;
  return { key: found, url: cleanUrl };
};

/** Build `[[KEY](url) Title]` Markdown with encoded URL, title from get cache. Pure.
 *  Empty title falls back to key (so [[KEY](url) KEY] not empty). */
export const deepLinkMarkdown = (key: string, title: string, url: string): string => {
  const safeKey = typeof key === 'string' ? key.trim().toUpperCase() : '';
  const rawTitle = typeof title === 'string' ? title.trim() : '';
  const safeTitle = rawTitle === '' ? safeKey : rawTitle;
  const safeUrl = typeof url === 'string' ? url.trim() : '';
  const encodedUrl = encodeURI(safeUrl);
  return `[[${safeKey}](${encodedUrl}) ${safeTitle}]`;
};

/** 5m link cache for deep-link paste unfurl (title via host.tracker.get). Reuses inboxCache shape. */
export type LinkCacheEntry = { title: string; url: string; item: GuestTrackerItem | null; at: number };
export const createLinkCache = (ttlMs = 5 * 60 * 1000) => {
  const store = new Map<string, LinkCacheEntry>();
  return {
    get(key: string): LinkCacheEntry | null {
      const entry = store.get(key);
      if (!entry) return null;
      if (Date.now() - entry.at > ttlMs) {
        store.delete(key);
        return null;
      }
      return entry;
    },
    set(key: string, value: LinkCacheEntry): void {
      store.set(key, value);
    },
    clear(): void {
      store.clear();
    },
  };
};

// ---- Bulk selection (#82) — pure Set helpers for checkbox triage ----

export type BulkSelection = Set<string>;
export const createBulkSelection = (): BulkSelection => new Set<string>();
export const bulkIsSelected = (sel: Set<string>, id: string): boolean => sel.has(id);
export const bulkToggle = (sel: Set<string>, id: string): Set<string> => {
  const next = new Set(sel);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
};
export const bulkAddRange = (sel: Set<string>, items: Array<{ identifier: string }>, a: number, b: number): Set<string> => {
  const next = new Set(sel);
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  for (let i = lo; i <= hi; i++) {
    const it = items[i];
    if (!it) continue;
    const id = (it as { identifier: string }).identifier;
    if (typeof id === 'string' && id !== '') next.add(id);
  }
  return next;
};
export const bulkClear = (_sel: Set<string>): Set<string> => new Set<string>();

/** Pure error classifier for dashboard fetches — reusable by T2.
 *  Watching 400 or HOST_REJECTED with watcher → chip “watching unavailable → #81” (parked #81 JQL passthrough).
 *  Other errors → generic message. Never throws. */
export const parseDashboardError = (e: unknown): string => {
  const err = e as Record<string, unknown> | null | undefined;
  const statusRaw = (err as { status?: unknown; statusCode?: unknown })?.status ?? (err as { statusCode?: unknown })?.statusCode;
  const status = typeof statusRaw === 'number' ? statusRaw : Number(statusRaw);
  const codeRaw = (err as { code?: unknown })?.code;
  const code = typeof codeRaw === 'string' ? codeRaw : '';
  const bodyRaw = (err as { body?: unknown; message?: unknown })?.body ?? (err as { message?: unknown })?.message ?? '';
  const body = typeof bodyRaw === 'string' ? bodyRaw : String(bodyRaw ?? '');
  const lowerBody = body.toLowerCase();
  const hasWatcher = lowerBody.includes('watcher') || String((err as { jql?: unknown })?.jql ?? '').toLowerCase().includes('watcher');
  if (hasWatcher && (status === 400 || code === 'HOST_REJECTED')) {
    return 'watching unavailable → #81';
  }
  if (Number.isFinite(status) && status !== 0) {
    const detail = body.trim();
    return detail ? `Jira error ${status}: ${detail}` : `Jira error ${status}`;
  }
  return body.trim() || 'Unknown error';
};
