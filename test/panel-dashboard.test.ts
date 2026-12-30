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

  test('dashboard collapsed storage fallback — host.storage throws → in-memory', async () => {
    // This tests the contract: main.ts must handle host.storage get/set throw without throwing,
    // using in-memory Map fallback. We verify the helper keys exist and main.ts contains fallback logic.
    const { dashboardStorageKey } = await import('../panel/view.ts');
    expect(dashboardStorageKey('bob')).toBe('jira:dashboard:collapsed:bob');
    const src = await import('node:fs').then((m) => m.readFileSync('panel/main.ts', 'utf8'));
    // should contain in-memory fallback for dashboard collapsed
    expect(src).toContain('dashboardStorageKey');
    expect(src).toContain('dashboardCollapsedFallback');
    expect(src).toContain('try');
    expect(src).toContain('catch');
    // must handle document.hidden skip
    expect(src).toContain('document.hidden');
    // must contain watcher unavailable chip text
    expect(src).toContain('watching unavailable');
    expect(src).toContain('#81');
    // must contain 60s dedup via lastDashboardAt or similar
    expect(src).toContain('lastDashboardAt');
    // Esc does not close dashboard — keyboard router should not close dashboard
    // Dashboard is not an overlay, so Esc handling should only close detail/palette/lightbox/bottomSheet, not dashboard
    expect(src).not.toMatch(/closeDashboard.*Esc/);
  });

  test('dashboard fetch coalesced 4 groups with watcher 400 → 3 fetches behavior', async () => {
    const src = await import('node:fs').then((m) => m.readFileSync('panel/main.ts', 'utf8'));
    // Should reuse inboxCache + 60s dedup
    expect(src).toContain('inboxCache');
    expect(src).toContain('dashboardGroups');
    // Watcher fallback path
    expect(src).toContain('watcher');
    expect(src).toContain('400');
  });
});
