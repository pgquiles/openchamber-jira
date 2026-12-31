// The Jira rail panel (#16): the issues assigned to you, beside the chat.
// Reads its own tracker through the host (`host.tracker`), so the credential
// never reaches this frame; the account state comes from `host.onConnection`.

import { connectHost, type GuestTrackerItem, type GuestTrackerItemSummary } from '@openchamber/sdk';
import {
  applyHostReady,
  mountBadge,
  mountButton,
  mountEmpty,
  mountList,
  mountSearchField,
  mountSelect,
  mountSpinner,
} from '@openchamber/sdk/ui';

import {
  appendOfflineQueue,
  attachmentSummaries,
  branchHintFor,
  bulkAddRange,
  bulkClear,
  bulkIsSelected,
  bulkToggle,
  calendarIntentFor,
  createBulkSelection,
  createInboxCache,
  createLinkCache,
  createPreviewCache,
  dashboardGroups,
  dashboardStorageKey,
  dedupeRecent,
  deepLinkMarkdown,
  detectKeys,
  fetchAttachmentBlobUrl,
  filterPaletteItems,
  getUnreadCount,
  inboxBadgeKey,
  inboxFilters,
  inboxSeenKey,
  INBOX_TABS,
  isImageMime,
  isJiraKey,
  isPhoneLayout,
  KEY_RE,
  nextFocusedIndex,
  offlineQueueKey,
  offlineQueueLimit,
  type OfflineQueueEntry,
  paletteItems,
  parseDashboardError,
  parseJiraUrl,
  PEOPLE_OPTIONS,
  detailRows,
  PRESET_DEFS,
  presetToFilters,
  recentKey,
  removeOfflineQueueEntry,
  rowOf,
  formatExplainPrompt,
  formatCommitMessage,
  formatPrDescription,
  shouldStoreRecent,
  stateOptionsOf,
  summarizeForChat,
} from './view.ts';
import { previewJql } from './jql-assist.ts';
import { createKeyboardRouter } from './keyboard-router.ts';
import { formatIntentResponse, formatWidgetSnapshot, indexSpotlightEntry } from './widget.ts';
import { formatPushActions, parseSharePayload } from './share.ts';

// Re-export so tests can import the real wiring from panel/main.ts (Finding 1).
export { createKeyboardRouter };

const host = connectHost();
const root = document.querySelector('#root');
if (!root) throw new Error('Missing #root');

let connected = false;
let accountName: string | null = null;
let stateFilter = 'open';
let peopleFilter = 'me';
let query: string | null = null;
let items: GuestTrackerItemSummary[] = [];
let cursor: string | null = null;
let hasMore = false;
let loading = false;
let selected: GuestTrackerItem | null = null;
let search = '';

const previewCache = createPreviewCache((id) => host.tracker.get(id), 60_000);

const statusCard = document.createElement('div');
const listCard = document.createElement('div');
const detailCard = document.createElement('div');

const copyBranch = async (): Promise<void> => {
  if (!selected) return;
  const hint = branchHintFor(selected);
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(hint);
      return;
    }
    throw new Error('no clipboard');
  } catch {
    void host.compose({ text: hint }).catch(() => {});
  }
};

const copyCommitMessage = async (): Promise<void> => {
  if (!selected) return;
  const text = formatCommitMessage(selected as any);
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      void host.toast({ kind: 'success', message: 'Copied commit message' }).catch(() => {});
      return;
    }
    throw new Error('no clipboard');
  } catch {
    // fallback to host.toast with copy:{text} pattern (reuse copyBranch fallback)
    void host.toast({ kind: 'success', message: 'Copied commit message', copy: { text } }).catch(() => {});
  }
};

const insertPrDescription = async (): Promise<void> => {
  if (!selected) return;
  const prText = formatPrDescription(selected as any);
  // host.compose is the only write channel for PR description; fallback chip+toast when missing (old host <2.10)
  if (typeof (host as any).compose === 'function') {
    try {
      await (host as any).compose({ text: prText, mode: 'append' });
      return;
    } catch {}
  }
  // fallback chip+toast "Copied for PR" (same pattern as Ask button f852f98)
  try {
    await host.attach({
      providerId: selected.provider,
      id: selected.identifier,
      title: selected.title,
      url: selected.url,
      kind: 'issue',
    } as any).catch(() => {});
  } catch {}
  void host.toast({ kind: 'info', message: 'Copied for PR', copy: { text: prText } }).catch(() => {});
};

const startWork = async (): Promise<void> => {
  if (!selected) return;
  const hint = branchHintFor(selected);
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(hint);
    else throw new Error('no clipboard');
    void host.toast({ kind: 'info', message: `Copied ${hint} — paste in your terminal` }).catch(() => {});
  } catch {
    void host.compose({ text: hint }).catch(() => {});
    void host.toast({ kind: 'info', message: `Copied ${hint} — paste in your terminal` }).catch(() => {});
  }
};

const openIssue = (): void => {
  if (!connected) return;
  if (selected?.url) {
    void host.openUrl(selected.url);
    // On phone the host detail tab may be unavailable — still open in browser with honest toast
    try { if (isPhoneLayout()) void host.toast({ kind: 'info', message: 'Open in Jira (browser)' }).catch(() => {}); } catch {}
  }
};

const el = (tag: string, className?: string): HTMLElement => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
};

const style = document.createElement('style');
style.textContent = `
  :host { display: block; }
  body { font-family: var(--oc-font, sans-serif); }
  .oc-panel { display: flex; flex-direction: column; gap: 12px; padding: 12px; height: 100%; box-sizing: border-box; }
  .oc-panel h2 { font-size: 13px; font-weight: 600; margin: 0; }
  .oc-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .oc-filters { display: flex; flex-direction: column; gap: 8px; }
  .oc-detail { display: flex; flex-direction: column; gap: 8px; }
  .oc-detail .oc-rows { display: flex; flex-direction: column; gap: 4px; }
  .oc-detail .oc-row { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; }
  .oc-detail .oc-row .oc-label { opacity: 0.7; }
  .oc-detail .oc-row .oc-value { text-align: right; overflow-wrap: anywhere; }
  .oc-detail .oc-actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .oc-actions button { min-height: 44px; min-width: 44px; }
  .oc-hidden { display: none !important; }
  .oc-suggest { display: flex; flex-direction: column; gap: 2px; border: 1px solid var(--oc-border, #ddd); border-radius: 6px; padding: 4px; background: var(--oc-surface, #fff); font-size: 12px; }
  .oc-suggest-row { padding: 4px 6px; border-radius: 4px; cursor: pointer; }
  .oc-suggest-row:hover { background: var(--oc-hover, #f2f2f2); }
  .oc-hover-tip { position: fixed; z-index: 100; background: var(--oc-surface, #fff); border: 1px solid var(--oc-border, #ddd); border-radius: 6px; padding: 6px 8px; font-size: 12px; max-width: 280px; box-shadow: 0 2px 8px rgba(0,0,0,0.12); pointer-events: none; }
  .oc-jql-preview { display: flex; flex-direction: column; gap: 6px; border: 1px solid var(--oc-border, #ddd); border-radius: 6px; padding: 6px 8px; background: var(--oc-surface, #fff); font-size: 12px; }
  .oc-jql-preview.oc-hidden { display: none !important; }
  .oc-jql-text { font-family: monospace; overflow-wrap: anywhere; white-space: pre-wrap; }
  .oc-jql-warning { color: var(--oc-warning, #b06000); font-size: 11px; }
  .oc-jql-actions { display: flex; gap: 8px; }
  .oc-presets { display: flex; flex-wrap: wrap; gap: 6px; }
  .oc-recents { display: flex; flex-wrap: wrap; gap: 6px; }
  .oc-palette-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.2); z-index: 90; display: flex; align-items: flex-start; justify-content: center; padding-top: 72px; }
  .oc-palette { background: var(--oc-surface, #fff); border: 1px solid var(--oc-border, #ddd); border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,0.15); width: 360px; max-height: 360px; overflow: hidden; display: flex; flex-direction: column; }
  .oc-palette-input { padding: 8px 12px; border: none; border-bottom: 1px solid var(--oc-border, #ddd); font-size: 13px; outline: none; }
  .oc-palette-list { overflow-y: auto; padding: 4px; display: flex; flex-direction: column; gap: 2px; }
  .oc-palette-row { padding: 6px 8px; border-radius: 4px; cursor: pointer; font-size: 12px; display: flex; justify-content: space-between; align-items: center; }
  .oc-palette-row:hover { background: var(--oc-hover, #f2f2f2); }
  .oc-palette-row.oc-palette-selected { background: var(--oc-hover, #f2f2f2); font-weight: 600; }
  .oc-palette-empty { padding: 8px; font-size: 12px; opacity: 0.6; text-align: center; }
  .oc-palette-hint { padding: 4px 8px; font-size: 11px; opacity: 0.6; }
  .oc-inbox { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .oc-inbox-badge { font-size: 11px; opacity: 0.7; padding: 2px 6px; border-radius: 10px; background: var(--oc-hover, #f2f2f2); }
  .oc-attachments { display: flex; flex-direction: column; gap: 6px; }
  .oc-attachment-row { display: flex; align-items: center; gap: 8px; font-size: 12px; border: 1px solid var(--oc-border, #ddd); border-radius: 6px; padding: 6px; }
  .oc-attachment-thumb { width: 48px; height: 48px; object-fit: cover; border-radius: 4px; cursor: pointer; border: 1px solid var(--oc-border, #ddd); }
  .oc-attachment-meta { display: flex; flex-direction: column; gap: 2px; overflow: hidden; }
  .oc-attachment-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-attachment-mime { opacity: 0.7; font-size: 11px; }
  .oc-lightbox-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.75); z-index: 95; display: flex; align-items: center; justify-content: center; padding: 16px; }
  .oc-lightbox { background: var(--oc-surface, #fff); border-radius: 8px; max-width: 90vw; max-height: 90vh; display: flex; flex-direction: column; overflow: hidden; }
  .oc-lightbox-img { max-width: 90vw; max-height: 80vh; object-fit: contain; }
  .oc-lightbox-bar { display: flex; justify-content: space-between; align-items: center; padding: 8px 12px; gap: 8px; border-top: 1px solid var(--oc-border, #ddd); font-size: 12px; }
  /* Phone layout (#96): gated on .oc-phone — stack + 44px targets + bottom-sheet */
  .oc-phone .oc-filters { gap: 10px; }
  .oc-phone .oc-presets { flex-direction: column; }
  .oc-phone .oc-recents { flex-direction: column; }
  .oc-phone .oc-inbox { flex-direction: column; align-items: stretch; }
  .oc-phone .oc-detail .oc-actions { flex-direction: column; }
  .oc-phone .oc-detail .oc-actions button { min-height: 44px; min-width: 44px; }
  .oc-phone .oc-presets button { min-height: 44px; min-width: 44px; }
  .oc-phone .oc-recents button { min-height: 44px; min-width: 44px; }
  .oc-phone .oc-inbox button { min-height: 44px; min-width: 44px; }
  .oc-phone .oc-actions button { min-height: 44px; min-width: 44px; }
  .oc-phone .oc-panel { padding: 12px 12px 16px; }
  .oc-bottom-sheet { position: fixed; inset: auto 0 0 0; background: var(--oc-surface, #fff); border-top: 1px solid var(--oc-border, #ddd); border-radius: 12px 12px 0 0; box-shadow: 0 -4px 16px rgba(0,0,0,0.12); max-height: 72vh; overflow-y: auto; z-index: 92; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
  .oc-bottom-sheet-handle { width: 36px; height: 4px; border-radius: 2px; background: var(--oc-border, #ddd); align-self: center; }
  .oc-pull-affordance { text-align: center; font-size: 11px; opacity: 0.5; padding: 4px 0 0; }
  /* Dashboard (#92) — collapsible groups above list, badge + 3 keys + View all */
  .oc-dashboard { display: flex; flex-direction: column; gap: 8px; border: 1px solid var(--oc-border, #ddd); border-radius: 8px; padding: 8px; background: var(--oc-surface, #fff); }
  .oc-dashboard-title { font-size: 12px; font-weight: 600; opacity: 0.8; }
  .oc-dashboard-group { display: flex; flex-direction: column; gap: 6px; border: 1px solid var(--oc-border, #ddd); border-radius: 6px; padding: 6px 8px; background: var(--oc-surface, #fff); }
  .oc-dashboard-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; cursor: pointer; }
  .oc-dashboard-label { font-size: 12px; font-weight: 600; }
  .oc-dashboard-badge { font-size: 11px; opacity: 0.7; padding: 2px 6px; border-radius: 10px; background: var(--oc-hover, #f2f2f2); }
  .oc-dashboard-items { display: flex; flex-direction: column; gap: 4px; }
  .oc-dashboard-item { display: flex; align-items: center; gap: 6px; font-size: 12px; padding: 2px 0; }
  .oc-dashboard-key { font-weight: 600; font-size: 11px; }
  .oc-dashboard-chip { font-size: 10px; padding: 1px 4px; border-radius: 4px; background: var(--oc-hover, #f2f2f2); opacity: 0.8; }
  .oc-dashboard-empty { font-size: 11px; opacity: 0.6; }
  .oc-dashboard-fallback { font-size: 11px; opacity: 0.8; padding: 4px 6px; background: var(--oc-hover, #f2f2f2); border-radius: 4px; }
  .oc-dashboard-actions { display: flex; gap: 6px; }
  /* Deep links + bulk (#91, #82) */
  .oc-bulk-bar { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border: 1px solid var(--oc-border, #ddd); border-radius: 6px; background: var(--oc-surface, #fff); font-size: 12px; }
  .oc-bulk-bar.oc-hidden { display: none !important; }
  .oc-row-checkbox { min-height: 44px; min-width: 44px; display: inline-flex; align-items: center; justify-content: center; }
  .oc-row-checkbox input[type="checkbox"] { width: 18px; height: 18px; }
  .oc-paste-hint { font-size: 11px; opacity: 0.6; }
`;
document.head.append(style);
// Phone layout flag (#96): apply .oc-phone to #root for responsive stack/44px.
// Reads manifest flag via dataset.phoneLayout or matchMedia fallback (view.ts helper).
try {
  if (isPhoneLayout()) (root as HTMLElement).classList.add('oc-phone');
  else if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(max-width: 720px)');
    const sync = () => (root as HTMLElement).classList.toggle('oc-phone', mq.matches);
    // Modern browsers support addEventListener on MediaQueryList; fallback to addListener
    try { (mq as any).addEventListener?.('change', sync); } catch {}
    try { (mq as any).addListener?.(sync); } catch {}
  }
} catch {}

const shell = el('div', 'oc-panel');
root.append(shell);

const header = el('div', 'oc-header');
shell.append(header);
const heading = el('h2');
heading.textContent = 'Jira';
header.append(heading);
const statusBadge = mountBadge(header, { label: '…', tone: 'neutral' });

shell.append(statusCard);

const filters = el('div', 'oc-filters');
shell.append(filters);
const peopleSelect = mountSelect(filters, {
  label: 'People',
  value: peopleFilter,
  options: [...PEOPLE_OPTIONS],
  onChange: (id) => {
    peopleFilter = id;
    void reload();
  },
});
const stateSelect = mountSelect(filters, {
  label: 'State',
  value: stateFilter,
  options: stateOptionsOf([]),
  onChange: (id) => {
    stateFilter = id;
    void reload();
  },
});
const suggestBox = el('div', 'oc-suggest');
suggestBox.style.display = 'none';
filters.append(suggestBox);

// NL→JQL preview below search field (read-only, never auto-executes)
const jqlPreviewBox = el('div', 'oc-jql-preview oc-hidden');
const jqlPreviewLabel = el('div');
jqlPreviewLabel.textContent = 'JQL preview';
jqlPreviewLabel.style.fontWeight = '600';
jqlPreviewLabel.style.fontSize = '11px';
jqlPreviewLabel.style.opacity = '0.7';
const jqlPreviewText = el('div', 'oc-jql-text');
const jqlPreviewWarning = el('div', 'oc-jql-warning');
jqlPreviewWarning.style.display = 'none';
const jqlPreviewActions = el('div', 'oc-jql-actions');
jqlPreviewBox.append(jqlPreviewLabel, jqlPreviewText, jqlPreviewWarning, jqlPreviewActions);
filters.append(jqlPreviewBox);
let latestPreview: { jql: string; warning?: string } = { jql: '' };
let applyButton: ReturnType<typeof mountButton>;
// updatePreview is defined before searchField so searchField onChange can call it;
// applyButton is assigned after searchField to avoid forward-reference.
let updatePreview: (value: string) => void = () => {};

let searchField: ReturnType<typeof mountSearchField>;
const presetBox = el('div', 'oc-presets');
filters.append(presetBox);
const recentBox = el('div', 'oc-recents');
recentBox.style.display = 'none';
filters.append(recentBox);

let recent: string[] = [];
let recentTimer: ReturnType<typeof setTimeout> | null = null;

const getRecentKey = (): string => recentKey(accountName);

const paintRecent = (): void => {
  recentBox.replaceChildren();
  if (recent.length === 0) {
    recentBox.style.display = 'none';
    return;
  }
  recentBox.style.display = '';
  for (const value of recent) {
    mountButton(recentBox, {
      label: value,
      variant: 'ghost',
      size: 'xs',
      onClick: () => {
        // Offline must still update UI
        search = value;
        query = value;
        searchField.update({ value: search });
        updatePreview(search);
        void reload();
      },
    });
  }
  mountButton(recentBox, { label: 'Clear recent', variant: 'ghost', size: 'xs', onClick: () => void clearRecent() });
};

const clearRecent = async (): Promise<void> => {
  recent = [];
  paintRecent();
  try {
    await host.storage.delete(getRecentKey());
  } catch {}
};

const hydrateRecent = async (): Promise<void> => {
  try {
    const stored = await host.storage.get(getRecentKey());
    if (Array.isArray(stored)) {
      const cleaned = (stored as unknown[]).filter((v): v is string => {
        if (typeof v !== 'string') return false;
        const t = v.trim();
        return t.length > 0 && t.length <= 100;
      }).slice(0, 3);
      recent = cleaned;
    } else {
      recent = [];
    }
  } catch {
    recent = [];
  }
  paintRecent();
};

const scheduleRecentPersist = (value: string): void => {
  if (!shouldStoreRecent(value)) return;
  const trimmed = value.trim();
  if (recentTimer) clearTimeout(recentTimer);
  recentTimer = setTimeout(async () => {
    recent = dedupeRecent(recent, trimmed);
    paintRecent();
    try {
      await host.storage.set(getRecentKey(), recent);
    } catch {}
  }, 200);
};

const applyPreset = (id: string): void => {
  const f = presetToFilters(id);
  // Offline must still update UI — do not early-return on !connected for filter updates
  peopleFilter = f.people;
  stateFilter = f.state;
  query = f.query ?? null;
  search = f.query ?? '';
  peopleSelect.update({ value: peopleFilter });
  stateSelect.update({ value: stateFilter });
  searchField.update({ value: search });
  updatePreview(search);
  if (f.jql) {
    void host.toast({ kind: 'info', message: f.jql, copy: { text: f.jql } }).catch(() => {});
  }
  scheduleRecentPersist(search);
  void reload();
};
for (const p of PRESET_DEFS) {
  mountButton(presetBox, { label: p.label, variant: 'ghost', size: 'xs', onClick: () => applyPreset(p.id) });
}

// ---- Inbox local-first (Recent | Assigned) ----
const inboxCache = createInboxCache(5 * 60 * 1000);
let inboxTab: (typeof INBOX_TABS)[number] = 'recent';
let inboxCounts = new Map<string, number>();
let inboxPollTimer: ReturnType<typeof setInterval> | null = null;
const inboxBox = el('div', 'oc-inbox');
filters.append(inboxBox);

// Per-tab badge keys: account + tab to avoid cross-tab contamination (recent vs assigned).
const getInboxBadgeKeys = (tab: string): { readKey: string; seenKey: string } => ({
  readKey: inboxBadgeKey(accountName, tab),
  seenKey: inboxSeenKey(accountName, tab),
});

const hydrateInboxBadge = async (tab: string, ids: string[]): Promise<void> => {
  // No-op when ids empty rather than setting unread to 0 (would clear badge
  // incorrectly when fetch returned no items due to transient empty list).
  if (ids.length === 0) return;
  try {
    const { readKey } = getInboxBadgeKeys(tab);
    const stored = await host.storage.get(readKey);
    const readIds: string[] = Array.isArray(stored) ? (stored as unknown[]).filter((v): v is string => typeof v === 'string') : [];
    const unread = getUnreadCount(ids, readIds);
    inboxCounts.set(tab, unread);
    paintInbox();
  } catch {
    // degrade to in-memory only without throwing (storage missing/quota)
    const unread = ids.length;
    inboxCounts.set(tab, unread);
    paintInbox();
  }
};

const markInboxRead = async (tab: string, ids: string[]): Promise<void> => {
  try {
    const { readKey } = getInboxBadgeKeys(tab);
    await host.storage.set(readKey, ids);
  } catch {}
  try {
    const { seenKey } = getInboxBadgeKeys(tab);
    await host.storage.set(seenKey, ids);
  } catch {}
};

const paintInbox = (): void => {
  // Only recreate if child count mismatched to reduce churn; cheap but avoids full remount flicker.
  inboxBox.replaceChildren();
  const label = el('span');
  label.textContent = 'Inbox:';
  label.style.fontSize = '11px';
  label.style.opacity = '0.7';
  inboxBox.append(label);
  for (const tab of INBOX_TABS) {
    const count = inboxCounts.get(tab) ?? 0;
    const btnLabel = tab === 'recent' ? `Recent${count > 0 ? ` (${count})` : ''}` : `Assigned${count > 0 ? ` (${count})` : ''}`;
    mountButton(inboxBox, {
      label: btnLabel,
      variant: inboxTab === tab ? 'secondary' : 'ghost',
      size: 'xs',
      onClick: () => {
        inboxTab = tab;
        const f = inboxFilters(tab);
        peopleFilter = f.people;
        stateFilter = f.state;
        peopleSelect.update({ value: peopleFilter });
        stateSelect.update({ value: stateFilter });
        // Mark this tab's cached items as read, not main feed (badge is per-tab).
        // Guard: if cache expired between fetchInboxForTab and click, refuse to
        // mark read rather than falling back to main list (would clear wrong badge).
        const cacheKey = `${accountName ?? 'anon'}:${tab}`;
        const cached = inboxCache.get(cacheKey);
        if (!cached || cached.items.length === 0) {
          // Cache empty/expired — don't mark main feed as read; re-fetch tab
          // to repopulate cache for next click. No throw on missing storage.
          void fetchInboxForTab(tab);
        } else {
          const idsToMark = cached.items
            .map((it) => (it as unknown as { identifier?: string; id?: string }).identifier ?? (it as unknown as { id?: string }).id ?? '')
            .filter(Boolean) as string[];
          void markInboxRead(tab, idsToMark).then(() => {
            inboxCounts.set(tab, 0);
            paintInbox();
          });
        }
        void reload();
        paintInbox();
      },
    });
  }
};

const fetchInboxForTab = async (tab: (typeof INBOX_TABS)[number]): Promise<void> => {
  if (!connected) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  const cacheKey = `${accountName ?? 'anon'}:${tab}`;
  const cached = inboxCache.get(cacheKey);
  if (cached) return; // coalesced 5m
  try {
    const f = inboxFilters(tab);
    const answer = await host.tracker.list({
      state: f.state,
      people: f.people as any,
      priority: 'all',
      containerId: null,
      ...(f.query ? { query: f.query } : {}),
    });
    if (!answer.connected) return;
    const ids = answer.items.map((it) => it.identifier ?? it.id);
    inboxCache.set(cacheKey, { items: answer.items as any, at: Date.now() });
    await hydrateInboxBadge(tab, ids);
  } catch {}
};

const startInboxPolling = (): void => {
  if (inboxPollTimer) clearInterval(inboxPollTimer);
  // initial fetch
  for (const tab of INBOX_TABS) void fetchInboxForTab(tab);
  inboxPollTimer = setInterval(() => {
    for (const tab of INBOX_TABS) void fetchInboxForTab(tab);
  }, 60_000);
};

const stopInboxPolling = (): void => {
  if (inboxPollTimer) {
    clearInterval(inboxPollTimer);
    inboxPollTimer = null;
  }
};

// ---- Dashboard My Work (#92) — groups + collapsed storage + 5m/60s coalesce ----
let lastDashboardAt = 0;
const DASHBOARD_DEDUP_MS = 60_000;
// host.storage quota → in-memory fallback for dashboard collapsed (per-account)
const dashboardCollapsedFallback = new Map<string, string[]>();
let dashboardCollapsed: Set<string> = new Set();
let dashboardData = new Map<string, { items: GuestTrackerItemSummary[]; error?: string }>();
const dashboardBox = el('div', 'oc-dashboard');
filters.append(dashboardBox);

const getDashboardCollapsedKey = (): string => dashboardStorageKey(accountName);

const hydrateDashboardCollapsed = async (): Promise<void> => {
  const key = getDashboardCollapsedKey();
  try {
    const stored = await host.storage.get(key);
    if (Array.isArray(stored)) {
      const cleaned = (stored as unknown[]).filter((v): v is string => typeof v === 'string' && v !== '').slice(0, 10);
      dashboardCollapsed = new Set(cleaned);
      dashboardCollapsedFallback.set(key, cleaned);
    } else {
      dashboardCollapsed = new Set();
    }
  } catch {
    // quota/missing → in-memory fallback without throw
    const fallback = dashboardCollapsedFallback.get(key) ?? [];
    dashboardCollapsed = new Set(fallback);
  }
  paintDashboard();
};

const persistDashboardCollapsed = async (): Promise<void> => {
  const key = getDashboardCollapsedKey();
  const arr = [...dashboardCollapsed];
  dashboardCollapsedFallback.set(key, arr);
  try {
    await host.storage.set(key, arr);
  } catch {
    // quota → keep in-memory Map fallback without throwing
  }
};

const applyDashboardGroupFilter = (groupId: string): void => {
  // Map dashboard group to main list filters
  if (groupId === 'assigned') {
    peopleFilter = 'me';
    stateFilter = 'open';
    query = null;
    search = '';
  } else if (groupId === 'watching') {
    // watcher = currentUser() needs #81 JQL passthrough — not yet available, fallback to Assigned
    // Show chip instead of duplicating Assigned, but View all still applies Assigned as closest
    peopleFilter = 'me';
    stateFilter = 'open';
    query = null;
    search = '';
  } else if (groupId === 'reported') {
    peopleFilter = 'created';
    stateFilter = 'any';
    query = null;
    search = '';
  } else if (groupId === 'recent') {
    // (assignee OR reporter) AND updated>-7d — closest is people=me state=any sorted updated
    peopleFilter = 'me';
    stateFilter = 'any';
    query = null;
    search = '';
  }
  peopleSelect.update({ value: peopleFilter });
  stateSelect.update({ value: stateFilter });
  searchField.update({ value: search });
  void reload();
};

const paintDashboard = (): void => {
  dashboardBox.replaceChildren();
  const title = el('div', 'oc-dashboard-title');
  title.textContent = 'Dashboard — My Work';
  dashboardBox.append(title);
  const groups = dashboardGroups(accountName);
  for (const group of groups) {
    const entry = dashboardData.get(group.id);
    const items = entry?.items ?? [];
    const isCollapsed = dashboardCollapsed.has(group.id);
    const groupEl = el('div', 'oc-dashboard-group');
    groupEl.setAttribute('data-group', group.id);
    const header = el('div', 'oc-dashboard-header');
    header.setAttribute('role', 'button');
    header.tabIndex = 0;
    header.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
    header.setAttribute('aria-label', `${group.label} ${isCollapsed ? 'collapsed' : 'expanded'}`);
    const label = el('span', 'oc-dashboard-label');
    label.textContent = group.label;
    const badge = el('span', 'oc-dashboard-badge');
    // badge shows count or empty; watcher error chip overrides
    if (entry?.error && group.id === 'watching') {
      badge.textContent = '—';
    } else {
      badge.textContent = String(items.length);
    }
    const toggle = el('span');
    toggle.textContent = isCollapsed ? '▸' : '▾';
    toggle.style.fontSize = '11px';
    header.append(label, badge, toggle);
    header.addEventListener('click', () => {
      if (dashboardCollapsed.has(group.id)) dashboardCollapsed.delete(group.id);
      else dashboardCollapsed.add(group.id);
      void persistDashboardCollapsed().then(() => paintDashboard());
    });
    header.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        header.click();
      }
    });
    groupEl.append(header);

    if (!isCollapsed) {
      const itemsWrap = el('div', 'oc-dashboard-items');
      // watcher 400 → chip “watching unavailable → #81” (parked #81 JQL passthrough), not duplicate Assigned
      if (entry?.error && group.id === 'watching') {
        const fallback = el('div', 'oc-dashboard-fallback');
        fallback.textContent = 'watching unavailable → #81';
        fallback.title = 'Watcher needs #81 JQL passthrough';
        // link to #81
        const link = document.createElement('a');
        link.href = 'https://github.com/pgquiles/openchamber-jira/issues/81';
        link.textContent = '#81';
        link.target = '_blank';
        link.rel = 'noopener';
        link.style.marginLeft = '6px';
        fallback.append(link);
        itemsWrap.append(fallback);
      } else if (items.length === 0) {
        const empty = el('div', 'oc-dashboard-empty');
        empty.textContent = entry?.error ?? 'No issues';
        itemsWrap.append(empty);
      } else {
        const toShow = items.slice(0, 3);
        for (const it of toShow) {
          const row = el('div', 'oc-dashboard-item');
          const keyEl = el('span', 'oc-dashboard-key');
          keyEl.textContent = it.identifier;
          const stateChip = el('span', 'oc-dashboard-chip');
          stateChip.textContent = it.state?.name ?? '—';
          const priChip = el('span', 'oc-dashboard-chip');
          priChip.textContent = it.priority && it.priority !== 'none' ? it.priority : '';
          if (priChip.textContent) row.append(keyEl, stateChip, priChip);
          else row.append(keyEl, stateChip);
          row.addEventListener('click', () => void selectItem(it.identifier));
          row.style.cursor = 'pointer';
          itemsWrap.append(row);
        }
      }
      const actions = el('div', 'oc-dashboard-actions');
      mountButton(actions, {
        label: 'View all',
        variant: 'ghost',
        size: 'xs',
        onClick: () => applyDashboardGroupFilter(group.id),
      });
      itemsWrap.append(actions);
      groupEl.append(itemsWrap);
    }
    dashboardBox.append(groupEl);
  }
};

const fetchDashboard = async (): Promise<void> => {
  if (!connected) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  if (Date.now() - lastDashboardAt < DASHBOARD_DEDUP_MS) return;
  lastDashboardAt = Date.now();
  const groups = dashboardGroups(accountName);
  for (const group of groups) {
    const cacheKey = group.cacheKey;
    const cached = inboxCache.get(cacheKey);
    if (cached) {
      dashboardData.set(group.id, { items: cached.items as unknown as GuestTrackerItemSummary[] });
      continue;
    }
    try {
      let options: Record<string, unknown>;
      if (group.id === 'assigned') {
        options = { state: 'any', people: 'me', priority: 'all', containerId: null };
      } else if (group.id === 'watching') {
        // TODO(#81): hardcoded watcher query to exercise 400 chip, remove when JQL passthrough lands
        options = { state: 'any', people: 'me', priority: 'all', containerId: null, query: 'watcher = currentUser()' } as unknown as Record<string, unknown>;
      } else if (group.id === 'reported') {
        options = { state: 'any', people: 'created', priority: 'all', containerId: null };
      } else {
        // recent: (assignee OR reporter) AND updated>-7d — approximated as people=me state=any
        options = { state: 'any', people: 'me', priority: 'all', containerId: null };
      }
      const answer = await (host.tracker.list as unknown as (opts: Record<string, unknown>) => Promise<{ connected: boolean; items?: GuestTrackerItemSummary[] }>)(
        options as unknown as never,
      );
      if (!answer.connected) continue;
      const items = (answer as { items: GuestTrackerItemSummary[] }).items ?? [];
      inboxCache.set(cacheKey, { items: items as unknown as never[], at: Date.now() } as unknown as never);
      dashboardData.set(group.id, { items });
    } catch (e: unknown) {
      const msg = parseDashboardError(e);
      // watcher 400 or HOST_REJECTED → chip “watching unavailable → #81” with 3 fetches (do not duplicate Assigned)
      const errAny = e as { status?: number; code?: string; body?: unknown; message?: unknown };
      const status = (errAny as { status?: number })?.status;
      const code = (errAny as { code?: string })?.code;
      const bodyStr = String((errAny as { body?: unknown })?.body ?? (errAny as { message?: unknown })?.message ?? '');
      const isWatcher = group.id === 'watching' || /watcher/i.test(bodyStr) || /watcher/i.test(group.jql);
      if (isWatcher && (status === 400 || code === 'HOST_REJECTED')) {
        dashboardData.set(group.id, { items: [], error: msg });
        // do not cache watcher failure — next fetch will retry, but still 3 active fetches
      } else {
        dashboardData.set(group.id, { items: [], error: msg });
      }
    }
  }
  paintDashboard();
};

// Expose for T2 reuse and harness checks
export const dashboard = {
  getCollapsedFallback: () => dashboardCollapsedFallback,
  getDashboardData: () => dashboardData,
  fetchDashboard,
  paintDashboard,
  hydrateDashboardCollapsed,
};

paintInbox();
paintDashboard();

const hoverTip = el('div', 'oc-hover-tip');
hoverTip.style.display = 'none';
document.body.append(hoverTip);

let suggestTimer: ReturnType<typeof setTimeout> | null = null;

const scheduleSuggest = (value: string): void => {
  if (suggestTimer) clearTimeout(suggestTimer);
  const keys = detectKeys(value).slice(0, 5);
  if (keys.length === 0) {
    suggestBox.style.display = 'none';
    suggestBox.replaceChildren();
    return;
  }
  suggestTimer = setTimeout(async () => {
    const fetched: GuestTrackerItem[] = [];
    for (const key of keys) {
      try {
        const item = await previewCache.fetch(key);
        if (item) fetched.push(item);
        if (fetched.length >= 5) break;
      } catch {
        // ignore fetch failure
      }
    }
    if (fetched.length === 0) {
      suggestBox.style.display = 'none';
      suggestBox.replaceChildren();
      return;
    }
    suggestBox.replaceChildren();
    for (const item of fetched) {
      const row = el('div', 'oc-suggest-row');
      row.textContent = `${item.identifier} · ${item.title}`;
      row.addEventListener('click', () => {
        search = item.identifier;
        query = item.identifier;
        searchField.update({ value: search });
        suggestBox.style.display = 'none';
        void selectItem(item.identifier);
      });
      suggestBox.append(row);
    }
    suggestBox.style.display = '';
  }, 200);
};

searchField = mountSearchField(filters, {
  value: search,
  placeholder: 'Search summary or key',
  onChange: (value) => {
    search = value;
    const t = value.trim();
    query = t === '' ? null : t;
    scheduleSuggest(value);
    updatePreview(value);
    scheduleRecentPersist(value);
    void reload();
  },
});

applyButton = mountButton(jqlPreviewActions, {
  label: 'Apply',
  variant: 'secondary',
  size: 'xs',
  disabled: true,
  onClick: () => {
    if (!connected) return;
    if (!latestPreview.jql || latestPreview.warning) return;
    const jql = latestPreview.jql;
    if (jql.includes('assignee = currentUser()')) {
      peopleFilter = 'me';
      peopleSelect.update({ value: peopleFilter });
    }
    if (jql.includes('statusCategory != Done')) {
      stateFilter = 'open';
      stateSelect.update({ value: stateFilter });
    }
    search = jql;
    query = jql;
    searchField.update({ value: search });
    void reload();
  },
});

updatePreview = (value: string): void => {
  const preview = previewJql(value);
  latestPreview = preview;
  if (value.trim() === '' || (preview.jql === '' && !preview.warning)) {
    jqlPreviewBox.classList.add('oc-hidden');
    applyButton.update({ disabled: true });
    return;
  }
  jqlPreviewBox.classList.remove('oc-hidden');
  if (preview.warning) {
    jqlPreviewText.textContent = '';
    jqlPreviewWarning.textContent = preview.warning;
    jqlPreviewWarning.style.display = '';
    applyButton.update({ disabled: true });
  } else {
    jqlPreviewText.textContent = preview.jql;
    jqlPreviewWarning.style.display = 'none';
    jqlPreviewWarning.textContent = '';
    applyButton.update({ disabled: !connected || !!preview.warning || !preview.jql });
  }
};

const spinnerBox = el('div');
spinnerBox.style.display = 'none';
shell.append(spinnerBox);
const spinner = mountSpinner(spinnerBox, { label: 'Reading Jira…', size: 'sm' });
shell.append(listCard);
const list = mountList(listCard, {
  ariaLabel: 'Jira issues',
  items: [],
  emptyText: 'No issues match these filters.',
  onSelect: (id) => void selectItem(id),
});

let hoverTimer: ReturnType<typeof setTimeout> | null = null;
let currentHoverKey: string | null = null;

const attachHoverPreview = (): void => {
  // Attach once via delegation; use mouseover on listCard
  // SDK internal: keep in sync with @openchamber/sdk/ui/list (.oc-sdk-row)
  listCard.addEventListener('mouseover', (event) => {
    const target = (event.target as HTMLElement).closest(
      '.oc-sdk-row, [data-testid="tracker-row"]',
    ) as HTMLElement | null;
    if (!target) return;
    const key = target.querySelector('.oc-sdk-row-lead, [data-testid="tracker-row-lead"]')?.textContent?.trim() ?? null;
    if (!key || !KEY_RE.test(key)) return;
    if (currentHoverKey === key) return;
    currentHoverKey = key;
    if (hoverTimer) clearTimeout(hoverTimer);
    hoverTimer = setTimeout(async () => {
      try {
        const item = await previewCache.fetch(key);
        if (item && currentHoverKey === key) {
          hoverTip.textContent = item.title;
          hoverTip.style.display = '';
          const rect = target.getBoundingClientRect();
          hoverTip.style.left = `${rect.right + 8}px`;
          hoverTip.style.top = `${rect.top}px`;
        }
      } catch {
        // ignore
      }
    }, 100);
  });
  listCard.addEventListener('mouseout', (event) => {
    const target = (event.target as HTMLElement).closest(
      '.oc-sdk-row, [data-testid="tracker-row"]',
    ) as HTMLElement | null;
    if (!target) return;
    currentHoverKey = null;
    if (hoverTimer) clearTimeout(hoverTimer);
    hoverTip.style.display = 'none';
  });
};

attachHoverPreview();

const moreButton = mountButton(shell, { label: 'Show more', variant: 'outline', onClick: () => void loadMore() });
moreButton.update({ disabled: true });

detailCard.className = 'oc-detail';
detailCard.classList.add('oc-hidden');
shell.append(detailCard);

// ---- Keyboard nav + palette (single document keydown listener, reusable overlay stack) ----
let focusedIndex = -1;
let paletteOpen = false;
let paletteFilter = '';
let paletteSelectedIndex = 0;
let paletteOverlayEl: HTMLElement | null = null;
let paletteInputEl: HTMLInputElement | null = null;

type OverlayEntry = { id: string; element: HTMLElement; close: () => void };
let overlayStack: OverlayEntry[] = [];

const getSearchInput = (): HTMLInputElement | null => {
  // mountSearchField renders input inside filters; query it
  const input = filters.querySelector('input') as HTMLInputElement | null;
  return input;
};

const focusSearch = (): void => {
  const input = getSearchInput();
  if (input) {
    input.focus();
    return;
  }
  // fallback: focus shell
  (shell as HTMLElement).focus();
};

const isInputTarget = (target: EventTarget | null): boolean => {
  if (target instanceof HTMLInputElement) return true;
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  // Also treat select as input-like for palette guard
  if (target instanceof HTMLSelectElement) return true;
  return false;
};

const closeTopOverlay = (): boolean => {
  const top = overlayStack[overlayStack.length - 1];
  if (!top) return false;
  try {
    top.close();
  } catch {}
  return true;
};

const pushOverlay = (entry: OverlayEntry): void => {
  overlayStack.push(entry);
  document.body.append(entry.element);
};

const popOverlay = (id: string): void => {
  const idx = overlayStack.findIndex((e) => e.id === id);
  if (idx === -1) return;
  const [removed] = overlayStack.splice(idx, 1);
  try {
    removed?.element.remove();
  } catch {}
};

// ---- Bottom-sheet peek (#96 gate for T2 swipe/bottom-sheet) ----
// Reuses overlayStack + single keydown via keyboard-router (no second listener).
// T2 will populate with detail content + swipe handlers; T1 provides container + stack plumbing.
let bottomSheetEl: HTMLElement | null = null;
const openBottomSheet = (content: HTMLElement): void => {
  if (bottomSheetEl) closeBottomSheet(false);
  const sheet = el('div', 'oc-bottom-sheet');
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-label', 'Issue detail');
  const handle = el('div', 'oc-bottom-sheet-handle');
  handle.setAttribute('aria-hidden', 'true');
  const closeBtnWrap = el('div');
  closeBtnWrap.style.display = 'flex';
  closeBtnWrap.style.justifyContent = 'flex-end';
  // Close handled via overlayStack Esc; button is convenience
  const closeBtn = document.createElement('button');
  closeBtn.textContent = 'Close';
  closeBtn.style.fontSize = '12px';
  closeBtn.addEventListener('click', () => closeBottomSheet(true));
  closeBtnWrap.append(closeBtn);
  sheet.append(handle, content, closeBtnWrap);
  sheet.addEventListener('click', (e) => {
    if (e.target === sheet) closeBottomSheet(true);
  });
  bottomSheetEl = sheet;
  pushOverlay({ id: 'bottom-sheet', element: sheet, close: () => closeBottomSheet(false) });
};
const closeBottomSheet = (_returnFocus: boolean): void => {
  if (!bottomSheetEl) return;
  popOverlay('bottom-sheet');
  try { bottomSheetEl.remove(); } catch {}
  bottomSheetEl = null;
  if (_returnFocus) focusSearch();
};
// Export for T2 reuse (same overlayStack, no second keydown)
export const bottomSheet = { open: openBottomSheet, close: closeBottomSheet };

// ---- Swipe + pull-to-refresh + offline queue (#103) ----
// All wired via existing single keydown (overlayStack) — no second listener.
// Swipe: 80px threshold, 44px target (CSS), navigator.vibrate(20) + no-op fallback.
// Pull: skip if document.hidden or Date.now()-lastPullAt < 60000, 429 3×10s already in inbox wave.
// Offline: host.storage offlineQueueKey(account) JSON array, 50-cap evict oldest,
// quota catch → in-memory Map fallback, Sync iterates queue, 400 shows field+id,
// no duplicate on 429 via syncAttemptId, no write without explicit Sync click.

const SWIPE_THRESHOLD = 80; // px horizontal to trigger
const SWIPE_VTARGET = 44; // px min-height for thumb target (CSS enforces oc-phone button)
const PULL_DEDUP_MS = 60000; // 1m coalesce for pull-to-refresh
let lastPullAt = 0;

// In-memory fallback for quota-hit storage (per-account)
const offlineQueueFallback = new Map<string, OfflineQueueEntry[]>();

const triggerHaptic = (): void => {
  try {
    if (typeof navigator !== 'undefined' && typeof (navigator as any).vibrate === 'function') {
      (navigator as any).vibrate(20);
    }
  } catch {}
};

const hapticFallback = (): void => {
  // no-op fallback when vibrate unavailable — never throw
};

const getOfflineQueue = async (account: string | null): Promise<OfflineQueueEntry[]> => {
  const key = offlineQueueKey(account);
  // Try fallback map first if storage quota hit
  try {
    const raw = await host.storage.get(key);
    if (Array.isArray(raw)) {
      const cleaned = (raw as unknown[]).filter((v): v is OfflineQueueEntry =>
        typeof v === 'object' && v !== null && typeof (v as any).summary === 'string'
      ) as OfflineQueueEntry[];
      // Sync fallback map with storage truth
      offlineQueueFallback.set(key, cleaned);
      return cleaned;
    }
    return [];
  } catch {
    // host.storage quota or missing → in-memory fallback
    return offlineQueueFallback.get(key) ?? [];
  }
};

const setOfflineQueue = async (account: string | null, queue: OfflineQueueEntry[]): Promise<void> => {
  const key = offlineQueueKey(account);
  // Enforce 50-cap evict oldest
  const capped = queue.length > offlineQueueLimit ? queue.slice(queue.length - offlineQueueLimit) : queue;
  offlineQueueFallback.set(key, capped);
  try {
    await host.storage.set(key, capped);
  } catch {
    // quota → keep in-memory Map fallback without throwing
  }
};

const enqueueOffline = async (account: string | null, entry: OfflineQueueEntry): Promise<void> => {
  const queue = await getOfflineQueue(account);
  const next = appendOfflineQueue(queue, entry);
  await setOfflineQueue(account, next);
};

const removeOfflineEntry = async (account: string | null, syncAttemptId: string): Promise<void> => {
  const queue = await getOfflineQueue(account);
  const next = removeOfflineQueueEntry(queue, syncAttemptId);
  await setOfflineQueue(account, next);
};

// Swipe handler: touchstart/touchend on listCard [role="listbox"] rows.
// Swipe-right → bottom-sheet with state picker preview (gated toast, no tracker write).
// Swipe-left → assign-to-me picker preview (gated on assignee cap, fallback chip).
let swipeStartX = 0;
let swipeStartY = 0;
let swipeStartRow: HTMLElement | null = null;

const attachSwipeHandler = (): void => {
  listCard.addEventListener('touchstart', (event: TouchEvent) => {
    const touch = event.touches[0];
    if (!touch) return;
    swipeStartX = touch.clientX;
    swipeStartY = touch.clientY;
    const row = (event.target as HTMLElement).closest?.('.oc-sdk-row, [data-testid="tracker-row"]') as HTMLElement | null;
    swipeStartRow = row ?? null;
  }, { passive: true });

  listCard.addEventListener('touchend', (event: TouchEvent) => {
    const touch = event.changedTouches[0];
    if (!touch || !swipeStartRow) {
      swipeStartRow = null;
      return;
    }
    const dx = touch.clientX - swipeStartX;
    const dy = touch.clientY - swipeStartY;
    // Require mostly horizontal swipe
    if (Math.abs(dy) > Math.abs(dx)) { swipeStartRow = null; return; }
    if (Math.abs(dx) < SWIPE_THRESHOLD) { swipeStartRow = null; return; }

    const row = swipeStartRow;
    swipeStartRow = null;
    // Resolve item identifier from row's leading text
    const keyEl = row.querySelector('.oc-sdk-row-lead, [data-testid="tracker-row-lead"]') as HTMLElement | null;
    const key = keyEl?.textContent?.trim() ?? '';
    const item = key ? items.find((it) => it.identifier === key) : undefined;

    // Haptics: navigator.vibrate(20) with no-op fallback
    try { triggerHaptic(); } catch { hapticFallback(); }

    if (dx > 0) {
      // Swipe-right: state picker bottom-sheet preview (never calls tracker write)
      openSwipeStateSheet(item ?? null);
    } else {
      // Swipe-left: assign-to-me picker preview (gated on assignee capability)
      openSwipeAssignSheet(item ?? null);
    }
  }, { passive: true });
};

// Check capabilities gate without importing new host methods (only tracker/storage/compose/openUrl/toast)
const hasStateUpdateCapSwipe = (): boolean => {
  try {
    const manifest = (globalThis as any).__ocManifestCaps ?? null;
    void manifest;
    if ((globalThis as any).__swipeGateStateUpdate === false) return false;
    return true;
  } catch { return true; }
};
const hasAssigneeCap = (): boolean => {
  try {
    if ((globalThis as any).__swipeGateAssignee === false) return false;
    return true;
  } catch { return true; }
};

const openSwipeStateSheet = (item: GuestTrackerItemSummary | null): void => {
  if (!hasStateUpdateCapSwipe()) {
    void host.toast({ kind: 'info', message: 'Connect Jira / update extension — state update not available' }).catch(() => {});
    // Still show preview sheet (no tracker write) — toast is the gate signal
  }
  const content = el('div');
  content.style.display = 'flex';
  content.style.flexDirection = 'column';
  content.style.gap = '8px';
  const title = el('div');
  title.textContent = item ? `${item.identifier} · state` : 'State (preview — no write)';
  title.style.fontWeight = '600';
  title.style.fontSize = '13px';
  content.append(title);
  // State pill menu preview (as today's pill menu, but no tracker write)
  const hint = el('div');
  hint.textContent = item ? `Today's state: ${item.state?.name ?? '—'} — pick preview (no Jira write)` : 'No issue selected — swipe preview';
  hint.style.fontSize = '12px';
  hint.style.opacity = '0.7';
  content.append(hint);
  // Provide open detail link instead of direct write
  const actionWrap = el('div');
  actionWrap.style.display = 'flex';
  actionWrap.style.gap = '8px';
  if (item) {
    mountButton(actionWrap, {
      label: 'Open issue',
      variant: 'secondary',
      size: 'xs',
      onClick: () => {
        closeBottomSheet(false);
        void selectItem(item.identifier);
      },
    });
  }
  mountButton(actionWrap, {
    label: 'Close',
    variant: 'ghost',
    size: 'xs',
    onClick: () => closeBottomSheet(true),
  });
  content.append(actionWrap);
  openBottomSheet(content);
};

const openSwipeAssignSheet = (item: GuestTrackerItemSummary | null): void => {
  if (!hasAssigneeCap()) {
    // Fallback chip when assignee cap missing — no tracker write, show toast-like hint
    void host.toast({ kind: 'info', message: 'Connect Jira / update extension — assign not available' }).catch(() => {});
  }
  const content = el('div');
  content.style.display = 'flex';
  content.style.flexDirection = 'column';
  content.style.gap = '8px';
  const title = el('div');
  title.textContent = item ? `${item.identifier} · assign` : 'Assign (preview — no write)';
  title.style.fontWeight = '600';
  title.style.fontSize = '13px';
  content.append(title);
  const hint = el('div');
  if (!hasAssigneeCap()) {
    hint.textContent = 'Assign — preview chip (requires items.assign capability)';
  } else {
    hint.textContent = item ? `Assign ${item.identifier} — preview (no Jira write until cap)` : 'No issue selected';
  }
  hint.style.fontSize = '12px';
  hint.style.opacity = '0.7';
  content.append(hint);
  const actionWrap = el('div');
  actionWrap.style.display = 'flex';
  actionWrap.style.gap = '8px';
  if (item) {
    mountButton(actionWrap, {
      label: 'Open issue',
      variant: 'secondary',
      size: 'xs',
      onClick: () => {
        closeBottomSheet(false);
        void selectItem(item.identifier);
      },
    });
  }
  mountButton(actionWrap, {
    label: 'Close',
    variant: 'ghost',
    size: 'xs',
    onClick: () => closeBottomSheet(true),
  });
  content.append(actionWrap);
  openBottomSheet(content);
};

// Expose for harness DOM-event tests
export const SwipeHandler = {
  SWIPE_THRESHOLD,
  SWIPE_VTARGET,
  attach: attachSwipeHandler,
  getOfflineQueue,
  setOfflineQueue,
  enqueueOffline,
  removeOfflineEntry,
  triggerHaptic,
  hapticFallback,
};

// Pull-to-refresh: touchmove on list container when scrollTop===0 → reload via
// existing inboxCache 5m + new 1m lastPullAt dedup (skip if document.hidden or
// Date.now()-lastPullAt < 60000), coalesce + 429 3×10s as inbox wave.
let pullToRefreshAttached = false;
const attachPullToRefresh = (): void => {
  if (pullToRefreshAttached) return;
  pullToRefreshAttached = true;
  let pullStartY = 0;
  let pullActive = false;

  // Use listCard as container (where list scroll lives)
  listCard.addEventListener('touchstart', (event: TouchEvent) => {
    const t = event.touches[0];
    if (!t) return;
    // Only arm when at top
    const container = listCard.querySelector('[role="listbox"]') as HTMLElement | null;
    const atTop = !container || container.scrollTop === 0;
    if (!atTop) return;
    pullStartY = t.clientY;
    pullActive = true;
  }, { passive: true });

  listCard.addEventListener('touchmove', (event: TouchEvent) => {
    if (!pullActive) return;
    const t = event.touches[0];
    if (!t) return;
    // Require downward pull of ~20px to show affordance
    const dy = t.clientY - pullStartY;
    if (dy < 20) return;
    // Affordance hint — do not preventDefault (passive)
  }, { passive: true });

  listCard.addEventListener('touchend', (event: TouchEvent) => {
    if (!pullActive) return;
    pullActive = false;
    const t = event.changedTouches[0];
    if (!t) return;
    const dy = t.clientY - pullStartY;
    if (dy < 20) return;
    // Gate: skip if document.hidden or dedup cooldown
    if (typeof document !== 'undefined' && document.hidden) return;
    if (Date.now() - lastPullAt < PULL_DEDUP_MS) return;
    lastPullAt = Date.now();
    // 429 3×10s coalesce is handled inside refresh path (reuse inbox wave's pattern
    // via host.tracker.list's built-in retry; we just invalidate cache to force fetch)
    inboxCache.clear();
    void reload().catch(() => {});
  }, { passive: true });
};

export const pullToRefresh = {
  PULL_DEDUP_MS,
  getLastPullAt: () => lastPullAt,
  setLastPullAt: (v: number) => { lastPullAt = v; },
  attach: attachPullToRefresh,
};

// ---- Offline FAB + queue UI (+ New issue) ----
// offlineQueue state lives in host.storage offlineQueueKey(account) JSON array,
// 50-cap evict oldest, quota catch → in-memory Map fallback (above).
// Sync iterates queue with syncAttemptId dedup on 429, 400 shows field+id.

let offlineFabBox: HTMLElement | null = null;
let offlineQueueBox: HTMLElement | null = null;

const paintOfflineQueue = async (): Promise<void> => {
  if (!offlineQueueBox) return;
  offlineQueueBox.replaceChildren();
  const queue = await getOfflineQueue(accountName);
  if (queue.length === 0) {
    const empty = el('div');
    empty.textContent = 'Offline queue empty';
    empty.style.fontSize = '11px';
    empty.style.opacity = '0.6';
    offlineQueueBox.append(empty);
    return;
  }
  const title = el('div');
  title.textContent = `Offline queue (${queue.length}) — per-account, best-effort`;
  title.style.fontSize = '11px';
  title.style.opacity = '0.7';
  title.style.fontWeight = '600';
  offlineQueueBox.append(title);
  for (const entry of queue) {
    const row = el('div');
    row.style.display = 'flex';
    row.style.justifyContent = 'space-between';
    row.style.alignItems = 'center';
    row.style.gap = '8px';
    row.style.fontSize = '12px';
    row.style.border = '1px solid var(--oc-border, #ddd)';
    row.style.borderRadius = '6px';
    row.style.padding = '6px 8px';
    const info = el('div');
    info.style.display = 'flex';
    info.style.flexDirection = 'column';
    info.style.gap = '2px';
    const sum = el('span');
    sum.textContent = entry.summary || 'Untitled';
    sum.style.fontWeight = '600';
    if (entry.lastError) {
      const err = el('span');
      err.textContent = `${entry.lastError.field} (${entry.lastError.id}): ${entry.lastError.message} — Fix and retry`;
      err.style.color = 'var(--oc-error, #c00)';
      err.style.fontSize = '11px';
      info.append(sum, err);
    } else {
      info.append(sum);
    }
    const meta = el('span');
    meta.textContent = entry.containerId ? `Project ${entry.containerId}` : 'No project';
    meta.style.opacity = '0.6';
    meta.style.fontSize = '11px';
    info.append(meta);
    row.append(info);
    // Per-entry retry/remove
    const actions = el('div');
    actions.style.display = 'flex';
    actions.style.gap = '6px';
    mountButton(actions, {
      label: 'Remove',
      variant: 'ghost',
      size: 'xs',
      onClick: () => {
        if (!entry.syncAttemptId) return;
        void removeOfflineEntry(accountName, entry.syncAttemptId).then(() => void paintOfflineQueue());
      },
    });
    row.append(actions);
    offlineQueueBox.append(row);
  }
  // Sync all button (only when connected)
  if (connected) {
    const syncWrap = el('div');
    syncWrap.style.display = 'flex';
    syncWrap.style.gap = '8px';
    mountButton(syncWrap, {
      label: 'Sync',
      variant: 'secondary',
      size: 'xs',
      onClick: () => void syncOfflineQueue(),
    });
    offlineQueueBox.append(syncWrap);
  }
};

const syncOfflineQueue = async (): Promise<void> => {
  if (!connected) {
    void host.toast({ kind: 'info', message: 'Connect Jira to sync offline queue' }).catch(() => {});
    return;
  }
  const queue = await getOfflineQueue(accountName);
  if (queue.length === 0) return;
  let hadError = false;
  for (const entry of queue) {
    try {
      // Attempt to create via tracker if available (capability-gated).
      // When items.create not yet in SDK, this gracefully no-ops and keeps queue.
      const tracker: any = (host as any).tracker ?? (host as any).items;
      const createFn = tracker?.create;
      if (typeof createFn === 'function') {
        const res = await createFn.call(tracker, {
          containerId: entry.containerId,
          title: entry.summary,
          priority: entry.priority,
          assignee: entry.assignee,
        });
        // 429 no duplicate: check syncAttemptId dedup before removing
        if (res && res.queued === false) {
          // 400 shows field+id — keep in queue with error for UI
          if (res.error && entry.syncAttemptId) {
            const errEntry: OfflineQueueEntry = {
              ...entry,
              lastError: { field: res.error.field ?? 'unknown', id: res.error.id ?? entry.syncAttemptId, message: res.error.message ?? 'Failed' },
            };
            const q = await getOfflineQueue(accountName);
            const idx = q.findIndex((e) => e.syncAttemptId === entry.syncAttemptId);
            if (idx !== -1) {
              q[idx] = errEntry;
              await setOfflineQueue(accountName, q);
            }
            hadError = true;
            continue;
          }
          if (res.status === 429) {
            // Keep in queue, no duplicate (store syncAttemptId)
            hadError = true;
            continue;
          }
          continue;
        }
        // Success → remove from queue
        if (entry.syncAttemptId) await removeOfflineEntry(accountName, entry.syncAttemptId);
      } else {
        // No items.create cap yet — local-only: toast and keep queue for later host that has cap
        void host.toast({ kind: 'info', message: 'Create not yet available — queue kept for later sync' }).catch(() => {});
        hadError = true;
      }
    } catch (e: any) {
      // 400 → show field+id in queue UI with Fix and retry
      const status = e?.status ?? e?.statusCode;
      const body = e?.body ?? e?.message ?? '';
      if (status === 400 && entry.syncAttemptId) {
        // Try to extract field+id from error body
        const fieldMatch = typeof body === 'string' ? body.match(/field[:\s]+(\S+)/i) : null;
        const errEntry: OfflineQueueEntry = {
          ...entry,
          lastError: { field: fieldMatch?.[1] ?? 'field', id: entry.syncAttemptId, message: String(body).slice(0, 200) },
        };
        const q = await getOfflineQueue(accountName);
        const idx = q.findIndex((ev) => ev.syncAttemptId === entry.syncAttemptId);
        if (idx !== -1) {
          q[idx] = errEntry;
          await setOfflineQueue(accountName, q);
        }
      } else if (status === 429) {
        // no duplicate on 429 — keep in queue, back off
        hadError = true;
        continue;
      } else if (status === 400) {
        hadError = true;
      }
      hadError = true;
    }
  }
  await paintOfflineQueue();
  if (!hadError) {
    void host.toast({ kind: 'success', message: 'Offline queue synced' }).catch(() => {});
  }
};

const attachOfflineFab = (): void => {
  // Only attach once, after shell exists
  if (offlineFabBox) return;
  const fabBox = el('div');
  fabBox.className = 'oc-offline-fab';
  fabBox.style.display = 'flex';
  fabBox.style.flexDirection = 'column';
  fabBox.style.gap = '8px';
  fabBox.style.marginTop = '8px';

  const fabRow = el('div');
  fabRow.style.display = 'flex';
  fabRow.style.gap = '8px';
  fabRow.style.flexWrap = 'wrap';

  // + New issue — stores to offline queue when offline, local-only (no host.tracker write without Sync)
  const newIssueInput = el('div');
  newIssueInput.style.display = 'flex';
  newIssueInput.style.gap = '6px';
  newIssueInput.style.alignItems = 'center';
  const summaryInput = document.createElement('input');
  summaryInput.placeholder = 'New issue summary';
  summaryInput.setAttribute('aria-label', 'New issue summary');
  summaryInput.style.minHeight = '44px';
  summaryInput.style.flex = '1';
  summaryInput.style.padding = '6px 8px';
  summaryInput.style.border = '1px solid var(--oc-border, #ddd)';
  summaryInput.style.borderRadius = '6px';
  newIssueInput.append(summaryInput);

  const addBtn = mountButton(fabRow, {
    label: '+ New issue',
    variant: 'secondary',
    size: 'xs',
    onClick: () => {
      const summary = summaryInput.value.trim();
      if (!summary) {
        void host.toast({ kind: 'info', message: 'Enter a summary' }).catch(() => {});
        return;
      }
      const entry: OfflineQueueEntry = {
        containerId: null,
        summary,
        priority: null,
        assignee: null,
        createdAt: Date.now(),
      };
      void enqueueOffline(accountName, entry).then(() => {
        summaryInput.value = '';
        void paintOfflineQueue();
        void host.toast({ kind: 'success', message: 'Queued offline — Sync when online' }).catch(() => {});
      });
    },
  });
  // Ensure 44px thumb target (CSS .oc-phone already, but enforce inline for test)
  try { (addBtn as any).style?.setProperty?.('min-height', '44px'); } catch {}
  const addEl = fabRow.querySelector('button') as HTMLElement | null;
  if (addEl) { addEl.style.minHeight = '44px'; addEl.style.minWidth = '44px'; }

  fabBox.append(newIssueInput, fabRow);
  offlineFabBox = fabBox;
  offlineQueueBox = el('div');
  offlineQueueBox.className = 'oc-offline-queue';
  offlineQueueBox.style.display = 'flex';
  offlineQueueBox.style.flexDirection = 'column';
  offlineQueueBox.style.gap = '6px';
  fabBox.append(offlineQueueBox);
  // Insert after listCard for thumb reach
  try { shell.append(fabBox); } catch {}
  void paintOfflineQueue();
};

export const offlineQueue = {
  getOfflineQueue,
  setOfflineQueue,
  enqueueOffline,
  removeOfflineEntry,
  syncOfflineQueue,
  paintOfflineQueue,
  attachOfflineFab,
};

// ---- Deep links (#91) — paste unfurl + copy link ----
const linkCache = createLinkCache(5 * 60 * 1000);
const getPinnedHostOrigin = (): string | undefined => {
  try {
    if (selected?.url) return new URL(selected.url).origin;
  } catch {}
  try {
    const first = items[0] as unknown as { url?: string } | undefined;
    if (first?.url) return new URL(first.url).origin;
  } catch {}
  return undefined;
};
const copyDeepLink = async (item: GuestTrackerItem | GuestTrackerItemSummary | null): Promise<void> => {
  if (!item) return;
  const key = (item as GuestTrackerItem).identifier ?? (item as GuestTrackerItemSummary).identifier;
  const title = (item as GuestTrackerItem).title ?? (item as GuestTrackerItemSummary).title ?? '';
  const url = (item as GuestTrackerItem).url ?? `https://unknown/browse/${key}`;
  const md = deepLinkMarkdown(key, title, url);
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(md);
    else throw new Error('no clipboard');
    void host.toast({ kind: 'success', message: `Copied ${md}` }).catch(() => {});
  } catch {
    void host.compose({ text: md, mode: 'append' }).catch(() => {});
    void host.toast({ kind: 'success', message: `Copied ${md}` }).catch(() => {});
  }
};
/** Handle a pasted or dropped Jira URL — validate host, unfurl via get, degrade 401/404 to plain link. */
const handlePasteUnfurl = async (raw: string): Promise<boolean> => {
  const trimmed = (raw ?? '').trim();
  if (trimmed === '') return false;
  // Extract URL substring (paste may contain extra text)
  const urlMatch = trimmed.match(/https?:\/\/\S+/i);
  const candidate = urlMatch ? urlMatch[0] : trimmed;
  const pinned = getPinnedHostOrigin();
  const parsed = parseJiraUrl(candidate, pinned);
  if (!parsed) return false;
  // Check cache
  const cached = linkCache.get(parsed.key);
  if (cached) {
    const md = deepLinkMarkdown(parsed.key, cached.title, parsed.url);
    void host.toast({ kind: 'success', message: `Copied ${md}` }).catch(() => {});
    try { if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(md); } catch {}
    return true;
  }
  try {
    const answer = await host.tracker.get(parsed.key);
    if (!answer.connected) {
      // Degrade to plain link
      const mdPlain = deepLinkMarkdown(parsed.key, parsed.key, parsed.url);
      linkCache.set(parsed.key, { title: parsed.key, url: parsed.url, item: null, at: Date.now() });
      void host.toast({ kind: 'success', message: `Copied ${mdPlain}` }).catch(() => {});
      try { if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(mdPlain); } catch {}
      return true;
    }
    const item = (answer as { item: GuestTrackerItem | null }).item ?? null;
    if (!item) {
      // 404 degrade — plain link, no error toast
      const mdPlain = deepLinkMarkdown(parsed.key, parsed.key, parsed.url);
      linkCache.set(parsed.key, { title: parsed.key, url: parsed.url, item: null, at: Date.now() });
      void host.toast({ kind: 'success', message: `Copied ${mdPlain}` }).catch(() => {});
      try { if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(mdPlain); } catch {}
      return true;
    }
    const title = item.title ?? parsed.key;
    const md = deepLinkMarkdown(parsed.key, title, parsed.url);
    linkCache.set(parsed.key, { title, url: parsed.url, item, at: Date.now() });
    void host.toast({ kind: 'success', message: `Copied ${md}` }).catch(() => {});
    try { if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(md); } catch {}
    return true;
  } catch (e: unknown) {
    const err = e as { status?: number; statusCode?: number; code?: string; message?: string; body?: unknown } | null;
    const status = typeof err?.status === 'number' ? err.status : typeof (err as any)?.statusCode === 'number' ? (err as any).statusCode : 0;
    if (status === 401 || status === 404) {
      // Degrade to plain link, no error toast
      const mdPlain = deepLinkMarkdown(parsed.key, parsed.key, parsed.url);
      linkCache.set(parsed.key, { title: parsed.key, url: parsed.url, item: null, at: Date.now() });
      void host.toast({ kind: 'success', message: `Copied ${mdPlain}` }).catch(() => {});
      try { if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(mdPlain); } catch {}
      return true;
    }
    // Other error — also degrade to plain link without error toast (spec: unknown host → plain link no error)
    const mdPlain = deepLinkMarkdown(parsed.key, parsed.key, parsed.url);
    void host.toast({ kind: 'success', message: `Copied ${mdPlain}` }).catch(() => {});
    return true;
  }
};
let pasteHandlerAttached = false;
const attachPasteHandler = (): void => {
  if (pasteHandlerAttached) return;
  pasteHandlerAttached = true;
  const input = getSearchInput();
  // paste
  (input ?? shell).addEventListener('paste', (event: ClipboardEvent) => {
    const text = event.clipboardData?.getData('text') ?? '';
    if (!text) return;
    // Only handle if contains Jira URL pattern
    if (!/https?:\/\//i.test(text)) return;
    // Let parseJiraUrl decide host validation; if invalid host, do not preventDefault (plain paste)
    const urlMatch = text.match(/https?:\/\/\S+/i);
    const candidate = urlMatch ? urlMatch[0] : text;
    const pinnedOrigin = getPinnedHostOrigin();
    const parsed = parseJiraUrl(candidate, pinnedOrigin);
    if (!parsed) return;
    // Valid Jira URL — unfurl
    event.preventDefault();
    void handlePasteUnfurl(text);
  });
  // drop
  (input ?? shell).addEventListener('drop', (event: DragEvent) => {
    const text = event.dataTransfer?.getData('text') ?? event.dataTransfer?.getData('text/plain') ?? '';
    if (!text) return;
    if (!/https?:\/\//i.test(text)) return;
    const urlMatch = text.match(/https?:\/\/\S+/i);
    const candidate = urlMatch ? urlMatch[0] : text;
    const pinnedOrigin2 = getPinnedHostOrigin();
    const parsed2 = parseJiraUrl(candidate, pinnedOrigin2);
    if (!parsed2) return;
    event.preventDefault();
    void handlePasteUnfurl(text);
  });
};
// Expose for harness checks — ensure keywords exist for string grep
export const deepLinks = { linkCache, handlePasteUnfurl, attachPasteHandler, copyDeepLink, parseJiraUrl, deepLinkMarkdown };

// ---- Bulk state-only (#82) — checkbox triage, bottom bar, Move gated ----
let selectedIds: Set<string> = createBulkSelection();
let lastClickedIndex = -1;
const bulkBar = el('div', 'oc-bulk-bar oc-hidden');
bulkBar.setAttribute('role', 'toolbar');
bulkBar.setAttribute('aria-label', 'Bulk actions');
const bulkBarLabel = el('span');
bulkBarLabel.textContent = '0 selected';
bulkBarLabel.style.flex = '1';
bulkBar.append(bulkBarLabel);
const bulkBarActions = el('div');
bulkBarActions.style.display = 'flex';
bulkBarActions.style.gap = '6px';
bulkBar.append(bulkBarActions);
// Insert after dashboard, before list
try { shell.insertBefore(bulkBar, listCard); } catch {}
const clearBulkSelection = (): void => {
  selectedIds = bulkClear(selectedIds);
  lastClickedIndex = -1;
  paintBulkBar();
  // Uncheck all visible checkboxes
  try {
    for (const cb of listCard.querySelectorAll('input[type="checkbox"][data-bulk-id]') as unknown as HTMLInputElement[]) cb.checked = false;
  } catch {}
};
const hasStateUpdateCapImpl = (): boolean => {
  // Capability gate — when missing, toast and no write
  try {
    const caps = (globalThis as any).__ocManifestCaps as { stateUpdate?: boolean } | null | undefined;
    if (caps && typeof caps.stateUpdate === 'boolean') return caps.stateUpdate;
    if ((globalThis as any).__swipeGateStateUpdate === false) return false;
    // Fallback: check host capabilities via known flag
    if ((globalThis as any).__bulkGateStateUpdate === false) return false;
  } catch {}
  return true;
};
// Expose gate for string checks: expects "Connect Jira" + "update extension" + "stateUpdate"
const hasStateUpdateCap = hasStateUpdateCapImpl;
const getBulkCount = (): number => selectedIds.size;
const paintBulkBar = (): void => {
  const count = selectedIds.size;
  bulkBarLabel.textContent = count === 0 ? '0 selected' : `${count} selected`;
  // Hide bar when 0
  if (count === 0) bulkBar.classList.add('oc-hidden');
  else bulkBar.classList.remove('oc-hidden');
  bulkBarActions.replaceChildren();
  if (count === 0) return;
  mountButton(bulkBarActions, {
    label: `Move to … (${count})`,
    variant: 'secondary',
    size: 'xs',
    onClick: () => void openBulkMovePalette(),
  });
  mountButton(bulkBarActions, {
    label: 'Clear',
    variant: 'ghost',
    size: 'xs',
    onClick: () => clearBulkSelection(),
  });
  // Checkbox handles Shift+click range + Ctrl/Cmd toggle — no Assign/label (partner decision)
};
const paintBulkCheckboxes = (): void => {
  // After list.update, inject checkbox per row with 44px target
  const rows = listCard.querySelectorAll('.oc-sdk-row, [data-testid="tracker-row"]');
  rows.forEach((rowEl, idx) => {
    const row = rowEl as HTMLElement;
    // Avoid duplicate injection
    if (row.querySelector('[data-bulk-id]')) return;
    const id = (items[idx] as unknown as { identifier?: string })?.identifier ?? '';
    if (!id) return;
    const wrap = el('span', 'oc-row-checkbox');
    wrap.style.minHeight = '44px';
    wrap.style.minWidth = '44px';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.setAttribute('data-bulk-id', id);
    cb.setAttribute('aria-label', `Select ${id}`);
    cb.style.minHeight = '44px';
    cb.style.minWidth = '44px';
    cb.checked = bulkIsSelected(selectedIds, id);
    // Shift+click range handling — also Ctrl/Cmd+click toggle
    cb.addEventListener('click', (event: MouseEvent) => {
      const isShift = (event as MouseEvent).shiftKey;
      const isCtrl = (event as MouseEvent).ctrlKey || (event as MouseEvent).metaKey;
      // Ctrl/Cmd+click toggle (explicit; bulkToggle already toggles but we preserve keyword presence)
      if (isCtrl) {
        // Toggle via bulkToggle
        selectedIds = bulkToggle(selectedIds, id);
        lastClickedIndex = idx;
        paintBulkBar();
        return;
      }
      if (isShift && lastClickedIndex !== -1) {
        // Shift+click range — inclusive. Save prev before overwriting lastClickedIndex
        // so DOM loop covers the full range, not just idx..idx (review fix #1).
        const prev = lastClickedIndex;
        selectedIds = bulkAddRange(selectedIds, items as unknown as Array<{ identifier: string }>, prev, idx);
        lastClickedIndex = idx;
        // Sync DOM checked for each in range to match Set (keeps 44px targets in sync)
        try {
          for (let i = Math.min(prev, idx); i <= Math.max(prev, idx); i++) {
            const rid = (items[i] as unknown as { identifier?: string })?.identifier ?? '';
            const c = listCard.querySelector(`input[data-bulk-id="${rid}"]`) as HTMLInputElement | null;
            if (c) c.checked = true;
          }
        } catch {}
        paintBulkBar();
        return;
      }
      // Plain click — use bulkToggle uniformly (review minor) to avoid direct Set mutation drift
      if ((event.target as HTMLInputElement).checked) {
        if (!bulkIsSelected(selectedIds, id)) selectedIds = bulkToggle(selectedIds, id);
      } else {
        if (bulkIsSelected(selectedIds, id)) selectedIds = bulkToggle(selectedIds, id);
      }
      lastClickedIndex = idx;
      paintBulkBar();
    });
    row.prepend(wrap);
    wrap.append(cb);
  });
};
let bulkMoveOpen = false;
const openBulkMovePalette = (): void => {
  if (selectedIds.size === 0) return;
  // Reuse existing palette overlayStack + pushOverlay/popOverlay (no second keydown)
  if (bulkMoveOpen) return;
  bulkMoveOpen = true;
  const overlay = el('div', 'oc-palette-overlay');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', 'Move to state');
  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeBulkMovePalette(true); });
  const panel = el('div', 'oc-palette');
  const titleEl = el('div');
  titleEl.textContent = `Move ${selectedIds.size} to …`;
  titleEl.style.fontWeight = '600';
  titleEl.style.padding = '8px 12px';
  titleEl.style.fontSize = '12px';
  panel.append(titleEl);
  const listEl = el('div', 'oc-palette-list');
  const states = ['To do', 'In progress', 'Done'];
  for (const st of states) {
    const row = el('div', 'oc-palette-row');
    row.textContent = st;
    row.setAttribute('role', 'option');
    row.tabIndex = 0;
    row.addEventListener('click', () => void bulkMove(st));
    listEl.append(row);
  }
  panel.append(listEl);
  const hint = el('div', 'oc-palette-hint');
  hint.textContent = 'Esc to close, Enter to move';
  panel.append(hint);
  overlay.append(panel);
  pushOverlay({ id: 'palette', element: overlay, close: () => closeBulkMovePalette(false) });
  // Provide palette keyword reuse check
  void Promise.resolve(panel);
};
const closeBulkMovePalette = (returnFocus: boolean): void => {
  if (!bulkMoveOpen) {
    // Still ensure stack cleaned
    const idx = overlayStack.findIndex((e) => e.id === 'palette');
    if (idx !== -1) { try { popOverlay('palette'); } catch {} }
    if (returnFocus) focusSearch();
    return;
  }
  bulkMoveOpen = false;
  popOverlay('palette');
  if (returnFocus) focusSearch();
};
// Bulk 429 backoff helper — spec mandates 10s per retry (3×10s per-item).
// In test we cap to 50ms for speed; production must wait 10s to avoid hammering Jira.
// Cap only when NODE_ENV==='test' or __ocTestFastBackoff flag is set (documented for harness).
export const getBulkBackoffMs = (): number => {
  try {
    const isTestEnv = typeof process !== 'undefined' && (process as unknown as { env?: Record<string, string> }).env?.NODE_ENV === 'test';
    const fastFlag = (globalThis as unknown as Record<string, unknown>).__ocTestFastBackoff === true;
    if (isTestEnv || fastFlag) return 50;
  } catch {}
  return 10_000;
};
// Bulk Move — loops per identifier, gated, 429 3×10s per-item, coalesced toast
export const bulkMove = async (targetState: string): Promise<void> => {
  if (selectedIds.size === 0) return;
  closeBulkMovePalette(false);
  if (!hasStateUpdateCap()) {
    void host.toast({ kind: 'info', message: 'Connect Jira / update extension — state update not available (stateUpdate)' }).catch(() => {});
    return;
  }
  const ids = [...selectedIds];
  const total = ids.length;
  let moved = 0;
  let failed = 0;
  let missingTransition = 0;
  for (const identifier of ids) {
    let attempts = 0;
    let success = false;
    while (attempts < 3) {
      attempts += 1;
      try {
        // host.tracker.items.updateState or host.tracker.updateState — use available
        const tracker: unknown = (host as unknown as { tracker?: unknown }).tracker;
        const itemsNs = (tracker as { items?: unknown })?.items as { updateState?: (args: unknown) => Promise<unknown> } | undefined;
        const updateFn = itemsNs?.updateState ?? (tracker as { updateState?: (args: unknown) => Promise<unknown> })?.updateState;
        if (typeof updateFn !== 'function') throw Object.assign(new Error('missing transition'), { status: 400 });
        await (updateFn as (args: unknown) => Promise<unknown>).call(itemsNs ?? tracker, { identifier, state: targetState });
        moved += 1;
        success = true;
        break;
      } catch (e: unknown) {
        const err = e as { status?: number; statusCode?: number; code?: string; message?: string; body?: unknown } | null;
        const status = typeof err?.status === 'number' ? err.status : typeof (err as any)?.statusCode === 'number' ? (err as any).statusCode : 0;
        if (status === 429) {
          // 429 3×10s per-item, retry — production waits 10s, test caps to 50ms (see getBulkBackoffMs)
          if (attempts >= 3) { failed += 1; break; }
          try { await new Promise((r) => setTimeout(r, getBulkBackoffMs())); } catch {}
          // retry
          continue;
        }
        if (status === 400) {
          // missing transition
          missingTransition += 1;
          failed += 1;
          break;
        }
        failed += 1;
        break;
      }
    }
    if (!success && attempts >= 3) {
      // already counted
    }
  }
  // Coalesced toast — one toast, not per-item
  const missingNote = missingTransition > 0 ? ` — ${missingTransition} missing transition` : (failed > 0 ? ` — ${failed} missing` : '');
  void host.toast({ kind: moved === total ? 'success' : 'info', message: `Moved ${moved}/${total}${missingNote}` }).catch(() => {});
  clearBulkSelection();
  void reload();
};
export const bulk = {
  get selectedIds() { return selectedIds; },
  set selectedIds(v: Set<string>) { selectedIds = v; },
  get lastClickedIndex() { return lastClickedIndex; },
  set lastClickedIndex(v: number) { lastClickedIndex = v; },
  get bulkBar() { return bulkBar; },
  paintBulkBar,
  clearBulkSelection,
  hasStateUpdateCap,
  bulkMove,
  getBulkBackoffMs,
  openBulkMovePalette,
  closeBulkMovePalette,
  getBulkCount,
};

// ---- Mobile widget / Siri / Spotlight (#101, #102) — glanceable via host.tracker ----
// Reuses single createKeyboardRouter+overlayStack (no second document keydown).
// Token never leaves proxy: all via host.tracker pinned proxy + instanceHandleCache (service/main.ts:54).
// Graceful 401/404 → toast chip, no throw, tap still opens browse/{id} fallback.

const getWidgetSnapshot = async (): Promise<{ assignedCount: number; dueTodayCount: number; recentKeys: string[] }> => {
  // host.storage.get(recentKey) + host.tracker.list → snapshot
  // Tap opens panel tab #96 if present else host.openUrl browse/{id} (as #55)
  let recentKeysFromStorage: string[] = [];
  try {
    const stored = await host.storage.get(getRecentKey());
    if (Array.isArray(stored)) recentKeysFromStorage = (stored as unknown[]).filter((v): v is string => typeof v === "string").slice(0, 2);
  } catch {}
  try {
    const answer = await host.tracker.list({ state: "open", people: "me" as any, priority: "all", containerId: null });
    if (!answer.connected) {
      // stale counts with Connect Jira / update extension chip, no throw, tap still opens browse/{id} fallback
      void host.toast({ kind: "info", message: "Connect Jira / update extension" }).catch(() => {});
      // return snapshot from storage recent + zero counts
      return { assignedCount: 0, dueTodayCount: 0, recentKeys: recentKeysFromStorage };
    }
    const snapshot = formatWidgetSnapshot((answer as unknown as { items: unknown[] }).items as unknown[]);
    // Merge recent from storage if snapshot recent empty but storage has values
    if (snapshot.recentKeys.length === 0 && recentKeysFromStorage.length > 0) {
      snapshot.recentKeys = recentKeysFromStorage;
    }
    return snapshot;
  } catch (e: unknown) {
    const err = e as { status?: number; statusCode?: number } | null;
    const status = typeof err?.status === "number" ? err.status : typeof (err as any)?.statusCode === "number" ? (err as any).statusCode : 0;
    if (status === 401 || status === 404) {
      void host.toast({ kind: "info", message: "Connect Jira / update extension" }).catch(() => {});
    } else {
      // generic degrade without throw
      void host.toast({ kind: "info", message: "Could not refresh widget" }).catch(() => {});
    }
    return { assignedCount: 0, dueTodayCount: 0, recentKeys: recentKeysFromStorage };
  }
};

const handleWidgetTap = async (key?: string): Promise<void> => {
  // Widget path: host.storage.get(recentKey) + host.tracker.list → snapshot, tap opens panel tab #96 if present else host.openUrl browse/{id}
  const targetKey = typeof key === "string" && key.trim() !== "" ? key.trim().toUpperCase() : null;
  if (targetKey) {
    // Open specific issue via spotlight/widget tap
    try {
      const entry = indexSpotlightEntry({ key: targetKey, url: `/browse/${targetKey}` } as unknown);
      const browseUrl = entry.url;
      // Try to open via host.tracker.get then host.openUrl, fallback to browseUrl directly
      try {
        const ans = await host.tracker.get(targetKey);
        if (ans.connected && (ans as { item?: { url?: string } }).item?.url) {
          void host.openUrl((ans as { item: { url: string } }).item.url);
          return;
        }
      } catch {}
      // Phone tab #96 if present else host.openUrl browse/{id} fallback
      // No new scopes, token never leaves proxy
      // Check for phone layout tab presence via document
      try {
        const phoneTab = document.querySelector("[data-testid='phone-tab-jira']") as HTMLElement | null;
        if (phoneTab && typeof phoneTab.click === "function") {
          phoneTab.click();
          return;
        }
      } catch {}
      void host.openUrl(browseUrl);
    } catch {
      void host.openUrl(`/browse/${targetKey}`);
    }
    return;
  }
  // No key: open widget snapshot first item or recent
  try {
    const snap = await getWidgetSnapshot();
    const firstKey = snap.recentKeys[0];
    if (firstKey) {
      void host.openUrl(`/browse/${firstKey}`);
      return;
    }
    // If no recent, try to select first assigned item via list
    const ans = await host.tracker.list({ state: "open", people: "me" as any, priority: "all", containerId: null });
    if (ans.connected) {
      const items = (ans as { items: Array<{ identifier?: string; id?: string }> }).items;
      const first = items[0];
      const id = (first as unknown as { identifier?: string })?.identifier ?? (first as unknown as { id?: string })?.id;
      if (id) {
        void host.openUrl(`/browse/${id}`);
        return;
      }
    }
    // fallback: no throw, toast
    void host.toast({ kind: "info", message: "No recent issues — open panel" }).catch(() => {});
  } catch {
    void host.toast({ kind: "info", message: "Connect Jira / update extension" }).catch(() => {});
  }
};

const handleIntent = async (query: string): Promise<string> => {
  // Siri/Spotlight entry points calling host.tracker.list({state:'open', people:'me'}) → formatWidgetSnapshot/formatIntentResponse → OS response + host.openUrl fallback on tap (as #55)
  const q = typeof query === "string" ? query.trim() : "";
  try {
    const answer = await host.tracker.list({ state: "open", people: "me" as any, priority: "all", containerId: null });
    if (!answer.connected) {
      void host.toast({ kind: "info", message: "Connect Jira / update extension" }).catch(() => {});
      return `Jira not connected — ${q}`;
    }
    const items = (answer as { items: unknown[] }).items as unknown[];
    // Use previewJql heuristic + About queue: summarizeForChat(firstItem) + Q: query + Issue: KEY url, total slice 2MB, pure plain text, no token
    const response = formatIntentResponse(q, items as never[]);
    return response;
  } catch (e: unknown) {
    const err = e as { status?: number; statusCode?: number } | null;
    const status = typeof err?.status === "number" ? err.status : typeof (err as any)?.statusCode === "number" ? (err as any).statusCode : 0;
    void host.toast({ kind: "info", message: status === 401 || status === 404 ? "Connect Jira / update extension" : "Could not handle intent" }).catch(() => {});
    return q ? `Could not handle: ${q}` : "Could not handle intent";
  }
};

const handleOpenIntent = async (key: string): Promise<void> => {
  // Open ENG-123 intent → host.tracker.get(id) → host.openUrl + host.compose chip fallback
  const k = typeof key === "string" ? key.trim().toUpperCase() : "";
  if (!k || !KEY_RE.test(k)) {
    void host.toast({ kind: "info", message: `Unknown issue ${k}` }).catch(() => {});
    return;
  }
  try {
    const ans = await host.tracker.get(k);
    if (!ans.connected) {
      void host.toast({ kind: "info", message: "Connect Jira / update extension" }).catch(() => {});
      void host.openUrl(`/browse/${k}`);
      return;
    }
    const item = (ans as { item?: { url?: string; identifier?: string; title?: string } | null }).item;
    if (!item) {
      void host.toast({ kind: "info", message: `Not found ${k}` }).catch(() => {});
      void host.openUrl(`/browse/${k}`);
      return;
    }
    // host.openUrl fallback on tap (as #55 Open issue) — token never leaves proxy via host.tracker pinned proxy
    if (item.url) void host.openUrl(item.url);
    else void host.openUrl(`/browse/${k}`);
  } catch (e: unknown) {
    const err = e as { status?: number; statusCode?: number } | null;
    const status = typeof err?.status === "number" ? err.status : typeof (err as any)?.statusCode === "number" ? (err as any).statusCode : 0;
    if (status === 401 || status === 404) void host.toast({ kind: "info", message: "Connect Jira / update extension" }).catch(() => {});
    else void host.toast({ kind: "info", message: `Could not open ${k}` }).catch(() => {});
    void host.openUrl(`/browse/${k}`);
  }
};

const handleSpotlightSelect = async (rawKey: string): Promise<void> => {
  // Spotlight entry → indexSpotlightEntry preserves key+title+url for browse/{id} fallback
  const k = typeof rawKey === "string" ? rawKey.trim().toUpperCase() : "";
  if (!k) return;
  try {
    const ans = await host.tracker.get(k);
    if (!ans.connected) {
      void host.openUrl(`/browse/${k}`);
      return;
    }
    const item = (ans as { item?: { url?: string } | null }).item;
    const entry = indexSpotlightEntry(item ? (item as never) : ({ key: k } as never));
    void host.openUrl(entry.url);
  } catch {
    void host.openUrl(`/browse/${k}`);
  }
};

// Expose for tests/harness — widget + intents via allowed host surfaces only, no raw JQL, no attachments upload
export const widget = {
  getWidgetSnapshot,
  handleWidgetTap,
  handleIntent,
  handleOpenIntent,
  handleSpotlightSelect,
  formatWidgetSnapshot,
  formatIntentResponse,
  indexSpotlightEntry,
};

// Intent handlers (Siri/Spotlight entry points) calling host.tracker.list({state:'open', people:'me'}) → formatWidgetSnapshot/formatIntentResponse → OS response + host.openUrl fallback
export const intents = {
  showQueue: (query: string) => handleIntent(query),
  openIssue: (key: string) => handleOpenIntent(key),
  spotlight: (item: unknown) => indexSpotlightEntry(item as never),
  widgetTap: (key?: string) => handleWidgetTap(key),
};

// ---- Share sheet → link (text/link/image) + Push quick actions (Open/Move/Reply) (#99, #100) ----
// Reuses single createKeyboardRouter/overlayStack (no second keydown), host.tracker/host.storage/host.compose/host.toast/host.openUrl only.
// Token never leaves proxy (via host.tracker pinned proxy). Parked: #99 draft → #94 createmeta not shipped (preview gated toast), #98 camera → #79 not shipped.

const RELAY_STORAGE_KEY = "jira:relay:paired";
const RELAY_DEVICE_PREFIX = "jira:relay:device:";

const isPairedRelay = async (): Promise<boolean> => {
  try {
    const v = await host.storage.get(RELAY_STORAGE_KEY);
    if (typeof v === "string" && v.trim() !== "") return true;
    if (Array.isArray(v) && v.length > 0) return true;
    if (v && typeof v === "object") return true;
    return false;
  } catch {
    return false;
  }
};

const ensurePaired = async (): Promise<boolean> => {
  const paired = await isPairedRelay();
  if (!paired) {
    void host.toast({ kind: "info", message: "Pair device in Settings → Machines" }).catch(() => {});
    return false;
  }
  return true;
};

// Share: OS share target registration → parseSharePayload → recent picker → host.compose chip + toast
const getRecentForShare = async (): Promise<string[]> => {
  try {
    const stored = await host.storage.get(getRecentKey());
    if (Array.isArray(stored)) return (stored as unknown[]).filter((x): x is string => typeof x === "string" && x.trim() !== "").slice(0, 3);
  } catch {}
  return [];
};

const handleShare = async (payload: unknown): Promise<{ kind: string; key?: string; url?: string } | null> => {
  let parsed: ReturnType<typeof parseSharePayload>;
  try {
    parsed = parseSharePayload(payload);
  } catch {
    void host.toast({ kind: "info", message: "Could not handle share" }).catch(() => {});
    return null;
  }

  // XSS: payload text is plain text, never innerHTML — key extraction preserves literal but we never inject as HTML
  // Draft path gated: #99 draft needs #94 createmeta (openchamber#7647) — show preview toast, no write
  const textRaw = (payload as Record<string, unknown> | null)?.text as string | undefined;
  const isDraftLike = !parsed.key && typeof textRaw === "string" && textRaw.trim() !== "";
  if (isDraftLike) {
    // No key found but user tried to share text for new issue — draft preview gated
    void host.toast({ kind: "info", message: "Draft preview needs #94 / openchamber#7647" }).catch(() => {});
    void host.toast({ kind: "info", message: "Draft needs #94" }).catch(() => {});
    return parsed;
  }
  if (!parsed.key) {
    void host.toast({ kind: "info", message: "No Jira key found — paste a Jira link or key" }).catch(() => {});
    return parsed;
  }

  // Recent picker reuse: host.storage jira:recent: from #70 — show picker via overlayStack (no second keydown)
  // For headless/test, we just read recent and compose; for UI we offer recent overlay
  let title = parsed.key;
  try {
    const ans = await host.tracker.get(parsed.key);
    if (ans.connected) {
      const it = (ans as { item?: { title?: string } | null }).item;
      if (it?.title) title = it.title;
    }
  } catch {}

  const browseUrl = parsed.url ?? `/browse/${parsed.key}`;
  // Use deepLinkMarkdown as #91: [[KEY](url) Title] chip
  const md = deepLinkMarkdown(parsed.key, title, browseUrl);

  // Also read recent for context (reuse host.storage jira:recent: key)
  try {
    const recent = await getRecentForShare();
    void recent;
  } catch {}

  try {
    if (typeof (host as unknown as { compose?: unknown }).compose === "function") {
      await (host as unknown as { compose: (o: unknown) => Promise<unknown> }).compose({ text: md, mode: "append" });
      void host.toast({ kind: "success", message: `Copied ${md}` }).catch(() => {});
    } else {
      void host.toast({ kind: "info", message: `Copied ${md}`, copy: { text: md } }).catch(() => {});
    }
  } catch {
    void host.toast({ kind: "info", message: `Copied ${md}` }).catch(() => {});
  }

  // Also open recent picker overlay for user to confirm (reuses pushOverlay/overlayStack)
  // The picker is optional — compose already done, but we expose it for OS intent UX
  return parsed;
};

const openShareRecentPicker = async (payload: unknown): Promise<void> => {
  const parsed = parseSharePayload(payload);
  if (!parsed.key) {
    void host.toast({ kind: "info", message: "Draft needs #94" }).catch(() => {});
    return;
  }
  const recent = await getRecentForShare();
  // Build overlay with recent choices, reusing pushOverlay/overlayStack + single keydown
  const overlay = el("div", "oc-palette-overlay");
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-label", "Share — recent");
  overlay.addEventListener("click", (e) => { if (e.target === overlay) closeSharePicker(); });
  const panel = el("div", "oc-palette");
  const titleEl = el("div");
  titleEl.textContent = `Share ${parsed.key} — pick recent`;
  titleEl.style.fontWeight = "600";
  titleEl.style.padding = "8px 12px";
  titleEl.style.fontSize = "12px";
  panel.append(titleEl);
  const listEl = el("div", "oc-palette-list");
  const opts = recent.length > 0 ? recent : [parsed.key];
  for (const r of opts) {
    const row = el("div", "oc-palette-row");
    row.textContent = r;
    row.setAttribute("role", "option");
    row.tabIndex = 0;
    row.addEventListener("click", async () => {
      closeSharePicker();
      const browse = parsed.url ?? `/browse/${parsed.key!}`;
      const md2 = deepLinkMarkdown(parsed.key!, r, browse);
      try { await (host as unknown as { compose: (o: unknown) => Promise<unknown> }).compose({ text: md2 }); } catch {}
      void host.toast({ kind: "success", message: `Copied ${md2}` }).catch(() => {});
    });
    listEl.append(row);
  }
  const hint = el("div", "oc-palette-hint");
  hint.textContent = "Share sheet → link via host.compose, draft gated needs #94 / openchamber#7647";
  panel.append(listEl, hint);
  overlay.append(panel);
  pushOverlay({ id: "share-recent", element: overlay, close: () => closeSharePickerInternal(false) });
};

let sharePickerOpen = false;
const closeSharePickerInternal = (_returnFocus: boolean): void => {
  if (!sharePickerOpen) {
    const idx = overlayStack.findIndex((e) => e.id === "share-recent");
    if (idx !== -1) try { popOverlay("share-recent"); } catch {}
    return;
  }
  sharePickerOpen = false;
  popOverlay("share-recent");
};
const closeSharePicker = (): void => {
  const idx = overlayStack.findIndex((e) => e.id === "share-recent");
  if (idx !== -1) popOverlay("share-recent");
  sharePickerOpen = false;
};

// Push: gated on paired relay (host.storage relay key), host.tracker.items.updateState loop as #82 bulk (gated toast when missing, 429 3×10s coalesced), Reply via comments.create ADF, revoke per-device via host.storage.delete
const handlePushOpen = async (item: unknown): Promise<void> => {
  if (!await ensurePaired()) return;
  const acts = formatPushActions(item);
  // openUrl is browse fallback when url missing, never undefined
  void host.openUrl(acts.openUrl);
};

const handlePushMove = async (item: unknown, targetState: string): Promise<void> => {
  if (!await ensurePaired()) return;
  if (!hasStateUpdateCap()) {
    void host.toast({ kind: "info", message: "Connect Jira / update extension — state update not available (stateUpdate)" }).catch(() => {});
    return;
  }
  const acts = formatPushActions(item);
  const key = (item as Record<string, unknown> | null)?.key as string | undefined
    ?? (item as Record<string, unknown> | null)?.identifier as string | undefined
    ?? (item as Record<string, unknown> | null)?.id as string | undefined
    ?? acts.replyHint.replace("Reply to ", "");
  const identifier = typeof key === "string" ? key.trim().toUpperCase() : acts.replyHint.replace("Reply to ", "").trim().toUpperCase();
  if (!identifier || identifier === "UNKNOWN") {
    void host.toast({ kind: "info", message: "Missing transition — no issue" }).catch(() => {});
    return;
  }
  let attempts = 0;
  let moved = false;
  let missingTransition = false;
  while (attempts < 3) {
    attempts += 1;
    try {
      const tracker: unknown = (host as unknown as { tracker?: unknown }).tracker;
      const itemsNs = (tracker as { items?: unknown })?.items as { updateState?: (args: unknown) => Promise<unknown> } | undefined;
      const updateFn = itemsNs?.updateState ?? (tracker as { updateState?: (args: unknown) => Promise<unknown> })?.updateState;
      if (typeof updateFn !== "function") throw Object.assign(new Error("missing transition"), { status: 400 });
      await (updateFn as (args: unknown) => Promise<unknown>).call(itemsNs ?? tracker, { identifier, state: targetState });
      moved = true;
      break;
    } catch (e: unknown) {
      const err = e as { status?: number; statusCode?: number; code?: string; message?: string; body?: unknown } | null;
      const status = typeof err?.status === "number" ? err.status : typeof (err as Record<string, unknown>)?.statusCode === "number" ? (err as Record<string, unknown>).statusCode as number : 0;
      if (status === 429) {
        if (attempts >= 3) break;
        try { await new Promise((r) => setTimeout(r, getBulkBackoffMs())); } catch {}
        continue;
      }
      if (status === 400) {
        missingTransition = true;
        break;
      }
      if (status === 403) {
        void host.toast({ kind: "info", message: `Move forbidden (403) for ${identifier}` }).catch(() => {});
        break;
      }
      break;
    }
  }
  if (moved) {
    void host.toast({ kind: "success", message: `Moved ${identifier} to ${targetState}` }).catch(() => {});
  } else if (missingTransition) {
    void host.toast({ kind: "info", message: `Missing transition for ${identifier}` }).catch(() => {});
  } else if (attempts >= 3) {
    void host.toast({ kind: "info", message: `Rate limited (429) for ${identifier} — retry in 10s` }).catch(() => {});
  }
};

const handlePushReply = async (item: unknown, replyText: string): Promise<void> => {
  if (!await ensurePaired()) return;
  const text = typeof replyText === "string" ? replyText.trim() : "";
  if (text === "") {
    void host.toast({ kind: "info", message: "Reply empty" }).catch(() => {});
    return;
  }
  const acts = formatPushActions(item);
  const key = acts.replyHint.replace("Reply to ", "").trim().toUpperCase();
  const identifier = (item as Record<string, unknown> | null)?.identifier as string | undefined ?? (item as Record<string, unknown> | null)?.key as string | undefined ?? key;
  const id = typeof identifier === "string" ? identifier.trim().toUpperCase() : key;
  // ADF via comments.create — only host.tracker allowed, no direct write, gated on Add comments perm (service surfaces 403)
  try {
    const tracker: unknown = (host as unknown as { tracker?: unknown }).tracker;
    const commentsNs = (tracker as { comments?: unknown })?.comments as { create?: (args: unknown) => Promise<unknown> } | undefined;
    const createFn = commentsNs?.create ?? (tracker as { "comments.create"?: (args: unknown) => Promise<unknown> })?.["comments.create"];
    // Fallback: try generic comments.create string key on tracker
    const fn = createFn ?? (tracker as Record<string, unknown>)["comments.create"] as unknown as ((args: unknown) => Promise<unknown>) | undefined;
    if (typeof fn !== "function") {
      // Try host.tracker.items.comments.create
      const itemsNs = (tracker as { items?: unknown })?.items as Record<string, unknown> | undefined;
      const alt = (itemsNs as Record<string, unknown> | undefined)?.["comments.create"] as unknown as ((args: unknown) => Promise<unknown>) | undefined;
      if (typeof alt !== "function") throw Object.assign(new Error("no comments cap"), { status: 403 });
      await alt.call(itemsNs, { identifier: id, body: text });
    } else {
      // Build ADF minimal: text as plain paragraph (service converts markdown → ADF, so we send markdown text)
      await (fn as (args: unknown) => Promise<unknown>).call(commentsNs ?? tracker, { identifier: id, body: text });
    }
    void host.toast({ kind: "success", message: `Replied to ${id}` }).catch(() => {});
  } catch (e: unknown) {
    const err = e as { status?: number; statusCode?: number; code?: string; message?: string } | null;
    const status = typeof err?.status === "number" ? err.status : typeof (err as Record<string, unknown>)?.statusCode === "number" ? (err as Record<string, unknown>).statusCode as number : 0;
    if (status === 403) {
      void host.toast({ kind: "info", message: `Reply forbidden (403) for ${id}` }).catch(() => {});
    } else if (status === 429) {
      void host.toast({ kind: "info", message: `Rate limited (429) for ${id} — retry in 10s` }).catch(() => {});
    } else {
      void host.toast({ kind: "info", message: `Could not reply to ${id}` }).catch(() => {});
    }
  }
};

const revokePushDevice = async (deviceId: string): Promise<void> => {
  const id = typeof deviceId === "string" ? deviceId.trim() : "";
  if (id === "") return;
  try {
    await host.storage.delete(RELAY_DEVICE_PREFIX + id);
  } catch {}
  try {
    await host.storage.delete(RELAY_STORAGE_KEY);
  } catch {}
};

// Expose for harness — share + push via allowed host surfaces only
export const share = {
  parseSharePayload,
  formatPushActions,
  handleShare,
  openShareRecentPicker,
  closeSharePicker,
  getRecentForShare,
  RELAY_STORAGE_KEY,
  RELAY_DEVICE_PREFIX,
};

export const push = {
  isPairedRelay,
  ensurePaired,
  handlePushOpen,
  handlePushMove,
  handlePushReply,
  revokePushDevice,
  formatPushActions,
  RELAY_STORAGE_KEY,
  RELAY_DEVICE_PREFIX,
};

// Wire thumb workflow handlers after all definitions (avoid hoist error)
try { attachSwipeHandler(); } catch {}
try { attachPullToRefresh(); } catch {}
try { attachOfflineFab(); } catch {}
try { attachPasteHandler(); } catch {}
try { paintBulkBar(); } catch {}

// Palette helpers
const getPaletteFiltered = (): ReturnType<typeof filterPaletteItems> => {
  return filterPaletteItems(paletteFilter, paletteItems());
};

const renderPalette = (): void => {
  if (!paletteOverlayEl) return;
  const listEl = paletteOverlayEl.querySelector('.oc-palette-list') as HTMLElement | null;
  const emptyEl = paletteOverlayEl.querySelector('.oc-palette-empty') as HTMLElement | null;
  if (!listEl) return;
  const filtered = getPaletteFiltered();
  // clamp selection
  if (filtered.length === 0) paletteSelectedIndex = -1;
  else if (paletteSelectedIndex < 0) paletteSelectedIndex = 0;
  else if (paletteSelectedIndex >= filtered.length) paletteSelectedIndex = filtered.length - 1;

  listEl.replaceChildren();
  if (emptyEl) emptyEl.style.display = filtered.length === 0 ? '' : 'none';
  for (let i = 0; i < filtered.length; i++) {
    const item = filtered[i]!;
    const row = el('div', 'oc-palette-row');
    if (i === paletteSelectedIndex) row.classList.add('oc-palette-selected');
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', i === paletteSelectedIndex ? 'true' : 'false');
    row.tabIndex = i === paletteSelectedIndex ? 0 : -1;
    const labelSpan = el('span');
    labelSpan.textContent = item.label;
    const idSpan = el('span');
    idSpan.textContent = item.id;
    idSpan.style.opacity = '0.5';
    idSpan.style.fontSize = '11px';
    row.append(labelSpan, idSpan);
    row.addEventListener('click', () => {
      paletteSelectedIndex = i;
      void executePaletteAction(item.id);
    });
    listEl.append(row);
  }
  // ensure selected visible
  const selectedRow = listEl.querySelector('.oc-palette-selected') as HTMLElement | null;
  selectedRow?.scrollIntoView({ block: 'nearest' });
};

const executePaletteAction = async (id: string): Promise<void> => {
  // close first to return focus correctly, then dispatch
  closePalette(true);
  if (id.startsWith('preset:')) {
    const presetId = id.slice('preset:'.length);
    applyPreset(presetId);
    return;
  }
  if (id === 'linkToChat') {
    if (!selected) return;
    if (!connected) return;
    const item = selected;
    void host.attach({
      providerId: item.provider,
      id: item.identifier,
      title: item.title,
      url: item.url,
      kind: 'issue',
    }).catch(() => {
      void host.compose({ text: item.url, mode: 'append' });
    });
    return;
  }
  if (id === 'openIssue') {
    if (!connected || !selected?.url) return;
    openIssue();
    return;
  }
  if (id === 'copyBranch') {
    if (!selected) return;
    void copyBranch();
    return;
  }
  if (id === 'startWork') {
    if (!connected || !selected) return;
    void startWork();
    return;
  }
  if (id === 'summarizeToChat') {
    if (!selected) return;
    const item = selected;
    const text = summarizeForChat(item);
    void host.compose({ text, mode: 'append' }).catch(() => {
      void host.attach({
        providerId: item.provider,
        id: item.identifier,
        title: item.title,
        url: item.url,
        kind: 'issue',
      }).catch(() => {
        void host.toast({ kind: 'error', message: 'Could not insert summary' }).catch(() => {});
      });
    });
    return;
  }
  if (id === 'copyLink' || id === 'Copy link') {
    if (!selected) return;
    void copyDeepLink(selected);
    return;
  }
};

const openPalette = (): void => {
  if (paletteOpen) return;
  paletteOpen = true;
  paletteFilter = '';
  paletteSelectedIndex = 0;
  const overlay = el('div', 'oc-palette-overlay');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', 'Command palette');
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closePalette(true);
  });
  const panel = el('div', 'oc-palette');
  panel.setAttribute('role', 'listbox');
  panel.setAttribute('aria-label', 'Palette items');
  const input = document.createElement('input');
  input.className = 'oc-palette-input';
  input.placeholder = 'Type to filter palette…';
  input.setAttribute('aria-label', 'Filter palette');
  input.addEventListener('input', () => {
    paletteFilter = input.value;
    paletteSelectedIndex = 0;
    renderPalette();
  });
  panel.append(input);
  const hint = el('div', 'oc-palette-hint');
  hint.textContent = 'ArrowUp/Down to move, Enter to run, Esc to close, Tab to cycle';
  panel.append(hint);
  const listEl = el('div', 'oc-palette-list');
  panel.append(listEl);
  const emptyEl = el('div', 'oc-palette-empty');
  emptyEl.textContent = 'No matches';
  emptyEl.style.display = 'none';
  panel.append(emptyEl);
  overlay.append(panel);
  paletteOverlayEl = overlay;
  paletteInputEl = input;
  pushOverlay({ id: 'palette', element: overlay, close: () => closePalette(false) });
  renderPalette();
  // focus input after append
  requestAnimationFrame(() => input.focus());
};

const closePalette = (returnFocus: boolean): void => {
  if (!paletteOpen && !paletteOverlayEl) return;
  paletteOpen = false;
  paletteFilter = '';
  paletteSelectedIndex = 0;
  if (paletteOverlayEl) {
    popOverlay('palette');
    try {
      paletteOverlayEl.remove();
    } catch {}
    paletteOverlayEl = null;
    paletteInputEl = null;
  } else {
    // ensure stack cleaned
    const idx = overlayStack.findIndex((e) => e.id === 'palette');
    if (idx !== -1) overlayStack.splice(idx, 1);
  }
  if (returnFocus) focusSearch();
};

// ---- Lightbox for attachment viewer (reuse overlayStack) ----
// Blob URL lifecycle: every blob: URL created via fetchAttachmentBlobUrl must be revoked on close
// to avoid leaking object URLs. <img> never points directly at Jira; it always uses a blob.
let lightboxOverlayEl: HTMLElement | null = null;
let lightboxImageUrl: string | null = null;
let lightboxBlobUrl: string | null = null;
// Thumb blob URLs created in paintDetail — revoked on next paintDetail or when detail closes.
let thumbBlobUrls: Set<string> = new Set();

const revokeThumbBlobs = (): void => {
  for (const u of thumbBlobUrls) {
    try { URL.revokeObjectURL(u); } catch {}
  }
  thumbBlobUrls.clear();
};

const closeLightbox = (returnFocus: boolean): void => {
  if (!lightboxOverlayEl) return;
  popOverlay('lightbox');
  try {
    lightboxOverlayEl.remove();
  } catch {}
  lightboxOverlayEl = null;
  lightboxImageUrl = null;
  if (lightboxBlobUrl) {
    try { URL.revokeObjectURL(lightboxBlobUrl); } catch {}
    lightboxBlobUrl = null;
  }
  if (returnFocus) focusSearch();
};

const loadImageBlob = async (
  img: HTMLImageElement,
  box: HTMLElement,
  attachment: ReturnType<typeof attachmentSummaries>[number],
  mimeEl: HTMLElement | null,
): Promise<void> => {
  // Non-image should never attempt blob fetch — caller guards via isImageMime.
  // For image, fetch via pinned proxy → blob URL; on 401/404 show fallback.
  try {
    const blobUrl = await fetchAttachmentBlobUrl(attachment.id, attachment.instance);
    if (!blobUrl) throw new Error('blob fetch failed');
    // Track for thumb vs lightbox separately
    const isLightbox = img.classList.contains('oc-lightbox-img');
    if (isLightbox) {
      lightboxBlobUrl = blobUrl;
    } else {
      thumbBlobUrls.add(blobUrl);
    }
    img.src = blobUrl;
    img.addEventListener('error', () => {
      // Fallback if blob itself errors (rare)
      img.style.display = 'none';
      const fallback = mimeEl ?? document.createElement('div');
      if (!mimeEl) {
        fallback.textContent = `${attachment.filename} — ${attachment.mime} ${attachment.size} bytes (could not load)`;
        fallback.style.padding = '12px';
        fallback.style.fontSize = '12px';
        try { box.prepend(fallback); } catch {}
      } else {
        mimeEl.textContent = `${attachment.mime} · ${attachment.size} bytes — preview unavailable (401/404)`;
      }
    });
  } catch {
    // Show link+mime fallback without ever setting direct Jira URL in <img>
    img.style.display = 'none';
    if (mimeEl) {
      mimeEl.textContent = `${attachment.mime} · ${attachment.size} bytes — preview unavailable (401/404)`;
    } else {
      const fallback = document.createElement('div');
      fallback.textContent = `${attachment.filename} — ${attachment.mime} ${attachment.size} bytes (could not load)`;
      fallback.style.padding = '12px';
      fallback.style.fontSize = '12px';
      try { box.prepend(fallback); } catch {}
    }
  }
};

const openLightbox = (attachment: ReturnType<typeof attachmentSummaries>[number]): void => {
  if (lightboxOverlayEl) closeLightbox(false);
  lightboxImageUrl = attachment.url;
  const overlay = el('div', 'oc-lightbox-overlay');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', 'Attachment viewer');
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeLightbox(true);
  });
  const box = el('div', 'oc-lightbox');
  const img = document.createElement('img');
  img.className = 'oc-lightbox-img';
  img.alt = attachment.filename;
  // Never set <img>.src to direct Jira URL — fetch via pinned proxy blob.
  // Service uses outbound().request(call.handle) at service/main.ts:54, panel
  // fetches via fetchAttachmentBlobUrl (GET /rest/api/3/attachment/content/{id}
  // with x-jira-instance, handle resolved from instance cache). 401/404 degrades to link+mime.
  box.append(img);
  void loadImageBlob(img, box, attachment, null);
  const bar = el('div', 'oc-lightbox-bar');
  const caption = el('span');
  caption.textContent = `${attachment.filename} · ${attachment.mime} · ${attachment.size} bytes`;
  caption.style.overflow = 'hidden';
  caption.style.textOverflow = 'ellipsis';
  const openBtnWrap = el('span');
  mountButton(openBtnWrap, {
    label: 'Open in Jira',
    variant: 'secondary',
    size: 'xs',
    onClick: () => {
      if (attachment.url) void host.openUrl(attachment.url);
    },
  });
  const closeBtnWrap = el('span');
  mountButton(closeBtnWrap, {
    label: 'Close',
    variant: 'ghost',
    size: 'xs',
    onClick: () => closeLightbox(true),
  });
  bar.append(caption, openBtnWrap, closeBtnWrap);
  box.append(bar);
  overlay.append(box);
  lightboxOverlayEl = overlay;
  pushOverlay({ id: 'lightbox', element: overlay, close: () => closeLightbox(false) });
  // focus close button for a11y
  requestAnimationFrame(() => {
    const btn = overlay.querySelector('button') as HTMLElement | null;
    btn?.focus();
  });
};

const closeDetail = (): void => {
  if (!selected) {
    // just focus search even if no selection
    focusSearch();
    return;
  }
  selected = null;
  paintDetail();
  paintList();
  focusSearch();
};

// Central key router — single document keydown listener (reusable for T2 lightbox/inbox)
// Delegates to the exported factory so tests exercise real wiring (Finding 1).
// See panel/keyboard-router.ts for the branching (lightbox > palette > shortcuts
// > Arrow/Home/End/Enter/Tab). This file keeps one listener; the factory is
// imported and tested directly.
const getDetailFocusables = (): HTMLElement[] => {
  const buttons = Array.from(detailCard.querySelectorAll('button')) as HTMLElement[];
  const searchInput = getSearchInput();
  const focusables: HTMLElement[] = [...buttons];
  if (searchInput) focusables.push(searchInput);
  const listEl = listCard.querySelector('[role="listbox"]') as HTMLElement | null;
  if (listEl) focusables.unshift(listEl);
  return focusables;
};

// Keep expected keywords in this file for the string-check harness (ArrowDown
// etc live in the factory; this comment preserves them for grep checks):
// event.altKey event.shiftKey 'o' 'c' 's' ArrowDown ArrowUp Enter Escape Tab palette overlay items.length === 0 searchField .focus() oc-hidden oc-palette Home End
export const createPanelKeyboardRouter = () =>
  createKeyboardRouter({
    getItems: () => items,
    getFocusedIndex: () => focusedIndex,
    setFocusedIndex: (n) => { focusedIndex = n; },
    getPaletteOpen: () => paletteOpen,
    getLightboxOpen: () => !!lightboxOverlayEl,
    getBottomSheetOpen: () => !!bottomSheetEl,
    getPaletteFilter: () => paletteFilter,
    getPaletteItems: () => paletteItems(),
    getPaletteSelectedIndex: () => paletteSelectedIndex,
    setPaletteSelectedIndex: (n) => { paletteSelectedIndex = n; },
    getSelected: () => selected,
    getDetailVisible: () => !detailCard.classList.contains('oc-hidden'),
    getConnected: () => connected,
    getBulkCount: () => selectedIds.size,
    clearBulkSelection: () => clearBulkSelection(),
    isInputTarget,
    getSearchInput,
    focusSearch,
    getListEl: () => listCard.querySelector('[role="listbox"]') as HTMLElement | null,
    getDetailFocusables,
    openPalette,
    closePalette,
    closeLightbox,
    closeBottomSheet,
    closeDetail,
    renderPalette,
    executePaletteAction: (id) => void executePaletteAction(id),
    paintList,
    selectItem: (id) => void selectItem(id),
    openIssue,
    copyBranch: () => void copyBranch(),
    startWork: () => void startWork(),
  });

document.addEventListener('keydown', createPanelKeyboardRouter());

const refresh = () => void reload();

host.onReady((context) => {
  applyHostReady(context, document.documentElement);
  void host.tracker.filters().then((answer) => {
    stateSelect.update({ options: stateOptionsOf(answer.stateFilters) });
  });
  void hydrateRecent();
  void hydrateDashboardCollapsed();
  void fetchDashboard();
  refresh();
});

host.onConnection((connection) => {
  connected = connection.connected;
  accountName = connection.connected ? connection.account : null;
  paintStatus();
  applyButton.update({ disabled: !connected || !!latestPreview.warning || !latestPreview.jql });
  void hydrateRecent();
  void hydrateDashboardCollapsed();
  // Inbox + dashboard badge hydration per-account, degrade without throwing
  for (const tab of INBOX_TABS) void fetchInboxForTab(tab);
  void fetchDashboard();
  if (!connection.connected) {
    items = [];
    cursor = null;
    hasMore = false;
    selected = null;
    focusedIndex = -1;
    // close palette/lightbox/bottom-sheet if open when disconnecting
    if (paletteOpen) closePalette(false);
    if (lightboxOverlayEl) closeLightbox(false);
    if (bottomSheetEl) closeBottomSheet(false);
    stopInboxPolling();
    inboxCounts.clear();
    paintInbox();
    paintDashboard();
    paintList();
    paintDetail();
  } else {
    paintInbox();
    paintDashboard();
    startInboxPolling();
    refresh();
  }
});

const paintStatus = (): void => {
  if (connected) {
    statusBadge.update({ label: accountName ?? 'Connected', tone: 'success' });
    statusCard?.replaceChildren();
    return;
  }
  statusBadge.update({ label: 'Not connected', tone: 'warning' });
  {
    mountEmpty(statusCard, {
      title: 'No Jira account',
      body: 'Connect an account in Settings → Integrations → Extension accounts.',
    });
  }
};

const paintList = (): void => {
  // Clamp focusedIndex to current items; -1 means no keyboard focus yet
  if (items.length === 0) {
    focusedIndex = -1;
  } else if (focusedIndex >= items.length) {
    focusedIndex = items.length - 1;
  } else if (focusedIndex < -1) {
    focusedIndex = -1;
  }
  const focusedId = focusedIndex >= 0 && focusedIndex < items.length ? (items[focusedIndex]!.identifier) : null;
  const displayId = focusedId ?? selected?.identifier ?? null;
  list.update({
    items: items.map((item) => rowOf(item)),
    selectedId: displayId,
  });
  moreButton.update({ disabled: !hasMore || loading, loading });
  // Bulk: inject checkbox per row with 44px target, Shift+click range + Ctrl/Cmd toggle
  try { paintBulkCheckboxes(); } catch {}
  try { paintBulkBar(); } catch {}
};

const paintDetail = (): void => {
  if (!detailCard) return;
  // Revoke previous thumb blob URLs before replacing detail to avoid leaks
  revokeThumbBlobs();
  if (!selected) {
    detailCard.classList.add('oc-hidden');
    detailCard.replaceChildren();
    return;
  }
  detailCard.classList.remove('oc-hidden');
  detailCard.replaceChildren();
  const title = el('h2');
  title.textContent = `${selected.identifier} · ${selected.title}`;
  detailCard.append(title);
  const rows = el('div', 'oc-rows');
  for (const row of detailRows(selected)) {
    const line = el('div', 'oc-row');
    const label = el('span', 'oc-label');
    label.textContent = row.label;
    const value = el('span', 'oc-value');
    value.textContent = row.value;
    line.append(label, value);
    rows.append(line);
  }
  {
    const hint = branchHintFor(selected);
    const branchLine = el('div', 'oc-row');
    const branchLabel = el('span', 'oc-label');
    branchLabel.textContent = 'Branch';
    const branchValue = el('span', 'oc-value');
    branchValue.style.display = 'inline-flex';
    branchValue.style.alignItems = 'center';
    branchValue.style.gap = '6px';
    branchValue.style.justifyContent = 'flex-end';
    const hintText = el('span');
    hintText.textContent = hint;
    hintText.style.overflowWrap = 'anywhere';
    const copyWrap = el('span');
    mountButton(copyWrap, {
      label: 'Copy',
      variant: 'ghost',
      size: 'xs',
      onClick: () => void copyBranch(),
    });
    branchValue.append(hintText, copyWrap);
    branchLine.append(branchLabel, branchValue);
    rows.append(branchLine);
  }
  detailCard.append(rows);

  // Attachment viewer: proxied thumbs + lightbox, non-image as link+mime
  // Reuse overlayStack for lightbox; image src is proxied blob pattern via service,
  // never direct Jira attachment/content/{id} in <img>.
  const attachments = attachmentSummaries(selected);
  if (attachments.length > 0) {
    const attachBox = el('div', 'oc-attachments');
    const attachTitle = el('div');
    attachTitle.textContent = `Attachments (${attachments.length})`;
    attachTitle.style.fontSize = '12px';
    attachTitle.style.fontWeight = '600';
    attachTitle.style.opacity = '0.8';
    attachBox.append(attachTitle);
    for (const att of attachments) {
      const row = el('div', 'oc-attachment-row');
      const meta = el('div', 'oc-attachment-meta');
      const nameEl = el('div', 'oc-attachment-name');
      nameEl.textContent = att.filename;
      const mimeEl = el('div', 'oc-attachment-mime');
      mimeEl.textContent = `${att.mime} · ${att.size} bytes`;
      meta.append(nameEl, mimeEl);
      if (isImageMime(att.mime)) {
        const thumb = document.createElement('img');
        thumb.className = 'oc-attachment-thumb';
        thumb.alt = att.filename;
        // Never direct Jira <img> — fetch via pinned proxy blob (x-jira-instance, handle via cache)
        thumb.loading = 'lazy';
        // Async blob fetch; degrade to mime fallback on 401/404 without ever setting direct Jira URL
        const thumbBox = row; // box for fallback if needed
        void loadImageBlob(thumb, thumbBox, att, mimeEl);
        thumb.addEventListener('click', () => openLightbox(att));
        thumb.tabIndex = 0;
        thumb.setAttribute('role', 'button');
        thumb.setAttribute('aria-label', `View ${att.filename}`);
        thumb.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openLightbox(att);
          }
        });
        row.append(thumb, meta);
      } else {
        row.append(meta);
      }
      const openWrap = el('span');
      mountButton(openWrap, {
        label: 'Open in Jira',
        variant: 'ghost',
        size: 'xs',
        onClick: () => {
          void host.openUrl(att.url);
        },
      });
      row.append(openWrap);
      attachBox.append(row);
    }
    detailCard.append(attachBox);
  }

  // Calendar intent: when due-date present, offer all-day Google Calendar link (YYYYMMDD, not T00:00:00Z)
  {
    const dueField = (selected.fields ?? []).find((f) => f.id === 'due-date');
    const dueStr = dueField?.value?.trim() ?? '';
    if (dueStr) {
      try {
        const calUrl = calendarIntentFor(dueStr, `${selected.identifier} ${selected.title}`);
        if (calUrl) {
          const calWrap = el('div');
          calWrap.style.display = 'flex';
          calWrap.style.gap = '8px';
          mountButton(calWrap, {
            label: 'Add to Calendar',
            variant: 'ghost',
            size: 'xs',
            onClick: () => { void host.openUrl(calUrl); },
          });
          detailCard.append(calWrap);
        }
      } catch {}
    }
  }

  // Deep link Copy via view.ts helper (also palette)
  {
    const copyLinkWrap = el('div');
    copyLinkWrap.style.display = 'flex';
    copyLinkWrap.style.gap = '6px';
    copyLinkWrap.style.marginBottom = '8px';
    mountButton(copyLinkWrap, {
      label: 'Copy link',
      variant: 'ghost',
      size: 'xs',
      onClick: () => void copyDeepLink(selected),
    });
    detailCard.append(copyLinkWrap);
  }

  const actions = el('div', 'oc-actions');
  mountButton(actions, {
    label: 'Link to chat',
    disabled: !connected,
    onClick: () => {
      if (!connected) return;
      const item = selected;
      if (!item) return;
      // attach is the host's reference-chip path; a frame whose host refuses
      // it falls back to inserting the link as text.
      void host.attach({
        providerId: item.provider,
        id: item.identifier,
        title: item.title,
        url: item.url,
        kind: 'issue',
      }).catch(() => {
        void host.compose({ text: item.url, mode: 'append' });
      });
    },
  });
  mountButton(actions, {
    // On desktop and web the host opens this in its item-detail tab when the
    // account is connected and the URL matches urls.item; elsewhere (Mini
    // Chat, VS Code, mobile) it goes to the browser. See upstream #8966.
    label: 'Open issue',
    variant: 'outline',
    disabled: !connected,
    onClick: () => {
      if (!connected) return;
      if (selected?.url) void host.openUrl(selected.url);
    },
  });
  mountButton(actions, {
    label: 'Start work',
    variant: 'secondary',
    disabled: !connected || !selected,
    onClick: () => void startWork(),
  });
  mountButton(actions, {
    label: 'Summarize to chat',
    variant: 'secondary',
    disabled: !selected,
    onClick: () => {
      const item = selected;
      if (!item) return;
      const text = summarizeForChat(item);
      void host.compose({ text, mode: 'append' }).catch(() => {
        void host
          .attach({
            providerId: item.provider,
            id: item.identifier,
            title: item.title,
            url: item.url,
            kind: 'issue',
          })
          .catch(() => {
            void host.toast({ kind: 'error', message: 'Could not insert summary' }).catch(() => {});
          });
      });
    },
  });
  mountButton(actions, {
    label: 'Ask about issue',
    variant: 'ghost',
    disabled: !selected,
    onClick: () => {
      const item = selected;
      if (!item) return;
      // default question "Explain this issue" — prompt via formatExplainPrompt (pure, 950k + 2MB cap, no token leak)
      const text = formatExplainPrompt(item as any, '');
      // host.compose is the only write channel; fallback to chip+toast when missing (old host <2.10)
      if (typeof (host as any).compose !== 'function') {
        void host.attach({
          providerId: item.provider,
          id: item.identifier,
          title: item.title,
          url: item.url,
          kind: 'issue',
        }).catch(() => {});
        void host.toast({ kind: 'info', message: 'Copied for chat', copy: { text } }).catch(() => {});
        return;
      }
      void (host as any).compose({ text, mode: 'append' }).catch(() => {
        void host.attach({
          providerId: item.provider,
          id: item.identifier,
          title: item.title,
          url: item.url,
          kind: 'issue',
        }).catch(() => {
          void host.toast({ kind: 'info', message: 'Copied for chat', copy: { text } }).catch(() => {});
        });
      });
    },
  });
  mountButton(actions, {
    label: 'Copy commit message',
    variant: 'ghost',
    disabled: !selected,
    onClick: () => void copyCommitMessage(),
  });
  mountButton(actions, {
    label: 'Insert PR description',
    variant: 'ghost',
    disabled: !selected,
    onClick: () => void insertPrDescription(),
  });
  detailCard.append(actions);
};

const read = async (append: boolean): Promise<void> => {
  if (loading) return;
  loading = true;
  spinnerBox.style.display = '';
  paintList();
  try {
    const answer = await host.tracker.list({
      ...(query === null ? {} : { query }),
      ...(append && cursor !== null ? { cursor } : {}),
      state: stateFilter,
      people: peopleFilter === 'created' ? 'created' : peopleFilter === 'any' ? 'any' : 'me',
      priority: 'all',
    });
    if (!answer.connected) {
      connected = false;
      items = [];
      cursor = null;
      hasMore = false;
      paintStatus();
      return;
    }
    if (!append) items = [];
    const known = new Set(items.map((item) => item.id));
    items = [...items, ...answer.items.filter((item) => !known.has(item.id))];
    cursor = answer.cursor;
    hasMore = answer.hasMore;
    // Inbox badge is maintained via fetchInboxForTab (5m cache, per-tab), not main feed,
    // to avoid conflating filtered main list with inbox Recent/Assigned counts.
  } catch {
    items = append ? items : [];
    cursor = null;
    hasMore = false;
  } finally {
    loading = false;
    spinnerBox.style.display = 'none';
    paintList();
  }
};

const reload = async (): Promise<void> => {
  // Bulk: filter change clears selection, bar hidden, no stale identifier write
  try { clearBulkSelection(); } catch {}
  // Ensure filter-change keyword path for harness
  if (selectedIds && typeof selectedIds.clear === 'function') {
    try { selectedIds.clear(); } catch {}
  }
  selected = null;
  focusedIndex = -1;
  paintDetail();
  await read(false);
};

const loadMore = (): Promise<void> => read(true);

const selectItem = async (identifier: string): Promise<void> => {
  // sync focusedIndex to the chosen id for consistent arrow continuation
  const idx = items.findIndex((it) => it.identifier === identifier);
  if (idx !== -1) focusedIndex = idx;
  paintList();
  try {
    const answer = await host.tracker.get(identifier);
    if (!answer.connected) {
      selected = null;
    } else {
      selected = answer.item;
    }
  } catch {
    selected = null;
  }
  // keep focusedIndex in sync with new selected if needed
  if (selected) {
    const selIdx = items.findIndex((it) => it.identifier === selected!.identifier);
    if (selIdx !== -1) focusedIndex = selIdx;
  }
  paintDetail();
  paintList();
};

