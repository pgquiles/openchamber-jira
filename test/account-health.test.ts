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

// #3: a write refused for permission marks the account needs-attention; the
// report rides the next successful answer, because the tracker contract
// carries health beside data, never beside an error. A successful connect or
// write clears it. Jira publishes no expiry for a personal API token, so this
// covers permission, scope and policy — not expiry.

const ACCOUNT = { id: 'jira-account-1', login: 'mona@example.com' };
const OTHER_ACCOUNT = { id: 'jira-account-2', login: 'octo@example.com' };
const LIST = { state: 'open', people: 'any', priority: 'all', containerId: null } as const;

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

const moveDone = (account: { id: string; login: string } = ACCOUNT) => call('items.updateState', {
  token: 'jira-token', account, input: { id: 'PROJ-1', stateId: '5' },
});

describe('#3 account health', () => {
  test('reports ok when the account connects', async () => {
    const verified = await call('auth.verify', { token: 'jira-token', account: ACCOUNT });
    expect(verified).toMatchObject({ ok: true, health: { state: 'ok' } });
  });

  test('marks the account needs-attention after a write is refused for permission', async () => {
    jira.failNext(403, 'The token is missing a scope this action needs.');
    const refused = await moveDone();
    expect(refused).toMatchObject({ ok: false, error: { status: 403 } });
    // The refusal itself cannot carry health; the next successful read can.
    const board = await call('items.list', { token: 'jira-token', account: ACCOUNT, input: LIST });
    expect(board).toMatchObject({
      ok: true,
      health: { state: 'needs-attention', reason: expect.stringContaining('403') },
    });
  });

  test('keeps reporting needs-attention until a write or a connect succeeds', async () => {
    const board = await call('items.list', { token: 'jira-token', account: ACCOUNT, input: LIST });
    expect(board).toMatchObject({ ok: true, health: { state: 'needs-attention' } });
    const moved = await moveDone();
    expect(moved).toMatchObject({ ok: true, health: { state: 'ok' } });
    const after = await call('items.list', { token: 'jira-token', account: ACCOUNT, input: LIST });
    expect(after.ok === true && after.health).toBeUndefined();
  });

  test('a refused read does not mark the account', async () => {
    jira.failNext(403, 'This project is private.');
    const refused = await call('items.list', { token: 'jira-token', account: ACCOUNT, input: LIST });
    expect(refused).toMatchObject({ ok: false, error: { status: 403 } });
    const board = await call('items.list', { token: 'jira-token', account: ACCOUNT, input: LIST });
    expect(board.ok === true && board.health).toBeUndefined();
  });

  test('keeps one account\'s problem off another account on the same site', async () => {
    jira.failNext(403, 'The token is missing a scope this action needs.');
    const refused = await moveDone();
    expect(refused).toMatchObject({ ok: false });
    const other = await call('items.list', { token: 'jira-token', account: OTHER_ACCOUNT, input: LIST });
    expect(other.ok === true && other.health).toBeUndefined();
    const mine = await call('items.list', { token: 'jira-token', account: ACCOUNT, input: LIST });
    expect(mine).toMatchObject({ ok: true, health: { state: 'needs-attention' } });
  });

  test('a successful connect clears a standing note', async () => {
    const verified = await call('auth.verify', { token: 'jira-token', account: ACCOUNT });
    expect(verified).toMatchObject({ ok: true, health: { state: 'ok' } });
    const board = await call('items.list', { token: 'jira-token', account: ACCOUNT, input: LIST });
    expect(board.ok === true && board.health).toBeUndefined();
  });
});
