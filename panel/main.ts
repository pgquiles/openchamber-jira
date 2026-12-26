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

import { PEOPLE_OPTIONS, detailRows, rowOf, stateOptionsOf } from './view.ts';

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

const statusCard = document.createElement('div');
const listCard = document.createElement('div');
const detailCard = document.createElement('div');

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
const searchField = mountSearchField(filters, {
  value: search,
  placeholder: 'Search summary or key',
  onChange: (value) => {
    search = value;
    query = value.trim() === '' ? null : value.trim();
    void reload();
  },
});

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

const moreButton = mountButton(shell, { label: 'Show more', variant: 'outline', onClick: () => void loadMore() });
moreButton.update({ disabled: true });

detailCard.className = 'oc-detail';
detailCard.classList.add('oc-hidden');
shell.append(detailCard);

const refresh = () => void reload();

host.onReady((context) => {
  applyHostReady(context, document.documentElement);
  void host.tracker.filters().then((answer) => {
    stateSelect.update({ options: stateOptionsOf(answer.stateFilters) });
  });
  refresh();
});

host.onConnection((connection) => {
  connected = connection.connected;
  accountName = connection.connected ? connection.account : null;
  paintStatus();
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
  detailCard.append(rows);
  const actions = el('div', 'oc-actions');
  mountButton(actions, {
    label: 'Link to chat',
    onClick: () => {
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
    // host.openUrl takes the chat link's route: the Tracker's detail view
    // beside the chat when the host opens item links in the app (the default),
    // the Jira site otherwise. One action covers both.
    label: 'Open',
    variant: 'outline',
    onClick: () => {
      const item = selected;
      if (!item?.url) return;
      void host.openUrl(item.url).catch(() => {});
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

