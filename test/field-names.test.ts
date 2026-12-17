import type { TrackerProviderMethod } from '@openchamber/sdk';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { startFakeJira, type FakeJira } from './fixtures/fake-jira.ts';
import {
  callFactory,
  startProxy,
  startService,
  type CallOptions,
  type Grant,
  type RunningService,
} from './helpers/service-harness.ts';

// #34: a renamed custom field keeps its fresh name in a transition failure.
// The exact-id search runs on every failure that names a custom field, and
// its answer wins over the field catalog.

const ACCOUNT = { id: 'acc-1', login: 'mona@example.com' };

let running: RunningService;
let proxy: ReturnType<typeof startProxy>;
let call: <M extends TrackerProviderMethod>(method: M, options: CallOptions<M>) => Promise<unknown>;
const handles = new Map<string, Grant>();

beforeAll(async () => {
  proxy = startProxy(handles);
  running = await startService(`http://127.0.0.1:${proxy.port}`);
  call = callFactory(running, handles, { origin: 'https://jira.example.test', email: 'mona@example.com' });
});

afterAll(() => {
  running?.child.kill();
  proxy?.stop();
});

const fieldSearches = (site: FakeJira) => site.requests.filter((request) => request.path === '/rest/api/3/field/search');
const fieldReads = (site: FakeJira) => site.requests.filter((request) => request.path === '/rest/api/3/field');

/** A transition that Jira refuses for a required field, on a fresh site. */
const refusedTransition = async (site: FakeJira) => {
  site.failNextTransition({ customfield_10046: 'Gate check is required.' });
  const refused = await call('items.updateState', {
    token: 'jira-token',
    account: ACCOUNT,
    origin: site.origin,
    input: { id: 'PROJ-1', stateId: '5' },
  });
  expect(refused).toMatchObject({ ok: false, error: { status: 400, code: 'JIRA_REJECTED' } });
  return refused.ok === false ? refused.error.message : '';
};

describe('#34 renamed fields', () => {
  test('prefers a fresh search name over the catalog name', async () => {
    const site = await startFakeJira();
    try {
      site.setSearchOnlyFields([{ id: 'customfield_10046', name: 'Gate check probe' }]);
      const message = await refusedTransition(site);
      expect(message).toBe('Jira answered 400: Gate check probe (customfield_10046): Gate check is required.');
      expect(fieldSearches(site).map((request) => request.query.query)).toEqual(['customfield_10046']);
    } finally {
      await site.close();
    }
  });

  test('searches every named custom field, then falls back to the catalog', async () => {
    const site = await startFakeJira();
    try {
      // The search knows nothing about the id; the catalog still says Gate check.
      site.setSearchOnlyFields(null);
      const message = await refusedTransition(site);
      expect(message).toBe('Jira answered 400: Gate check (customfield_10046): Gate check is required.');
      expect(fieldSearches(site).map((request) => request.query.query)).toEqual(['customfield_10046']);
    } finally {
      await site.close();
    }
  });

  test('names a field through search even when the catalog cannot be read', async () => {
    const site = await startFakeJira();
    try {
      site.setSearchOnlyFields([{ id: 'customfield_10046', name: 'Gate check probe' }]);
      site.failNextField(403, 'The field catalog is forbidden.');
      const message = await refusedTransition(site);
      expect(message).toBe('Jira answered 400: Gate check probe (customfield_10046): Gate check is required.');
      expect(fieldReads(site)).toHaveLength(1);
      expect(fieldSearches(site).map((request) => request.query.query)).toEqual(['customfield_10046']);
    } finally {
      await site.close();
    }
  });

  test('keeps the raw id when both the catalog and the search fail', async () => {
    const site = await startFakeJira();
    try {
      site.failNextField(403, 'The field catalog is forbidden.');
      site.failNextFieldSearch(500, 'The field search is down.');
      const message = await refusedTransition(site);
      expect(message).toBe('Jira answered 400: customfield_10046: Gate check is required.');
      expect(fieldReads(site)).toHaveLength(1);
      expect(fieldSearches(site)).toHaveLength(1);
    } finally {
      await site.close();
    }
  });

  test('reuses the searched name within the cache window', async () => {
    const site = await startFakeJira();
    try {
      site.setSearchOnlyFields([{ id: 'customfield_10046', name: 'Gate check probe' }]);
      const first = await refusedTransition(site);
      const second = await refusedTransition(site);
      expect(first).toBe(second);
      expect(fieldSearches(site)).toHaveLength(1);
    } finally {
      await site.close();
    }
  });
});
