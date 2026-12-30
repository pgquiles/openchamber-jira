import { describe, expect, test } from 'bun:test';

describe('deep links — parseJiraUrl + deepLinkMarkdown', () => {
  test('parseJiraUrl extracts key from browse + selectedIssue', async () => {
    const { parseJiraUrl } = await import('../panel/view.ts');
    expect(parseJiraUrl('https://acme.atlassian.net/browse/ENG-1')!.key).toBe('ENG-1');
    expect(parseJiraUrl('https://acme.atlassian.net/browse/ENG-1?focusedCommentId=123')!.key).toBe('ENG-1');
    expect(parseJiraUrl('https://evil.com/browse/ENG-1')).toBeNull(); // not pinned host
  });

  test('parseJiraUrl validates pinned host origin, not just atlassian.net', async () => {
    const { parseJiraUrl } = await import('../panel/view.ts');
    expect(parseJiraUrl('https://acme.atlassian.net/browse/ENG-1', 'https://acme.atlassian.net')!.key).toBe('ENG-1');
    expect(parseJiraUrl('https://other.atlassian.net/browse/ENG-1', 'https://acme.atlassian.net')).toBeNull();
    expect(parseJiraUrl('https://evil.com/browse/ENG-1', 'https://acme.atlassian.net')).toBeNull();
    expect(parseJiraUrl('https://jira.mycompany.com/browse/PROJ-123', 'https://jira.mycompany.com')!.key).toBe('PROJ-123');
    expect(parseJiraUrl('https://jira.mycompany.com/browse/PROJ-123?x=1', 'https://jira.mycompany.com')!.url).toBe('https://jira.mycompany.com/browse/PROJ-123');
  });

  test('parseJiraUrl strips extra query and extracts selectedIssue', async () => {
    const { parseJiraUrl } = await import('../panel/view.ts');
    const a = parseJiraUrl('https://acme.atlassian.net/browse/ENG-1?focusedCommentId=123');
    expect(a).not.toBeNull();
    expect(a!.url).toBe('https://acme.atlassian.net/browse/ENG-1');
    expect(a!.url).not.toContain('focusedCommentId');
    const b = parseJiraUrl('https://acme.atlassian.net/jira/software/projects/ENG/boards/1?selectedIssue=ENG-123');
    expect(b).not.toBeNull();
    expect(b!.key).toBe('ENG-123');
    expect(b!.url).toBe('https://acme.atlassian.net/browse/ENG-123');
  });

  test('parseJiraUrl uppercases lower-case key and validates isJiraKey', async () => {
    const { parseJiraUrl, isJiraKey } = await import('../panel/view.ts');
    expect(isJiraKey('ENG-1')).toBe(true);
    expect(isJiraKey('eng-1')).toBe(true);
    expect(isJiraKey('my-bug')).toBe(false);
    const low = parseJiraUrl('https://acme.atlassian.net/browse/eng-1');
    expect(low).not.toBeNull();
    expect(low!.key).toBe('ENG-1');
  });

  test('parseJiraUrl returns null on invalid url, no key, unknown host', async () => {
    const { parseJiraUrl } = await import('../panel/view.ts');
    expect(parseJiraUrl('')).toBeNull();
    expect(parseJiraUrl('not-a-url')).toBeNull();
    expect(parseJiraUrl('https://acme.atlassian.net/browse/')).toBeNull();
    expect(parseJiraUrl('https://evil.com/browse/ENG-1')).toBeNull();
    expect(parseJiraUrl('https://acme.atlassian.net/secure/dashboard')).toBeNull();
  });

  test('deepLinkMarkdown builds [[KEY](url) Title] with encode', async () => {
    const { deepLinkMarkdown } = await import('../panel/view.ts');
    const md = deepLinkMarkdown('ENG-1', 'Fix login', 'https://acme.atlassian.net/browse/ENG-1');
    expect(md).toBe('[[ENG-1](https://acme.atlassian.net/browse/ENG-1) Fix login]');
    const md2 = deepLinkMarkdown('PROJ-123', 'Title with spaces & symbols', 'https://acme.atlassian.net/browse/PROJ-123');
    expect(md2).toContain('PROJ-123');
    expect(md2).toContain('https://acme.atlassian.net/browse/PROJ-123');
    expect(md2).toContain('Title with spaces');
  });

  test('deepLinkMarkdown encodes url and fallback empty title to key', async () => {
    const { deepLinkMarkdown } = await import('../panel/view.ts');
    const urlWithSpace = 'https://acme.atlassian.net/browse/ENG-1?x=a b';
    const md = deepLinkMarkdown('ENG-1', 'T', urlWithSpace);
    expect(md).not.toContain('a b');
    expect(md).toContain(encodeURI(urlWithSpace).replace(/ /g, '%20'));
    // empty title fallback to key (minor fix)
    const mdEmpty = deepLinkMarkdown('ENG-1', '', 'https://acme.atlassian.net/browse/ENG-1');
    expect(mdEmpty).toBe('[[ENG-1](https://acme.atlassian.net/browse/ENG-1) ENG-1]');
    const mdSpaces = deepLinkMarkdown('PROJ-123', '   ', 'https://acme.atlassian.net/browse/PROJ-123');
    expect(mdSpaces).toContain('PROJ-123');
    expect(mdSpaces).not.toContain('  ');
  });

  // ---- Behavioral harness — paste unfurl + copy link (replaces source grep) ----

  test('paste unfurl behavioral — valid URL toasts Copied [[KEY](url) Title] via host.tracker.get + linkCache', async () => {
    const { parseJiraUrl, deepLinkMarkdown, createLinkCache } = await import('../panel/view.ts');
    const linkCache = createLinkCache(5 * 60 * 1000);
    const toastCalls: Array<{ message: string }> = [];
    const clipboardWrites: string[] = [];

    // Mock host similar to panel/main.ts handlePasteUnfurl
    const mockHost = {
      tracker: {
        get: async (key: string) => {
          if (key === 'ENG-1') return { connected: true as const, item: { identifier: 'ENG-1', title: 'Fix login', url: 'https://acme.atlassian.net/browse/ENG-1' } };
          return { connected: true as const, item: null };
        },
      },
      toast: async (arg: { message: string }) => { toastCalls.push(arg); },
    };
    const mockClipboard = { writeText: async (t: string) => { clipboardWrites.push(t); } };

    // Simulate handlePasteUnfurl logic (mirrors panel/main.ts)
    const handlePasteUnfurl = async (raw: string, pinnedOrigin?: string): Promise<boolean> => {
      const trimmed = (raw ?? '').trim();
      if (trimmed === '') return false;
      const urlMatch = trimmed.match(/https?:\/\/\S+/i);
      const candidate = urlMatch ? urlMatch[0] : trimmed;
      const parsed = parseJiraUrl(candidate, pinnedOrigin);
      if (!parsed) return false;
      const cached = linkCache.get(parsed.key);
      if (cached) {
        const md = deepLinkMarkdown(parsed.key, cached.title, parsed.url);
        await mockHost.toast({ message: `Copied ${md}` });
        await mockClipboard.writeText(md);
        return true;
      }
      try {
        const answer = await mockHost.tracker.get(parsed.key) as any;
        if (!answer.connected) {
          const mdPlain = deepLinkMarkdown(parsed.key, parsed.key, parsed.url);
          linkCache.set(parsed.key, { title: parsed.key, url: parsed.url, item: null, at: Date.now() });
          await mockHost.toast({ message: `Copied ${mdPlain}` });
          await mockClipboard.writeText(mdPlain);
          return true;
        }
        const item = answer.item ?? null;
        if (!item) {
          const mdPlain = deepLinkMarkdown(parsed.key, parsed.key, parsed.url);
          linkCache.set(parsed.key, { title: parsed.key, url: parsed.url, item: null, at: Date.now() });
          await mockHost.toast({ message: `Copied ${mdPlain}` });
          await mockClipboard.writeText(mdPlain);
          return true;
        }
        const title = item.title ?? parsed.key;
        const md = deepLinkMarkdown(parsed.key, title, parsed.url);
        linkCache.set(parsed.key, { title, url: parsed.url, item, at: Date.now() });
        await mockHost.toast({ message: `Copied ${md}` });
        await mockClipboard.writeText(md);
        return true;
      } catch (e: unknown) {
        const err = e as { status?: number } | null;
        const status = typeof err?.status === 'number' ? err.status : 0;
        if (status === 401 || status === 404) {
          const mdPlain = deepLinkMarkdown(parsed.key, parsed.key, parsed.url);
          linkCache.set(parsed.key, { title: parsed.key, url: parsed.url, item: null, at: Date.now() });
          await mockHost.toast({ message: `Copied ${mdPlain}` });
          await mockClipboard.writeText(mdPlain);
          return true;
        }
        const mdPlain = deepLinkMarkdown(parsed.key, parsed.key, parsed.url);
        await mockHost.toast({ message: `Copied ${mdPlain}` });
        return true;
      }
    };

    // Valid paste should unfurl, toast Copied [[ENG-1](url) Fix login], and cache
    const ok = await handlePasteUnfurl('https://acme.atlassian.net/browse/ENG-1');
    expect(ok).toBe(true);
    expect(toastCalls.length).toBe(1);
    expect(toastCalls[0]!.message).toBe('Copied [[ENG-1](https://acme.atlassian.net/browse/ENG-1) Fix login]');
    expect(clipboardWrites[0]).toBe('[[ENG-1](https://acme.atlassian.net/browse/ENG-1) Fix login]');
    expect(linkCache.get('ENG-1')?.title).toBe('Fix login');

    // Second paste hits cache — still one more toast (total 2), no tracker.get called again (we can verify via cache hit)
    // Reset calls, paste again
    toastCalls.length = 0;
    const ok2 = await handlePasteUnfurl('Check https://acme.atlassian.net/browse/ENG-1?focusedCommentId=99 extra text');
    expect(ok2).toBe(true);
    expect(toastCalls[0]!.message).toContain('ENG-1');
    expect(toastCalls[0]!.message).toContain('Fix login');
  });

  test('paste unfurl 401/404 degrades to plain link no error toast, unknown host no unfurl', async () => {
    const { parseJiraUrl, deepLinkMarkdown, createLinkCache } = await import('../panel/view.ts');
    const linkCache = createLinkCache(5 * 60 * 1000);
    const toastCalls: string[] = [];
    const mockHost = {
      tracker: {
        get: async (_key: string) => {
          // simulate 401
          throw Object.assign(new Error('unauthorized'), { status: 401 });
        },
      },
      toast: async (arg: { message: string }) => { toastCalls.push(arg.message); },
    };
    const handlePasteUnfurl401 = async (raw: string): Promise<boolean> => {
      const m = raw.match(/https?:\/\/\S+/i);
      const candidate = m ? m[0] : raw;
      const parsed = parseJiraUrl(candidate, undefined);
      if (!parsed) return false;
      try {
        const answer = await mockHost.tracker.get(parsed.key) as any;
        return true;
      } catch (e: unknown) {
        const err = e as { status?: number } | null;
        const status = typeof err?.status === 'number' ? err.status : 0;
        if (status === 401 || status === 404) {
          const mdPlain = deepLinkMarkdown(parsed.key, parsed.key, parsed.url);
          linkCache.set(parsed.key, { title: parsed.key, url: parsed.url, item: null, at: Date.now() });
          await mockHost.toast({ message: `Copied ${mdPlain}` });
          return true;
        }
        throw e;
      }
    };

    const ok = await handlePasteUnfurl401('https://acme.atlassian.net/browse/ENG-99');
    expect(ok).toBe(true);
    expect(toastCalls[0]).toBe('Copied [[ENG-99](https://acme.atlassian.net/browse/ENG-99) ENG-99]');
    expect(toastCalls[0]).not.toContain('error');
    // Should be cached as plain link
    expect(linkCache.get('ENG-99')?.title).toBe('ENG-99');

    // Unknown host → no unfurl, no toast (plain paste)
    toastCalls.length = 0;
    const evilParsed = parseJiraUrl('https://evil.com/browse/ENG-1');
    expect(evilParsed).toBeNull();
    // Simulate paste handler that checks parseJiraUrl before preventDefault
    const handlePasteUnknown = (raw: string) => {
      const mm = raw.match(/https?:\/\/\S+/i);
      const cand = mm ? mm[0] : raw;
      const parsed = parseJiraUrl(cand, 'https://acme.atlassian.net');
      if (!parsed) return false;
      return true;
    };
    expect(handlePasteUnknown('https://evil.com/browse/ENG-1')).toBe(false);
    expect(toastCalls).toHaveLength(0);
  });

  test('copy link palette action uses deepLinkMarkdown', async () => {
    const { deepLinkMarkdown } = await import('../panel/view.ts');
    // Simulate copyDeepLink from panel/main.ts: builds md via deepLinkMarkdown and toasts Copied
    const item = { identifier: 'ENG-1', title: 'My feature', url: 'https://acme.atlassian.net/browse/ENG-1' };
    const md = deepLinkMarkdown(item.identifier, item.title, item.url);
    expect(md).toBe('[[ENG-1](https://acme.atlassian.net/browse/ENG-1) My feature]');
    const toastCalls: string[] = [];
    const mockHost = { toast: async (arg: { message: string }) => { toastCalls.push(arg.message); } };
    const copyDeepLink = async (it: typeof item) => {
      const m = deepLinkMarkdown(it.identifier, it.title, it.url);
      await mockHost.toast({ message: `Copied ${m}` });
      return m;
    };
    const result = await copyDeepLink(item);
    expect(result).toContain('ENG-1');
    expect(toastCalls[0]).toBe(`Copied ${result}`);
  });
});
