import type { TrackerProviderMethod } from '@openchamber/sdk';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { startFakeJira, type FakeJira } from './fixtures/fake-jira.ts';
import {
  callFactory,
  readOf,
  startProxy,
  startService,
  type CallOptions,
  type Grant,
  type RunningService,
} from './helpers/service-harness.ts';
import { itemRowsOf } from '../service/jira-items.ts';

// #6: sprint, story points, due date, components and fix version travel as
// item rows, identical between the board list and the detail for one
// revision. A field the issue does not have is left out, never sent empty.

const ACCOUNT = { id: 'acc-1', login: 'mona@example.com' };
const LIST = { state: 'open', people: 'any', priority: 'all', containerId: null } as const;
const IDS = { epicLink: 'customfield_10014', sprint: 'customfield_10020', estimate: 'customfield_10016' };

let jira: FakeJira;
let running: RunningService;
let proxy: ReturnType<typeof startProxy>;
let call: <M extends TrackerProviderMethod>(method: M, options: CallOptions<M>) => Promise<any>;
const handles = new Map<string, Grant>();

beforeAll(async () => {
  jira = await startFakeJira();
  proxy = startProxy(handles);
  running = await startService(`http://127.0.0.1:${proxy.port}`);
  call = callFactory(running, handles, { origin: jira.origin, email: jira.email });
});

afterAll(async () => {
  running?.child.kill();
  proxy?.stop();
  await jira?.close();
});

describe('#6 item rows', () => {
  test('shows the discovered and standard fields as rows in the detail', async () => {
    const { item } = readOf('items.get', await call('items.get', {
      token: 'jira-token', account: ACCOUNT, input: { id: 'PROJ-1' },
    }));
    expect(item?.fields).toEqual([
      { id: 'sprint', label: 'Sprint', value: 'Sprint 4' },
      { id: 'story-points', label: 'Story points', value: '3' },
      { id: 'due-date', label: 'Due date', value: '2026-12-24' },
      { id: 'components', label: 'Components', value: 'UI, Auth' },
      { id: 'fix-version', label: 'Fix version', value: '1.2.0' },
    ]);
  });

  test('carries the same rows in the board list', async () => {
    const { items } = readOf('items.list', await call('items.list', {
      token: 'jira-token', account: ACCOUNT, input: LIST,
    }));
    const proj1 = items.find((entry) => entry.identifier === 'PROJ-1');
    expect(proj1?.fields).toEqual([
      { id: 'sprint', label: 'Sprint', value: 'Sprint 4' },
      { id: 'story-points', label: 'Story points', value: '3' },
      { id: 'due-date', label: 'Due date', value: '2026-12-24' },
      { id: 'components', label: 'Components', value: 'UI, Auth' },
      { id: 'fix-version', label: 'Fix version', value: '1.2.0' },
    ]);
    // The list asked Jira for the row fields with the search.
    const search = [...jira.requests].reverse().find((request) => request.path === '/rest/api/3/search/jql');
    expect(search?.query.fields).toContain('customfield_10020');
    expect(search?.query.fields).toContain('fixVersions');
  });

  test('an issue without the fields carries no rows key at all', async () => {
    const { item } = readOf('items.get', await call('items.get', {
      token: 'jira-token', account: ACCOUNT, input: { id: 'PROJ-2' },
    }));
    expect(item && item.fields).toBeUndefined();
  });

  test('a state change answers the item with the same rows', async () => {
    const { item } = readOf('items.updateState', await call('items.updateState', {
      token: 'jira-token', account: ACCOUNT, input: { id: 'PROJ-1', stateId: '5' },
    }));
    expect(item?.fields?.map((row: { id: string }) => row.id)).toEqual(['sprint', 'story-points', 'due-date', 'components', 'fix-version']);
  });
});

describe('itemRowsOf', () => {
  test('leaves a field out when the site does not have it', () => {
    const issue = { fields: { duedate: '2026-12-24' } } as never;
    expect(itemRowsOf(issue, { epicLink: null, sprint: null, estimate: null })).toEqual([
      { id: 'due-date', label: 'Due date', value: '2026-12-24' },
    ]);
  });

  test('leaves a field out when the issue does not have it', () => {
    const issue = { fields: { [IDS.sprint]: [{ id: '1', name: 'Sprint 4' }] } } as never;
    const rows = itemRowsOf(issue, IDS);
    expect(rows).toEqual([{ id: 'sprint', label: 'Sprint', value: 'Sprint 4' }]);
  });

  test('accepts a number or a string for story points', () => {
    const number = itemRowsOf({ fields: { [IDS.estimate]: 5 } } as never, IDS);
    const text = itemRowsOf({ fields: { [IDS.estimate]: '8' } } as never, IDS);
    expect(number).toEqual([{ id: 'story-points', label: 'Story points', value: '5' }]);
    expect(text).toEqual([{ id: 'story-points', label: 'Story points', value: '8' }]);
  });

  test('never sends an empty value', () => {
    const rows = itemRowsOf({
      fields: { duedate: '   ', components: [], fixVersions: [{ name: ' ' }] },
    } as never, IDS);
    expect(rows).toEqual([]);
  });
});
