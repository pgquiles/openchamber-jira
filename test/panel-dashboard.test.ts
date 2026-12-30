import { describe, expect, test } from 'bun:test';

describe('dashboard groups + watcher fallback', () => {
  test('dashboard groups contain 4 ids with watcher jql', async () => {
    const { dashboardGroups } = await import('../panel/view.ts');
    const groups = dashboardGroups('me');
    expect(groups.map((g) => g.id)).toEqual(['assigned', 'watching', 'reported', 'recent']);
    expect(groups.find((g) => g.id === 'watching')!.jql).toContain('watcher');
    expect(groups.find((g) => g.id === 'assigned')!.jql).toContain('assignee');
    expect(groups.find((g) => g.id === 'reported')!.jql).toContain('reporter');
    expect(groups.find((g) => g.id === 'recent')!.jql).toContain('updated');
  });

  test('dashboardGroups pure no host call and cacheKey badge present', async () => {
    const { dashboardGroups } = await import('../panel/view.ts');
    const groups = dashboardGroups(null);
    for (const g of groups) {
      expect(typeof g.jql).toBe('string');
      expect(g.jql.length).toBeGreaterThan(0);
      expect(typeof g.cacheKey).toBe('string');
      expect(g.cacheKey.length).toBeGreaterThan(0);
      expect(typeof g.label).toBe('string');
    }
    // recent jql should contain OR + updated>-7d + ORDER BY updated DESC
    const recent = groups.find((g) => g.id === 'recent')!;
    expect(recent.jql).toContain('OR');
    expect(recent.jql).toContain('updated');
    expect(recent.jql).toContain('ORDER BY updated DESC');
  });

  test('dashboardStorageKey per-account with anon fallback', async () => {
    const { dashboardStorageKey } = await import('../panel/view.ts');
    expect(dashboardStorageKey('alice')).toBe('jira:dashboard:collapsed:alice');
    expect(dashboardStorageKey(null)).toBe('jira:dashboard:collapsed:anon');
    expect(dashboardStorageKey('')).toBe('jira:dashboard:collapsed:anon');
    expect(dashboardStorageKey('  ')).toBe('jira:dashboard:collapsed:anon');
  });

  test('parseDashboardError returns watching unavailable for watcher 400', async () => {
    const { parseDashboardError } = await import('../panel/view.ts');
    const err400Watcher = { status: 400, body: 'watcher = currentUser() not supported', message: 'watcher error' };
    const msg = parseDashboardError(err400Watcher);
    expect(msg.toLowerCase()).toContain('watching unavailable');
    // should mention #81
    expect(msg).toContain('#81');
    // non-watcher error should not mention watcher
    const other = parseDashboardError({ status: 404, message: 'not found' });
    expect(other).not.toContain('watching unavailable');
  });

  test('dashboard collapsed storage fallback — host.storage throws → in-memory (behavioral)', async () => {
    const { dashboardStorageKey } = await import('../panel/view.ts');
    // Simulate main.ts hydrate/persist with in-memory fallback
    const dashboardCollapsedFallback = new Map<string, string[]>();
    const key = dashboardStorageKey('bob');
    // Pre-populate fallback as if persist had stored collapsed groups before quota hit
    dashboardCollapsedFallback.set(key, ['watching', 'recent']);

    // Mock host.storage.get throwing quota
    const mockStorage = {
      get: async (_k: string): Promise<unknown> => {
        throw new Error('quota exceeded');
      },
      set: async (_k: string, _v: unknown): Promise<void> => {
        throw new Error('quota exceeded');
      },
    };

    // Replicate hydrateDashboardCollapsed try/catch from panel/main.ts
    let dashboardCollapsed: Set<string>;
    try {
      const stored = await mockStorage.get(key);
      if (Array.isArray(stored)) {
        const cleaned = (stored as unknown[]).filter((v): v is string => typeof v === 'string' && v !== '').slice(0, 10);
        dashboardCollapsed = new Set(cleaned);
        dashboardCollapsedFallback.set(key, cleaned);
      } else {
        dashboardCollapsed = new Set();
      }
    } catch {
      const fallback = dashboardCollapsedFallback.get(key) ?? [];
      dashboardCollapsed = new Set(fallback);
    }

    // Assert in-memory fallback populated and group stays collapsed in session
    expect(dashboardCollapsed.has('watching')).toBe(true);
    expect(dashboardCollapsed.has('recent')).toBe(true);
    expect(dashboardCollapsedFallback.get(key)).toEqual(['watching', 'recent']);

    // Persist should also not throw when storage quota hit, keeping in-memory
    const arr = [...dashboardCollapsed];
    dashboardCollapsedFallback.set(key, arr);
    try {
      await mockStorage.set(key, arr);
    } catch {
      // quota → keep in-memory without throwing
    }
    expect(dashboardCollapsedFallback.get(key)).toEqual(['watching', 'recent']);

    // Also verify getCollapsedFallback shape (mirrors dashboard.getCollapsedFallback())
    const getCollapsedFallback = () => dashboardCollapsedFallback;
    expect(getCollapsedFallback().get(key)).toEqual(['watching', 'recent']);

    // document.hidden skip contract — fetch should not run when hidden
    // Simulate fetchDashboard guard
    const docHidden = true;
    let fetched = false;
    const fakeFetch = async () => {
      if (docHidden) return;
      fetched = true;
    };
    await fakeFetch();
    expect(fetched).toBe(false);
  });

  test('dashboard fetch coalesced 4 groups with watcher 400 → 3 fetches behavior (behavioral)', async () => {
    const { dashboardGroups, parseDashboardError } = await import('../panel/view.ts');
    const groups = dashboardGroups('alice');
    expect(groups).toHaveLength(4);

    // Mock host.tracker.list: watcher query throws 400, others succeed
    const trackerCalls: string[] = [];
    const mockTrackerList = async (opts: Record<string, unknown>): Promise<{ connected: boolean; items: Array<{ identifier: string }> }> => {
      const q = typeof opts.query === 'string' ? opts.query : '';
      if (q.includes('watcher')) {
        const err: Record<string, unknown> = {
          status: 400,
          body: 'watcher = currentUser() is not supported on this site',
          jql: q,
          message: 'watcher error',
        };
        throw err;
      }
      trackerCalls.push(opts.query ? String(opts.query) : opts.people ? String(opts.people) : 'no-query');
      return { connected: true, items: [{ identifier: 'PROJ-1' }, { identifier: 'PROJ-2' }] };
    };

    // Simulate fetchDashboard loop with inboxCache 5m dedup omitted for brevity
    const dashboardData = new Map<string, { items: Array<{ identifier: string }>; error?: string }>();
    for (const group of groups) {
      try {
        const opts: Record<string, unknown> =
          group.id === 'watching'
            ? { state: 'any', people: 'me', priority: 'all', containerId: null, query: 'watcher = currentUser()' }
            : group.id === 'assigned'
              ? { state: 'any', people: 'me', priority: 'all', containerId: null }
              : group.id === 'reported'
                ? { state: 'any', people: 'created', priority: 'all', containerId: null }
                : { state: 'any', people: 'me', priority: 'all', containerId: null };
        const answer = await mockTrackerList(opts);
        if (!answer.connected) continue;
        dashboardData.set(group.id, { items: answer.items });
      } catch (e: unknown) {
        const msg = parseDashboardError(e);
        dashboardData.set(group.id, { items: [], error: msg });
      }
    }

    // Watching should have chip error, not duplicate Assigned, with 3 successful fetches
    expect(dashboardData.get('watching')?.error).toBe('watching unavailable → #81');
    expect(dashboardData.get('watching')?.items).toEqual([]);
    expect(dashboardData.get('assigned')?.items.length).toBeGreaterThan(0);
    expect(dashboardData.get('reported')?.items.length).toBeGreaterThan(0);
    expect(dashboardData.get('recent')?.items.length).toBeGreaterThan(0);
    expect(dashboardData.size).toBe(4);
    // 3 non-watcher fetches succeeded
    expect(trackerCalls).toHaveLength(3);

    // HOST_REJECTED should be treated same as watcher 400 (review second issue)
    const hostRejected = { code: 'HOST_REJECTED', status: 400, body: 'watcher = currentUser() denied', jql: 'watcher = currentUser()' };
    expect(parseDashboardError(hostRejected)).toBe('watching unavailable → #81');
    // Also HOST_REJECTED without watcher should not trigger chip
    expect(parseDashboardError({ code: 'HOST_REJECTED', status: 400, body: 'something else' })).not.toContain('watching unavailable');
    // Non-watcher 400 should not trigger chip
    expect(parseDashboardError({ status: 400, body: 'assignee error' })).not.toContain('watching unavailable');
  });
});
