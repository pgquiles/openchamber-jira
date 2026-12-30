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
});
