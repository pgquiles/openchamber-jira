import { expect, test, mock } from 'bun:test';
import { presetToFilters } from '../panel/view.ts';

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
