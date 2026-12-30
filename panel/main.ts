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
  filterPaletteItems,
  KEY_RE,
  nextFocusedIndex,
  paletteItems,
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
  .oc-palette-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.2); z-index: 90; display: flex; align-items: flex-start; justify-content: center; padding-top: 72px; }
  .oc-palette { background: var(--oc-surface, #fff); border: 1px solid var(--oc-border, #ddd); border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,0.15); width: 360px; max-height: 360px; overflow: hidden; display: flex; flex-direction: column; }
  .oc-palette-input { padding: 8px 12px; border: none; border-bottom: 1px solid var(--oc-border, #ddd); font-size: 13px; outline: none; }
  .oc-palette-list { overflow-y: auto; padding: 4px; display: flex; flex-direction: column; gap: 2px; }
  .oc-palette-row { padding: 6px 8px; border-radius: 4px; cursor: pointer; font-size: 12px; display: flex; justify-content: space-between; align-items: center; }
  .oc-palette-row:hover { background: var(--oc-hover, #f2f2f2); }
  .oc-palette-row.oc-palette-selected { background: var(--oc-hover, #f2f2f2); font-weight: 600; }
  .oc-palette-empty { padding: 8px; font-size: 12px; opacity: 0.6; text-align: center; }
  .oc-palette-hint { padding: 4px 8px; font-size: 11px; opacity: 0.6; }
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
  input.addEventListener('keydown', (e) => {
    // Allow palette input to handle Enter/Esc/Arrow without bubbling to document handler twice
    // But we let document handler also handle; stopPropagation to avoid double handling of '/' and Tab
    if (e.key === 'Escape' || e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === 'Tab') {
      // let document handler manage navigation; prevent input default where needed
      // but we handle Tab trap specially
    }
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
document.addEventListener('keydown', (event) => {
  // Preserve altKey guard so Ctrl/Cmd+Shift+O/C/S unchanged and no collision
  if (event.altKey) return;

  // 1) Palette-open handling (highest priority, must trap focus)
  if (paletteOpen) {
    const filtered = getPaletteFiltered();
    if (event.key === 'Escape') {
      event.preventDefault();
      closePalette(true);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (filtered.length === 0) return;
      paletteSelectedIndex = Math.min(filtered.length - 1, paletteSelectedIndex + 1);
      renderPalette();
      // focus selected row for a11y
      const sel = paletteOverlayEl?.querySelector('.oc-palette-selected') as HTMLElement | null;
      sel?.focus();
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (filtered.length === 0) return;
      paletteSelectedIndex = Math.max(0, paletteSelectedIndex - 1);
      renderPalette();
      const sel = paletteOverlayEl?.querySelector('.oc-palette-selected') as HTMLElement | null;
      sel?.focus();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const chosen = filtered[paletteSelectedIndex];
      if (chosen) void executePaletteAction(chosen.id);
      return;
    }
    if (event.key === 'Tab') {
      // Cycle through palette rows -> search field
      // If palette has rows, Tab cycles within palette then to search
      event.preventDefault();
      if (filtered.length === 0) {
        closePalette(true);
        return;
      }
      // Simple: Tab advances palette selection, Shift+Tab reverses
      if (event.shiftKey) {
        paletteSelectedIndex = paletteSelectedIndex <= 0 ? filtered.length - 1 : paletteSelectedIndex - 1;
      } else {
        paletteSelectedIndex = paletteSelectedIndex >= filtered.length - 1 ? 0 : paletteSelectedIndex + 1;
      }
      renderPalette();
      const sel = paletteOverlayEl?.querySelector('.oc-palette-selected') as HTMLElement | null;
      sel?.focus();
      return;
    }
    // For typing, let input handle it; do not close palette on other keys
    // But if user types printable char, palette filter updates via input event
    return;
  }

  // 2) Preserve Ctrl/Cmd+Shift+O/C/S shortcuts (must stay before general nav)
  // Guarded to detail-visible only; Shift+O/C/S do not clash with Ctrl/Cmd+K B.
  {
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.shiftKey) {
      if (selected && !detailCard.classList.contains('oc-hidden')) {
        const key = event.key.toLowerCase();
        if (key === 'o') {
          if (!connected || !selected.url) return;
          event.preventDefault();
          openIssue();
          return;
        } else if (key === 'c') {
          event.preventDefault();
          void copyBranch();
          return;
        } else if (key === 's') {
          if (!connected || !selected) return;
          event.preventDefault();
          void startWork();
          return;
        }
      }
      // If mod+shift but not handled (e.g. no detail), do not treat as nav — return
      // to avoid Arrow/Tab handling with modifiers
      return;
    }
  }

  // Helper: is target an input-like element?
  const target = event.target as HTMLElement | null;
  const isInput = isInputTarget(target);

  // 3) General palette trigger: "/" when not in input
  if (event.key === '/' && !isInput) {
    // Do not trigger when typing in search or other input
    event.preventDefault();
    openPalette();
    return;
  }

  // 4) Esc: hide palette/detail and return focus to searchField
  if (event.key === 'Escape' || event.key === 'Esc') {
    // If palette was open we already handled above; here handle detail/sample
    // Search field's own Escape (clear) is handled by SDK mountSearchField internally;
    // we only handle when not in palette
    if (paletteOpen) {
      event.preventDefault();
      closePalette(true);
      return;
    }
    // Close detail if visible, else just focus search
    if (selected && !detailCard.classList.contains('oc-hidden')) {
      event.preventDefault();
      closeDetail();
      return;
    }
    // Even when no detail, Esc should focus search and not leak to body
    if (!isInput) {
      event.preventDefault();
      focusSearch();
      return;
    }
    // When in input, let SDK clear first; we still ensure focus stays on input
    return;
  }

  // 5) Arrow navigation over items — only when not in input (allow list to handle itself when focused)
  // But we want ArrowUp/Down to update list.update({selectedId}) without fetching
  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !isInput) {
    if (items.length === 0) {
      // Must not trap focus or throw when items=[] or host.onConnection(false)
      return;
    }
    event.preventDefault();
    const dir = event.key === 'ArrowDown' ? 1 : -1;
    focusedIndex = nextFocusedIndex(focusedIndex, dir, items.length);
    // Update visual selection without fetching
    paintList();
    // Ensure list element is focusable for screen reader
    const listEl = listCard.querySelector('[role="listbox"]') as HTMLElement | null;
    listEl?.focus();
    return;
  }

  // Home/End also useful for accessibility (optional)
  if ((event.key === 'Home' || event.key === 'End') && !isInput) {
    if (items.length === 0) return;
    event.preventDefault();
    focusedIndex = event.key === 'Home' ? 0 : items.length - 1;
    paintList();
    const listEl = listCard.querySelector('[role="listbox"]') as HTMLElement | null;
    listEl?.focus();
    return;
  }

  // 6) Enter: peek selected focused item
  if (event.key === 'Enter' && !isInput) {
    if (focusedIndex >= 0 && focusedIndex < items.length) {
      const id = items[focusedIndex]!.identifier;
      event.preventDefault();
      void selectItem(id);
      return;
    }
    // If palette row focused, already handled? But when not in palette, Enter on list's activeId
    // SDK list already handles Enter via its own handler when focus is inside list; we leave it
    return;
  }

  // 7) Tab cycling: overlay→first button→search
  if (event.key === 'Tab' && !isInput) {
    // When detail visible, cycle between first button and search
    const detailVisible = !detailCard.classList.contains('oc-hidden');
    if (detailVisible) {
      const buttons = Array.from(detailCard.querySelectorAll('button')) as HTMLElement[];
      const searchInput = getSearchInput();
      const focusables: HTMLElement[] = [...buttons];
      if (searchInput) focusables.push(searchInput);
      // Also include list if it exists
      const listEl = listCard.querySelector('[role="listbox"]') as HTMLElement | null;
      if (listEl) focusables.unshift(listEl);
      if (focusables.length === 0) return;
      const active = document.activeElement as HTMLElement | null;
      let idx = focusables.findIndex((el) => el === active);
      // If focus not in our cycle, start at 0
      if (idx === -1) {
        event.preventDefault();
        focusables[0]!.focus();
        return;
      }
      event.preventDefault();
      if (event.shiftKey) {
        idx = idx <= 0 ? focusables.length - 1 : idx - 1;
      } else {
        idx = idx >= focusables.length - 1 ? 0 : idx + 1;
      }
      focusables[idx]!.focus();
      return;
    }
    // When no detail, Tab should go to search or list, not leak to body
    // Ensure at least focus stays within panel
    const searchInput = getSearchInput();
    if (searchInput && document.activeElement === document.body) {
      event.preventDefault();
      searchInput.focus();
      return;
    }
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
    focusedIndex = -1;
    // close palette if open when disconnecting
    if (paletteOpen) closePalette(false);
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

