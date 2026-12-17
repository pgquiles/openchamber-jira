// Pure helpers for the Jira rail panel: turning tracker answers into list
// rows and labels. No DOM here, so the contract tests can exercise them.

import type {
  GuestTrackerItem,
  GuestTrackerItemSummary,
} from '@openchamber/sdk';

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

/** The item detail as label/value pairs, for the panel's peek section. */
export const detailRows = (item: GuestTrackerItem): Array<{ label: string; value: string }> => {
  const rows: Array<{ label: string; value: string }> = [];
  const count = item.comments?.length ?? 0;
  rows.push({ label: 'State', value: item.state?.name ?? '—' });
  rows.push({ label: 'Priority', value: item.priority && item.priority !== 'none' ? item.priority : 'none' });
  rows.push({ label: 'Project', value: item.container?.name ?? '—' });
  rows.push({ label: 'Comments', value: count === 0 ? 'none' : String(count) });
  for (const field of item.fields ?? []) {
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
