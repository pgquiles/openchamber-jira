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

// #8: the account's saved filters as a picker scope. The filter's JQL never
// leaves Jira, which evaluates it under the account's own permissions; the
// extension only sends the numeric id and keeps the fixed filters on top.

const ACCOUNT = { id: 'acc-1', login: 'mona@example.com' };
const LIST = { state: 'open', people: 'any', priority: 'all', containerId: null } as const;

let jira: FakeJira;
let secondSite: FakeJira;
let running: RunningService;
let proxy: ReturnType<typeof startProxy>;
let call: <M extends TrackerProviderMethod>(method: M, options: CallOptions<M>) => Promise<unknown>;
const handles = new Map<string, Grant>();

beforeAll(async () => {
  jira = await startFakeJira();
  secondSite = await startFakeJira();
  jira.setFilters([{ id: '10001', name: 'My open work', keys: ['PROJ-1'] }]);
  secondSite.setFilters([{ id: '20002', name: 'Ops board', keys: ['OPS-1'] }]);
  proxy = startProxy(handles);
  running = await startService(`http://127.0.0.1:${proxy.port}`);
  call = callFactory(running, handles, { origin: jira.origin, email: jira.email });
});

afterAll(async () => {
  running?.child.kill();
  proxy?.stop();
  await Promise.all([jira?.close(), secondSite?.close()]);
});

const searches = (site: FakeJira) => site.requests.filter((request) => request.path === '/rest/api/3/search/jql');
const lastJql = (site: FakeJira) => [...site.requests].reverse()
  .find((request) => request.path === '/rest/api/3/search/jql')?.query.jql ?? '';

describe('#8 saved filters', () => {
  test('lists the account the handle reaches', async () => {
    const onA = readOf('filters.list', await call('filters.list', { token: 'jira-token', account: ACCOUNT }));
    const onB = readOf('filters.list', await call('filters.list', {
      token: 'jira-token', account: ACCOUNT, origin: secondSite.origin,
    }));
    expect(onA).toEqual({ filters: [{ id: '10001', name: 'My open work' }] });
    expect(onB).toEqual({ filters: [{ id: '20002', name: 'Ops board' }] });
    expect(jira.requests.some((request) => request.path === '/rest/api/3/filter/my')).toBe(true);
  });

  test('applies the chosen filter and keeps the fixed filters on top', async () => {
    const answer = readOf('items.list', await call('items.list', {
      token: 'jira-token', account: ACCOUNT, input: { ...LIST, savedFilter: '10001' },
    }));
    expect(answer.items.map((item) => item.identifier)).toEqual(['PROJ-1']);
    expect(lastJql(jira)).toBe('filter = "10001" AND statusCategory != Done ORDER BY updated DESC');
  });

  test('a chosen filter on one site never reads the other site', async () => {
    const before = searches(secondSite).length;
    const answer = readOf('items.list', await call('items.list', {
      token: 'jira-token', account: ACCOUNT, input: { ...LIST, savedFilter: '10001' },
    }));
    expect(answer.items.map((item) => item.identifier)).toEqual(['PROJ-1']);
    expect(searches(secondSite)).toHaveLength(before);
    expect(lastJql(jira)).toContain('filter = "10001"');
  });

  test('refuses a filter id that is not a bare number, without a search', async () => {
    const before = searches(jira).length;
    const refused = await call('items.list', {
      token: 'jira-token',
      account: ACCOUNT,
      input: { ...LIST, savedFilter: '10001" OR summary ~ "x' },
    });
    expect(refused).toMatchObject({ ok: false, error: { status: 400, code: 'INVALID' } });
    expect(refused.ok === false && refused.error.message).toContain('saved filter id');
    expect(searches(jira)).toHaveLength(before);
  });

  test('an empty filter list is a valid answer', async () => {
    jira.setFilters(null);
    const answer = readOf('filters.list', await call('filters.list', { token: 'jira-token', account: ACCOUNT }));
    expect(answer).toEqual({ filters: [] });
  });
});
