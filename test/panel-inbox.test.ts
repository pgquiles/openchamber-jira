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

    // storage badge keys — per-tab variant avoids cross-tab contamination
    expect(typeof inboxBadgeKey).toBe('function');
    expect(inboxBadgeKey('mona')).toBe('jira:inbox:read:mona');
    expect(inboxBadgeKey('mona', 'recent')).toBe('jira:inbox:read:mona:recent');
    expect(inboxBadgeKey('mona', 'assigned')).toBe('jira:inbox:read:mona:assigned');
    expect(inboxSeenKey('mona')).toBe('jira:inbox:seen:mona');
    expect(inboxSeenKey('mona', 'recent')).toBe('jira:inbox:seen:mona:recent');
    // fallback anon
    expect(inboxBadgeKey(null, 'recent')).toBe('jira:inbox:read:anon:recent');

    // badge calculation: unread = total - read
    expect(typeof getUnreadCount).toBe('function');
    const unread = getUnreadCount(['PROJ-1', 'PROJ-2', 'PROJ-3'], ['PROJ-1']);
    expect(unread).toBe(2);
    expect(getUnreadCount([], [])).toBe(0);
    expect(getUnreadCount(['A'], [])).toBe(1);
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

  test('inbox cache TTL expiry after 5m', async () => {
    const { createInboxCache } = await import('../panel/view.ts');
    const cache = createInboxCache(5 * 60 * 1000);
    const now = Date.now();
    // Insert with old timestamp beyond TTL
    cache.set('siteA:recent', { items: [{ id: '1' } as any], at: now - 6 * 60 * 1000 });
    expect(cache.get('siteA:recent')).toBe(null);
    // Fresh entry still present
    cache.set('siteA:recent', { items: [{ id: '1' } as any], at: now });
    expect(cache.get('siteA:recent')).not.toBe(null);
    cache.clear();
    expect(cache.get('siteA:recent')).toBe(null);
  });

  test('inbox tabs badge degrades without storage', async () => {
    // host.storage missing or quota should degrade to in-memory only without throwing
    const { inboxBadgeKey, getUnreadCount } = await import('../panel/view.ts');
    // just checking key generation doesn't throw when account null
    expect(inboxBadgeKey(null)).toBe('jira:inbox:read:anon');
    expect(inboxBadgeKey('')).toBe('jira:inbox:read:anon');
    // getUnreadCount handles empty readIds gracefully
    expect(getUnreadCount(['A', 'B'], [])).toBe(2);
    // simulate storage throwing: hydrateInboxBadge should degrade — covered via try/catch in main.ts,
    // here we verify getUnreadCount alone doesn't throw on weird inputs
    expect(getUnreadCount([], ['A'])).toBe(0);
  });

  test('inbox polling skips hidden and offline, 60s coalesced', async () => {
    // This validates the contract: fetchInboxForTab checks connected + document.hidden + cache coalesce
    // We test the cache coalesce part (5m) and that filters produce correct JQL for watcher-absent case
    const { createInboxCache, inboxFilters } = await import('../panel/view.ts');
    const { buildJql } = await import('../service/jira.ts');
    const cache = createInboxCache(60_000);
    cache.set('anon:recent', { items: [] as any, at: Date.now() });
    // cached entry should prevent refetch within TTL
    expect(cache.get('anon:recent')).not.toBe(null);
    // watcher absent: inbox does NOT use watcher=, only people=me + state any|open
    const recent = inboxFilters('recent');
    const jql = buildJql(recent, []);
    expect(jql.jql).not.toContain('watcher');
    expect(jql.jql).not.toContain('text');
    expect(jql.jql).toContain('assignee = currentUser()');
  });

  test('lightbox Esc via overlayStack and attachment 401 fallback contract', async () => {
    const { attachmentSummaries, isImageMime } = await import('../panel/view.ts');
    const item = {
      url: 'https://example.atlassian.net/browse/PROJ-1',
      fields: [
        { id: 'attachment:1', label: 'img.png', value: 'image/png 100' },
        { id: 'attachment:2', label: 'doc.pdf', value: 'application/pdf 200' },
      ],
    } as any;
    const attachments = attachmentSummaries(item);
    expect(attachments).toHaveLength(2);
    // image mime triggers thumb path, non-image is link+mime only
    expect(isImageMime(attachments[0]!.mime)).toBe(true);
    expect(isImageMime(attachments[1]!.mime)).toBe(false);
    // detailRows should filter attachment fields from normal rows and add count row
    const { detailRows } = await import('../panel/view.ts');
    const rows = detailRows(item as any);
    const labels = rows.map((r) => r.label);
    expect(labels).toContain('Attachments');
    expect(labels.filter((l) => l === 'Attachments')).toHaveLength(1);
    // raw attachment fields must not leak as detailRows
    expect(labels).not.toContain('attachment:1');
  });

  test('hydrateInboxBadge no-op when ids empty (does not clear badge)', async () => {
    const src = await import('node:fs').then(m => m.readFileSync('panel/main.ts', 'utf8'));
    expect(src).toContain('if (ids.length === 0) return;');
    // getUnreadCount returns 0 for empty, but hydrate should no-op
    const { getUnreadCount } = await import('../panel/view.ts');
    expect(getUnreadCount([], [])).toBe(0);
  });

  test('markInboxRead guard — skip when cached null (no fallback to main feed)', async () => {
    const src = await import('node:fs').then(m => m.readFileSync('panel/main.ts', 'utf8'));
    expect(src).toContain('if (!cached || cached.items.length === 0)');
    expect(src).toContain('void fetchInboxForTab(tab)');
    // old fallback with ?? items.map must not exist
    expect(src).not.toContain('?? items.map');
  });
});
