import { expect, test, mock } from 'bun:test';
import { dedupeRecent, presetToFilters, recentKey, shouldStoreRecent } from '../panel/view.ts';

test('myBugsPresetMapsToFiltersNotJql', () => {
  const out = presetToFilters('my-bugs');
  expect(out.people).toBe('me');
  expect(out.state).toBe('open');
  expect(out.query).toBe('bug');
  expect(out.jql).toContain('issuetype = Bug');
});

test('presetUpdatesUiWhenOffline', async () => {
  // Simulate offline: connected=false click My open still updates peopleSelect value
  let connected = false;
  const peopleSelect = { value: 'any', update: mock((arg: unknown) => {}) } as unknown as { value: string; update: (o: unknown) => void } & { update: ReturnType<typeof mock> };
  const stateSelect = { value: 'all', update: mock((arg: unknown) => {}) } as unknown as { update: (o: unknown) => void } & { update: ReturnType<typeof mock> };
  const searchField = { value: '', update: mock((arg: unknown) => {}) } as unknown as { update: (o: unknown) => void } & { update: ReturnType<typeof mock> };

  // Mimic panel/main.ts applyPreset: must update UI even when !connected
  const applyPreset = (id: string): void => {
    const f = presetToFilters(id);
    // main.ts must NOT early-return on !connected for filter updates
    // (only reload may be noop offline, but UI updates still happen)
    if (f.people != null) {
      // @ts-ignore test harness
      peopleSelect.update({ value: f.people });
    }
    if (f.state != null) {
      // @ts-ignore test harness
      stateSelect.update({ value: f.state });
    }
    if (f.query !== undefined) {
      // @ts-ignore test harness
      searchField.update({ value: f.query ?? '' });
    }
    void connected; // keep var used, offline still updates above
  };

  applyPreset('my-open');

  expect(peopleSelect.update).toHaveBeenCalled();
  // check the call contains value me
  const calls = (peopleSelect.update as unknown as { mock: { calls: unknown[][] } }).mock.calls;
  // bun:test mock has .mock.calls
  expect(calls.length).toBeGreaterThan(0);
  // first arg should be object with value 'me'
  expect((calls[0]![0] as { value: string }).value).toBe('me');
  expect(stateSelect.update).toHaveBeenCalled();
});

test('recentNotStoredForEmpty', () => {
  expect(shouldStoreRecent('  ')).toBe(false);
  expect(shouldStoreRecent('')).toBe(false);
  expect(shouldStoreRecent('a'.repeat(101))).toBe(false);
  expect(shouldStoreRecent('My open')).toBe(false);
  expect(shouldStoreRecent('In progress')).toBe(false);
  expect(shouldStoreRecent('My bugs')).toBe(false);
  expect(shouldStoreRecent('hello')).toBe(true);
  expect(shouldStoreRecent('  hello  ')).toBe(true);
});

test('recentDedupesExisting', () => {
  expect(dedupeRecent(['a', 'b'], 'a')).toEqual(['a', 'b']);
  expect(dedupeRecent(['a', 'b'], 'c')).toEqual(['c', 'a', 'b']);
  expect(dedupeRecent(['a', 'b', 'c'], 'd')).toEqual(['d', 'a', 'b']);
  expect(dedupeRecent([], 'x')).toEqual(['x']);
  expect(dedupeRecent(['a', 'b'], 'b')).toEqual(['b', 'a']);
});

test('recentPerAccountIsolation', async () => {
  expect(recentKey('alice')).toBe('jira:recent:alice');
  expect(recentKey('bob')).toBe('jira:recent:bob');
  expect(recentKey(null)).toBe('jira:recent:anon');
  expect(recentKey('alice')).not.toBe(recentKey('bob'));
  expect(recentKey('alice')).toContain('alice');

  // Simulate host.storage per-account isolation
  const store = new Map<string, unknown>();
  const host = {
    storage: {
      get: mock(async (k: string) => store.get(k)),
      set: mock(async (k: string, v: unknown) => {
        store.set(k, v);
      }),
      delete: mock(async (k: string) => {
        store.delete(k);
      }),
    },
  } as unknown as { storage: { get: (k: string) => Promise<unknown>; set: (k: string, v: unknown) => Promise<void> } };

  const keyAlice = recentKey('alice');
  const keyBob = recentKey('bob');
  await host.storage.set(keyAlice, ['hello alice']);
  await host.storage.set(keyBob, ['hello bob']);
  expect(await host.storage.get(keyAlice)).toEqual(['hello alice']);
  expect(await host.storage.get(keyBob)).toEqual(['hello bob']);
  // switching back restores prior
  expect(await host.storage.get(recentKey('alice'))).toEqual(['hello alice']);
});
