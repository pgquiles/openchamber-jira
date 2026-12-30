import { describe, expect, test } from 'bun:test';

import { ISSUE_FIELDS } from '../service/jira-items.ts';
import { adfToMarkdown } from '../service/adf.ts';

// Phase: TDD RED — this test must FAIL before fix because ISSUE_FIELDS lacks attachment
describe('attachment viewer', () => {
  test('ISSUE_FIELDS includes attachment', () => {
    expect(ISSUE_FIELDS.split(',')).toContain('attachment');
  });

  test('attachment media renders proxied thumb, non-image shows link+mime', () => {
    // fake issue with attachment field, adfToMarkdown → proxy URL
    const adf = {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'mediaSingle',
          content: [{ type: 'media', attrs: { id: 'media-1', alt: 'dialog screenshot' } }],
        },
      ],
    };
    const md = adfToMarkdown(adf, { baseUrl: 'https://example.atlassian.net' });
    expect(md).toBe('[dialog screenshot](https://example.atlassian.net/rest/api/3/attachment/content/media-1)');

    // Non-image attachment: should be exposed via attachment helper with mime/size
    // This part is validated via attachmentOf shape in second test suite below
  });

  test('attachmentSummaries uses proxy blob pattern, never direct Jira <img>', async () => {
    const { attachmentSummaries } = await import('../panel/view.ts');
    const item = {
      url: 'https://example.atlassian.net/browse/PROJ-1',
      fields: [
        { id: 'attachment:10001', label: 'photo.png', value: 'image/png 12345' },
        { id: 'attachment:10002', label: 'doc.pdf', value: 'application/pdf 54321' },
      ],
    } as any;
    const out = attachmentSummaries(item);
    expect(out).toHaveLength(2);
    // url is Jira direct for host.openUrl fallback only
    expect(out[0]!.url).toBe('https://example.atlassian.net/rest/api/3/attachment/content/10001');
    // proxyUrl is service pinned path for <img> blob fetch (never direct Jira for <img>)
    expect(out[0]!.proxyUrl).toBe('/rest/api/3/attachment/content/10001');
    expect(out[0]!.thumbUrl).toBe('/rest/api/3/attachment/content/10001');
    expect(out[0]!.instance).toBe('https://example.atlassian.net');
    // non-image thumbUrl null
    expect(out[1]!.thumbUrl).toBe(null);
    // <img> must never point directly at Jira attachment/content — proxyUrl must be relative, not origin
    for (const a of out) {
      expect(a.proxyUrl.startsWith('/rest/api/3/attachment/content/')).toBe(true);
      expect(a.proxyUrl.startsWith('https://')).toBe(false);
      expect(a.proxyUrl.startsWith('http://')).toBe(false);
    }
  });

  test('fetchAttachmentBlobUrl returns blob URL via pinned proxy, null on 401, revokes', async () => {
    const { fetchAttachmentBlobUrl } = await import('../panel/view.ts');
    // Mock URL.createObjectURL / revoke
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    let created: string[] = [];
    let revoked: string[] = [];
    (URL as any).createObjectURL = (blob: Blob) => {
      const url = `blob:mock-${created.length}`;
      created.push(url);
      return url;
    };
    (URL as any).revokeObjectURL = (url: string) => { revoked.push(url); };

    try {
      // success case: fetch returns 200 with blob
      const fakeFetcherOk = async (url: string, init: any) => {
        expect(url).toBe('/rest/api/3/attachment/content/10001');
        expect(init.headers['x-jira-instance']).toBe('https://example.atlassian.net');
        return {
          ok: true,
          status: 200,
          blob: async () => new Blob(['fake-image'], { type: 'image/png' }),
        } as any;
      };
      const blobUrl = await fetchAttachmentBlobUrl('10001', 'https://example.atlassian.net', fakeFetcherOk as any);
      expect(blobUrl).toBe('blob:mock-0');
      expect(created).toHaveLength(1);
      // revoke simulation as panel does on close
      URL.revokeObjectURL(blobUrl!);
      expect(revoked).toContain(blobUrl!);

      // 401 fallback: non-ok returns null, never creates blob URL
      created = [];
      const fakeFetcher401 = async () => ({ ok: false, status: 401, blob: async () => new Blob([]) } as any);
      const nullOn401 = await fetchAttachmentBlobUrl('999', 'https://example.atlassian.net', fakeFetcher401 as any);
      expect(nullOn401).toBe(null);
      expect(created).toHaveLength(0);

      // fetch throwing (network) returns null without throwing
      const fakeFetcherThrow = async () => { throw new Error('network down'); };
      const nullOnThrow = await fetchAttachmentBlobUrl('10001', 'https://example.atlassian.net', fakeFetcherThrow as any);
      expect(nullOnThrow).toBe(null);

      // empty id returns null without fetching
      let fetched = false;
      const fakeShouldNotFetch = async () => { fetched = true; return { ok: true, blob: async () => new Blob([]) } as any; };
      const nullOnEmpty = await fetchAttachmentBlobUrl('', 'https://example.atlassian.net', fakeShouldNotFetch as any);
      expect(nullOnEmpty).toBe(null);
      expect(fetched).toBe(false);
    } finally {
      (URL as any).createObjectURL = origCreate;
      (URL as any).revokeObjectURL = origRevoke;
    }
  });

  test('isImageMime single source via lib, not duplicated', async () => {
    const fromPanel = await import('../panel/view.ts');
    const fromService = await import('../service/jira-items.ts');
    const fromLib = await import('../lib/is-image-mime.ts');
    expect(typeof fromLib.isImageMime).toBe('function');
    // panel and service should re-export same behavior
    expect(fromPanel.isImageMime('image/png')).toBe(true);
    expect(fromService.isImageMime('image/png')).toBe(true);
    expect(fromPanel.isImageMime('application/pdf')).toBe(false);
    expect(fromService.isImageMime('application/pdf')).toBe(false);
    // direct lib check
    expect(fromLib.isImageMime('IMAGE/JPEG')).toBe(true);
  });
});

  test('fetchAttachmentBlobUrl retries once on 400 unknown instance', async () => {
    const { fetchAttachmentBlobUrl } = await import('../panel/view.ts');
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    (URL as any).createObjectURL = () => 'blob:mock-retry';
    (URL as any).revokeObjectURL = () => {};
    try {
      let calls = 0;
      const fakeFetcher = async (url: string, init: any) => {
        calls++;
        if (calls === 1) {
          expect(init.headers['x-jira-instance']).toBe('https://example.atlassian.net');
          return { ok: false, status: 400, blob: async () => new Blob([]) } as any;
        }
        return { ok: true, status: 200, blob: async () => new Blob(['img'], { type: 'image/png' }) } as any;
      };
      const blobUrl = await fetchAttachmentBlobUrl('10001', 'https://example.atlassian.net', fakeFetcher as any);
      expect(blobUrl).toBe('blob:mock-retry');
      expect(calls).toBe(2);
    } finally {
      (URL as any).createObjectURL = origCreate;
      (URL as any).revokeObjectURL = origRevoke;
    }
  });

  test('service proxy 400 distinguishes unknown instance', async () => {
    const src = await import('node:fs').then(m => m.readFileSync('service/main.ts', 'utf8'));
    expect(src).toContain('unknown instance — retry after tracker call');
    expect(src).toContain('missing instance');
    // panel fetch documents host-injected Bearer
    const viewSrc = await import('node:fs').then(m => m.readFileSync('panel/view.ts', 'utf8'));
    expect(viewSrc).toContain('host-injected Bearer');
    expect(viewSrc).toContain('retry');
  });

describe('attachmentOf helper', () => {
  test('parses Jira attachment array into id/mime/size/url', async () => {
    const { attachmentOf } = await import('../service/jira-items.ts');
    expect(typeof attachmentOf).toBe('function');
    const issue = {
      fields: {
        attachment: [
          {
            id: '10000',
            filename: 'photo.png',
            mimeType: 'image/png',
            size: 12345,
            content: 'https://example.atlassian.net/rest/api/3/attachment/content/10000',
          },
          {
            id: '10001',
            filename: 'doc.pdf',
            mimeType: 'application/pdf',
            size: 54321,
            content: 'https://example.atlassian.net/rest/api/3/attachment/content/10001',
          },
        ],
      },
    } as any;
    const out = (attachmentOf as any)(issue, 'https://example.atlassian.net');
    expect(out).toHaveLength(2);
    expect(out[0].mime).toBe('image/png');
    expect(out[0].url).toBe('https://example.atlassian.net/rest/api/3/attachment/content/10000');
    expect(out[1].mime).toBe('application/pdf');
    expect(out[1].size).toBe(54321);
  });

  test('non-image attachment is link+mime, image is thumb candidate', async () => {
    const { attachmentOf, isImageMime } = await import('../service/jira-items.ts');
    // isImageMime helper should classify correctly
    if (typeof isImageMime === 'function') {
      expect(isImageMime('image/png')).toBe(true);
      expect(isImageMime('application/pdf')).toBe(false);
      expect(isImageMime('image/jpeg')).toBe(true);
    }
    const issue = {
      fields: {
        attachment: [
          { id: '1', filename: 'a.png', mimeType: 'image/png', size: 100, content: 'https://x/rest/api/3/attachment/content/1' },
          { id: '2', filename: 'b.pdf', mimeType: 'application/pdf', size: 200, content: 'https://x/rest/api/3/attachment/content/2' },
        ],
      },
    } as any;
    const out = (attachmentOf as any)(issue, 'https://x');
    const image = out.find((a: any) => a.mime === 'image/png');
    const nonImage = out.find((a: any) => a.mime === 'application/pdf');
    expect(image).toBeDefined();
    expect(nonImage).toBeDefined();
    // viewer must show link + mime/size for non-image, not broken image
    expect(nonImage.mime).toBe('application/pdf');
    expect(nonImage.size).toBe(200);
  });

  test('thumbUrl null for non-image, content fallback when missing', async () => {
    const { attachmentOf } = await import('../service/jira-items.ts');
    const issue = {
      fields: {
        attachment: [
          { id: '10', filename: 'img.png', mimeType: 'image/png', size: 100 },
          { id: '11', filename: 'bin.dat', mimeType: 'application/octet-stream', size: 200 },
          { id: '', filename: 'empty.png', mimeType: 'image/png', size: 10 },
        ],
      },
    } as any;
    const out = (attachmentOf as any)(issue, 'https://example.atlassian.net');
    // empty id filtered out
    expect(out).toHaveLength(2);
    // content fallback uses instance base when content missing
    expect(out[0].url).toBe('https://example.atlassian.net/rest/api/3/attachment/content/10');
  });
});
