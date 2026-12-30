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
    // When hostOrigin pinned to custom, only that origin passes
    expect(parseJiraUrl('https://acme.atlassian.net/browse/ENG-1', 'https://acme.atlassian.net')!.key).toBe('ENG-1');
    expect(parseJiraUrl('https://other.atlassian.net/browse/ENG-1', 'https://acme.atlassian.net')).toBeNull();
    // evil.com never passes
    expect(parseJiraUrl('https://evil.com/browse/ENG-1', 'https://acme.atlassian.net')).toBeNull();
    // custom host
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
    // atlassian host but no key
    expect(parseJiraUrl('https://acme.atlassian.net/secure/dashboard')).toBeNull();
  });

  test('deepLinkMarkdown builds [[KEY](url) Title] with encode', async () => {
    const { deepLinkMarkdown } = await import('../panel/view.ts');
    const md = deepLinkMarkdown('ENG-1', 'Fix login', 'https://acme.atlassian.net/browse/ENG-1');
    expect(md).toBe('[[ENG-1](https://acme.atlassian.net/browse/ENG-1) Fix login]');
    // title with special chars should be preserved; url encoded
    const md2 = deepLinkMarkdown('PROJ-123', 'Title with spaces & symbols', 'https://acme.atlassian.net/browse/PROJ-123');
    expect(md2).toContain('PROJ-123');
    expect(md2).toContain('https://acme.atlassian.net/browse/PROJ-123');
    expect(md2).toContain('Title with spaces');
  });

  test('deepLinkMarkdown encodes url', async () => {
    const { deepLinkMarkdown } = await import('../panel/view.ts');
    const urlWithSpace = 'https://acme.atlassian.net/browse/ENG-1?x=a b';
    const md = deepLinkMarkdown('ENG-1', 'T', urlWithSpace);
    // url part should be encoded (no raw space)
    expect(md).not.toContain('a b');
    expect(md).toContain(encodeURI(urlWithSpace).replace(/ /g, '%20') || encodeURIComponent);
  });

  test('paste unfurl degrade — plain link on 401/404 no error toast (source check)', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('panel/main.ts', 'utf8');
    // paste handler must exist
    expect(src).toContain('paste');
    expect(src).toContain('parseJiraUrl');
    expect(src).toContain('host.tracker.get');
    expect(src).toContain('linkCache');
    // 401/404 degrade: no throw, plain link fallback
    // Should check status 401/404 handling
    expect(src).toContain('401');
    expect(src).toContain('404');
    // Should toast Copied [[KEY](url) Title]
    expect(src).toContain('Copied');
    expect(src).toContain('deepLinkMarkdown');
  });

  test('copy link action in detail and palette', async () => {
    const { readFileSync } = await import('node:fs');
    const mainSrc = readFileSync('panel/main.ts', 'utf8');
    expect(mainSrc).toContain('Copy link');
    const viewSrc = readFileSync('panel/view.ts', 'utf8');
    expect(viewSrc).toContain('deepLinkMarkdown');
    expect(viewSrc).toContain('parseJiraUrl');
  });
});
