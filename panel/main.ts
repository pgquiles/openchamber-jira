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
  branchHintFor,
  createPreviewCache,
  dedupeRecent,
  detectKeys,
  KEY_RE,
  PEOPLE_OPTIONS,
  detailRows,
  PRESET_DEFS,
  presetToFilters,
  recentKey,
  rowOf,
  shouldStoreRecent,
  stateOptionsOf,
  summarizeForChat,
} from './view.ts';
import { previewJql } from './jql-assist.ts';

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
  if (selected?.url) void host.openUrl(selected.url);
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
  .oc-detail .oc-actions { display: flex; gap: 8px; }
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
`;
document.head.append(style);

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
      const cleaned = (stored as unknown[]).filter((v): v is string => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= 100).slice(0, 3);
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
    query = value.trim() === '' ? null : value.trim();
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

document.addEventListener('keydown', (event) => {
  // Shortcuts: Ctrl/Cmd+Shift+O (open issue), Ctrl/Cmd+Shift+C (copy branch), Ctrl/Cmd+Shift+S (start work)
  // Guarded to detail-visible only; Shift+O/C/S do not clash with Ctrl/Cmd+K B.
  if (event.altKey) return;
  const mod = event.ctrlKey || event.metaKey;
  if (!mod || !event.shiftKey) return;
  if (!selected || detailCard.classList.contains('oc-hidden')) return;
  const key = event.key.toLowerCase();
  if (key === 'o') {
    if (!connected || !selected.url) return;
    event.preventDefault();
    openIssue();
  } else if (key === 'c') {
    event.preventDefault();
    void copyBranch();
  } else if (key === 's') {
    if (!connected || !selected) return;
    event.preventDefault();
    void startWork();
  }
});

const refresh = () => void reload();

host.onReady((context) => {
  applyHostReady(context, document.documentElement);
  void host.tracker.filters().then((answer) => {
    stateSelect.update({ options: stateOptionsOf(answer.stateFilters) });
  });
  void hydrateRecent();
  refresh();
});

host.onConnection((connection) => {
  connected = connection.connected;
  accountName = connection.connected ? connection.account : null;
  paintStatus();
  applyButton.update({ disabled: !connected || !!latestPreview.warning || !latestPreview.jql });
  void hydrateRecent();
  if (!connection.connected) {
    items = [];
    cursor = null;
    hasMore = false;
    selected = null;
    paintList();
    paintDetail();
  } else {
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
  list.update({
    items: items.map((item) => rowOf(item)),
    selectedId: selected?.identifier ?? null,
  });
  moreButton.update({ disabled: !hasMore || loading, loading });
};

const paintDetail = (): void => {
  if (!detailCard) return;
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
  selected = null;
  paintDetail();
  await read(false);
};

const loadMore = (): Promise<void> => read(true);

const selectItem = async (identifier: string): Promise<void> => {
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
  paintDetail();
  paintList();
};

