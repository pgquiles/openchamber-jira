import { describe, expect, test } from 'bun:test';

import {
  isPhoneLayout,
  offlineQueueKey,
  PEOPLE_OPTIONS,
  ageOf,
  detailRows,
  paletteItems,
  rowOf,
  stateOptionsOf,
  stateTone,
} from '../panel/view.ts';
import type { GuestTrackerItem, GuestTrackerItemSummary } from '@openchamber/sdk';

// #16: the pure side of the rail panel — list rows, detail rows and labels.

const NOW = Date.parse('2026-12-17T12:00:00.000Z');
const summary = (overrides: Partial<GuestTrackerItemSummary> = {}): GuestTrackerItemSummary => ({
  provider: 'ext-jira-tracker',
  id: '10001',
  identifier: 'OCT-1',
  title: 'Login fails on Safari',
  url: 'https://example.test/browse/OCT-1',
  state: { id: '3', name: 'In Progress', category: 'in-progress' },
  priority: 'high',
  container: { id: 'OCT', key: 'OCT', name: 'OpenChamber Tracker' },
  updatedAt: '2026-12-17T11:00:00.000Z',
  ...overrides,
});

describe('#16 rail panel view', () => {
  test('colors the state badge by category', () => {
    expect(stateTone('done')).toBe('success');
    expect(stateTone('in-progress')).toBe('info');
    expect(stateTone('backlog')).toBe('warning');
    expect(stateTone('todo')).toBe('neutral');
    expect(stateTone(null)).toBe('neutral');
  });

  test('ages an update tersely', () => {
    expect(ageOf('2026-12-17T11:59:30.000Z', NOW)).toBe('now');
    expect(ageOf('2026-12-17T11:30:00.000Z', NOW)).toBe('30 m ago');
    expect(ageOf('2026-12-17T09:00:00.000Z', NOW)).toBe('3 h ago');
    expect(ageOf('2026-12-14T12:00:00.000Z', NOW)).toBe('3 d ago');
    expect(ageOf('2026-08-17T12:00:00.000Z', NOW)).toBe('4 mo ago');
    expect(ageOf(null, NOW)).toBe('');
    expect(ageOf('not a date', NOW)).toBe('');
  });

  test('builds a list row with key, context, age and state', () => {
    expect(rowOf(summary(), NOW)).toEqual({
      id: 'OCT-1',
      title: 'Login fails on Safari',
      subtitle: 'OpenChamber Tracker · high',
      leading: 'OCT-1',
      meta: '1 h ago',
      badge: { label: 'In Progress', tone: 'info' },
    });
    // No priority and no container keep the subtitle empty, not dotted.
    expect(rowOf(summary({ priority: 'none', container: null, state: null }), NOW)
      .subtitle).toBe('');
    expect(rowOf(summary({ priority: 'none', state: null }), NOW).badge.label).toBe('—');
  });

  test('lists the detail rows: state, priority, project, comments, then fields', () => {
    const item = {
      ...summary(),
      comments: [{ id: '1', body: 'first', createdAt: null, author: null }],
      fields: [{ id: 'sprint', label: 'Sprint', value: 'Sprint 4' }],
    } as GuestTrackerItem;
    expect(detailRows(item).map((row) => [row.label, row.value])).toEqual([
      ['State', 'In Progress'],
      ['Priority', 'high'],
      ['Project', 'OpenChamber Tracker'],
      ['Comments', '1'],
      ['Sprint', 'Sprint 4'],
    ]);
    expect(detailRows({ ...summary() } as GuestTrackerItem).find((row) => row.label === 'Comments')?.value).toBe('none');
  });

  test('offers the contract people filters, with no Watching', () => {
    expect(PEOPLE_OPTIONS.map((option) => option.id)).toEqual(['me', 'created', 'any']);
  });

  test('orders the declared state filters with Open first', () => {
    expect(stateOptionsOf(['all', 'open', 'done', 'todo'])).toEqual([
      { id: 'open', label: 'Open' },
      { id: 'all', label: 'All states' },
      { id: 'done', label: 'Done' },
      { id: 'todo', label: 'To do' },
    ]);
    expect(stateOptionsOf([])).toEqual([{ id: 'open', label: 'Open' }, { id: 'all', label: 'All states' }]);
  });

  test('paletteItems lists link/open/copy/start + presets', () => {
    expect(paletteItems().map((i) => i.id)).toEqual(expect.arrayContaining(['linkToChat', 'openIssue', 'copyBranch', 'startWork', 'preset:my-open']));
  });

  test('paletteItems labels match button labels and presets', () => {
    const map = new Map(paletteItems().map((i) => [i.id, i.label]));
    expect(map.get('linkToChat')).toBe('Link to chat');
    expect(map.get('openIssue')).toBe('Open issue');
    expect(map.get('copyBranch')).toBe('Copy');
    expect(map.get('startWork')).toBe('Start work');
    expect(map.get('summarizeToChat')).toBe('Summarize to chat');
    // presets
    expect(map.get('preset:my-open')).toBe('My open');
    expect(map.get('preset:in-progress')).toBe('In progress');
    expect(map.get('preset:my-bugs')).toBe('My bugs');
  });

  test('paletteItems actions are defined', () => {
    for (const item of paletteItems()) {
      expect(item.action).toBeTruthy();
      expect(typeof item.action).toBe('string');
    }
  });

  test('offlineQueueKey mirrors recentKey shape + isPhoneLayout is boolean', () => {
    expect(offlineQueueKey('alice')).toBe('jira:offline-queue:alice');
    expect(offlineQueueKey(null)).toBe('jira:offline-queue:anon');
    expect(offlineQueueKey('')).toBe('jira:offline-queue:anon');
    expect(typeof isPhoneLayout()).toBe('boolean');
  });
});
