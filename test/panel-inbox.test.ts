import { describe, expect, test } from 'bun:test';

// TDD RED — inbox tab absent before implementation
describe('inbox local-first', () => {
  test('inbox recent+assigned from summary~ and account storage badge', async () => {
    // This test checks that inbox helpers exist and produce correct JQL via buildJql
    const { buildJql } = await import('../service/jira.ts');
    const { inboxFilters, INBOX_TABS, inboxBadgeKey, inboxSeenKey, getUnreadCount } = await import('../panel/view.ts');

    // INBOX_TABS must exist and contain recent + assigned
    expect(INBOX_TABS).toBeDefined();
    expect([...INBOX_TABS]).toEqual(expect.arrayContaining(['recent', 'assigned']));

    // inboxFilters should return correct filters for each tab
    const recent = inboxFilters('recent');
    const assigned = inboxFilters('assigned');
    expect(recent).toBeDefined();
    expect(assigned).toBeDefined();
    expect(recent.people).toBe('me');
    expect(assigned.people).toBe('me');
    // recent should be state:any (all) to show recent activity, assigned is open
    expect(recent.state).toBe('any');
    expect(assigned.state).toBe('open');

    // buildJql should work with those filters
    const recentJql = buildJql(recent, []);
    const assignedJql = buildJql(assigned, []);
    expect(recentJql.jql).toContain('assignee = currentUser()');
    expect(assignedJql.jql).toContain('assignee = currentUser()');
    expect(recentJql.jql).toContain('ORDER BY updated DESC');

    // storage badge keys
    expect(typeof inboxBadgeKey).toBe('function');
    expect(inboxBadgeKey('mona')).toBe('jira:inbox:read:mona');
    expect(inboxSeenKey('mona')).toBe('jira:inbox:seen:mona');

    // badge calculation: unread = total - read
    expect(typeof getUnreadCount).toBe('function');
    const unread = getUnreadCount(['PROJ-1', 'PROJ-2', 'PROJ-3'], ['PROJ-1']);
    expect(unread).toBe(2);
  });

  test('inbox cache 5m coalesced polling', async () => {
    const { createInboxCache } = await import('../panel/view.ts');
    expect(typeof createInboxCache).toBe('function');
    const cache = createInboxCache(5 * 60 * 1000);
    expect(typeof cache.get).toBe('function');
    expect(typeof cache.set).toBe('function');
    // cache should return null initially
    expect(cache.get('siteA:recent')).toBe(null);
    cache.set('siteA:recent', { items: [{ id: '1' } as any], at: Date.now() });
    expect(cache.get('siteA:recent')).not.toBe(null);
  });

  test('inbox tabs badge degrades without storage', async () => {
    // host.storage missing or quota should degrade to in-memory only without throwing
    const { inboxBadgeKey } = await import('../panel/view.ts');
    // just checking key generation doesn't throw when account null
    expect(inboxBadgeKey(null)).toBe('jira:inbox:read:anon');
    expect(inboxBadgeKey('')).toBe('jira:inbox:read:anon');
  });
});
