import type { TrackerProviderMethod } from '@openchamber/sdk';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { startFakeJira, type FakeJira, type FakeJiraBoard } from './fixtures/fake-jira.ts';
import {
  callFactory,
  readOf,
  startProxy,
  startService,
  type CallOptions,
  type Grant,
  type RunningService,
} from './helpers/service-harness.ts';

// #7: boards and their active sprints as containers, beside projects. Boards
// scope by their own saved filter; sprints by their Jira id; both nest under
// their parent. A site without Jira Software answers projects only, and
// container ids stay stable when a board is renamed.

const ACCOUNT = { id: 'acc-1', login: 'mona@example.com' };
const LIST = { state: 'open', people: 'any', priority: 'all', containerId: null } as const;

let jira: FakeJira;
let plainSite: FakeJira;
let running: RunningService;
let proxy: ReturnType<typeof startProxy>;
let call: <M extends TrackerProviderMethod>(method: M, options: CallOptions<M>) => Promise<any>;
const handles = new Map<string, Grant>();

const BOARDS: FakeJiraBoard[] = [
  {
    id: '4', name: 'OCT board', type: 'scrum',
    projectKey: 'PROJ', projectName: 'Project X', filterId: '10010',
    sprints: [{ id: '5', name: 'Sprint 1', state: 'active' }, { id: '6', name: 'Sprint 2', state: 'future' }],
  },
  { id: '7', name: 'Ops kanban', type: 'simple', projectKey: 'OPS', projectName: 'Operations', filterId: null, sprints: [] },
  { id: '9', name: 'Loose board', type: 'scrum', projectKey: null, projectName: null, filterId: '10011', sprints: [] },
];

beforeAll(async () => {
  jira = await startFakeJira();
  plainSite = await startFakeJira();
  jira.setFilters([
    { id: '10010', name: 'OCT board filter', keys: ['PROJ-1', 'PROJ-2'] },
    { id: '10011', name: 'Loose filter', keys: ['PROJ-2'] },
  ]);
  jira.setAgileBoards(BOARDS);
  const sprintOne = jira.issues.get('PROJ-1');
  const sprintTwo = jira.issues.get('PROJ-2');
  if (sprintOne) sprintOne.sprintId = '5';
  if (sprintTwo) sprintTwo.sprintId = '5';
  proxy = startProxy(handles);
  running = await startService(`http://127.0.0.1:${proxy.port}`);
  call = callFactory(running, handles, { origin: jira.origin, email: jira.email });
});

afterAll(async () => {
  running?.child.kill();
  proxy?.stop();
  await Promise.all([jira?.close(), plainSite?.close()]);
});

const searches = (site: FakeJira) => site.requests.filter((request) => request.path === '/rest/api/3/search/jql');
const lastJql = (site: FakeJira) => [...site.requests].reverse()
  .find((request) => request.path === '/rest/api/3/search/jql')?.query.jql ?? '';

describe('#7 containers', () => {
  test('lists projects, boards and active sprints with kind and parent', async () => {
    const { containers } = readOf('containers.list', await call('containers.list', {
      token: 'jira-token', account: ACCOUNT,
    }));
    const board = containers.find((container) => container.id === 'board-4');
    expect(board).toMatchObject({
      key: null, name: 'OCT board', kind: 'board',
      parent: { id: 'PROJ', key: 'PROJ', name: 'Project X' },
    });
    const sprint = containers.find((container) => container.id === 'sprint-5');
    expect(sprint).toMatchObject({
      key: null, name: 'Sprint 1', kind: 'sprint',
      parent: { id: 'board-4', key: null, name: 'OCT board' },
    });
    // The future sprint is not offered; kanban has no sprints; a board
    // without a project sits at the top level.
    expect(containers.some((container) => container.id === 'sprint-6')).toBe(false);
    expect(containers.some((container) => container.id === 'sprint-7')).toBe(false);
    expect(containers.find((container) => container.id === 'board-9')?.parent ?? null).toBeNull();
    expect(containers.some((container) => container.id === 'PROJ' && (container.kind ?? 'project') === 'project')).toBe(true);
  });

  test('keeps a board id stable when it is renamed', async () => {
    const before = readOf('containers.list', await call('containers.list', { token: 'jira-token', account: ACCOUNT }));
    const renamed = BOARDS.map((board) => board.id === '4' ? { ...board, name: 'OCT board renamed' } : board);
    jira.setAgileBoards(renamed);
    const after = readOf('containers.list', await call('containers.list', { token: 'jira-token', account: ACCOUNT }));
    expect(after.containers.find((container) => container.id === 'board-4')?.name).toBe('OCT board renamed');
    expect(before.containers.find((container) => container.id === 'board-4')?.id)
      .toBe(after.containers.find((container) => container.id === 'board-4')?.id);
    jira.setAgileBoards(BOARDS);
  });

  test('a site without Jira Software answers projects only', async () => {
    const plain = callFactory(running, handles, { origin: plainSite.origin, email: plainSite.email });
    const { containers } = readOf('containers.list', await plain('containers.list', { token: 'jira-token', account: ACCOUNT }));
    expect(containers.every((container) => (container.kind ?? 'project') === 'project')).toBe(true);
    expect(containers.length).toBeGreaterThan(0);
  });
});

describe('#7 scopes', () => {
  test('a sprint scope lists the issues in the sprint', async () => {
    const answer = readOf('items.list', await call('items.list', {
      token: 'jira-token', account: ACCOUNT, input: { ...LIST, containerId: 'sprint-5' },
    }));
    expect(answer.items.map((item) => item.identifier).sort()).toEqual(['PROJ-1', 'PROJ-2']);
    expect(lastJql(jira)).toBe('sprint = 5 AND statusCategory != Done ORDER BY updated DESC');
  });

  test('a board scope applies the board\'s own filter', async () => {
    const answer = readOf('items.list', await call('items.list', {
      token: 'jira-token', account: ACCOUNT, input: { ...LIST, containerId: 'board-4' },
    }));
    expect(answer.items.map((item) => item.identifier).sort()).toEqual(['PROJ-1', 'PROJ-2']);
    expect(lastJql(jira)).toContain('filter = "10010"');
    // The configuration is read once and cached for later board reads.
    const configs = jira.requests.filter((request) => request.path === '/rest/agile/1.0/board/4/configuration').length;
    await call('items.list', { token: 'jira-token', account: ACCOUNT, input: { ...LIST, containerId: 'board-4' } });
    expect(jira.requests.filter((request) => request.path === '/rest/agile/1.0/board/4/configuration')).toHaveLength(configs);
  });

  test('a board whose filter cannot be read is refused, not silently unscoped', async () => {
    const refused = await call('items.list', {
      token: 'jira-token', account: ACCOUNT, input: { ...LIST, containerId: 'board-7' },
    });
    expect(refused).toMatchObject({ ok: false, error: { status: 400, code: 'INVALID' } });
    expect(refused.ok === false && refused.error.message).toContain('no filter');
  });

  test('states of a sprint or board scope come from the project behind it', async () => {
    const sprintStates = readOf('states.list', await call('states.list', {
      token: 'jira-token', account: ACCOUNT, input: { containerId: 'sprint-5' },
    }));
    const boardStates = readOf('states.list', await call('states.list', {
      token: 'jira-token', account: ACCOUNT, input: { containerId: 'board-4' },
    }));
    const projectStates = readOf('states.list', await call('states.list', {
      token: 'jira-token', account: ACCOUNT, input: { containerId: 'PROJ' },
    }));
    expect(sprintStates.states.map((state) => state.id)).toEqual(projectStates.states.map((state) => state.id));
    expect(boardStates.states.map((state) => state.id)).toEqual(projectStates.states.map((state) => state.id));
  });

  test('a scope with no project behind it is refused for statuses', async () => {
    const refused = await call('states.list', {
      token: 'jira-token', account: ACCOUNT, input: { containerId: 'board-9' },
    });
    expect(refused).toMatchObject({ ok: false, error: { status: 400, code: 'INVALID' } });
  });

  test('a container id that is neither project, sprint, nor board is refused', async () => {
    const before = searches(jira).length;
    const refused = await call('items.list', {
      token: 'jira-token', account: ACCOUNT, input: { ...LIST, containerId: 'board-x' },
    });
    expect(refused).toMatchObject({ ok: false, error: { status: 400, code: 'INVALID' } });
    expect(searches(jira)).toHaveLength(before);
  });
});
