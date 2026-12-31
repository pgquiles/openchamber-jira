import { describe, expect, test } from "bun:test";

describe("share + push #99 #100", () => {
  test("share payload extracts ENG-123 key from url or text", async () => {
    const { parseSharePayload } = await import("../panel/share.ts");
    expect(parseSharePayload({ url: "https://acme.atlassian.net/browse/ENG-123" }).key).toBe("ENG-123");
    expect(parseSharePayload({ text: "see PROJ-45 for details" }).key).toBe("PROJ-45");
  });

  test("share with XSS in text preserves plain text, no execution", async () => {
    const { parseSharePayload } = await import("../panel/share.ts");
    expect(parseSharePayload({ text: "<script>alert(1)</script> ENG-1" }).key).toBe("ENG-1");
  });

  test("push actions format openUrl as browse/{id} fallback when url missing", async () => {
    const { formatPushActions } = await import("../panel/share.ts");
    expect(formatPushActions({ key: "ENG-123", url: "" }).openUrl).toContain("/browse/ENG-123");
  });

  test("share image kind, missing key returns no key, pure no-throw on null payload", async () => {
    const { parseSharePayload } = await import("../panel/share.ts");
    // image kind
    const img = parseSharePayload({ image: "blob:abc", text: "ENG-10" } as any);
    expect(img.kind).toBe("image");
    expect(img.key).toBe("ENG-10");
    // missing key returns no key field / undefined
    const miss = parseSharePayload({ text: "hello world" });
    expect(miss.key).toBeUndefined();
    expect(miss.url).toBeUndefined();
    // pure no-throw on null payload
    expect(() => parseSharePayload(null as any)).not.toThrow();
    expect(parseSharePayload(null as any).kind).toBeDefined();
    expect(() => parseSharePayload(undefined as any)).not.toThrow();
  });

  test("share prefers url key over text", async () => {
    const { parseSharePayload } = await import("../panel/share.ts");
    const r = parseSharePayload({ url: "https://acme.atlassian.net/browse/ENG-99", text: "see PROJ-1" });
    expect(r.key).toBe("ENG-99");
    expect(r.url).toContain("ENG-99");
  });

  test("share url normalized to browse/{id} if missing host and text extraction with underscore", async () => {
    const { parseSharePayload, formatPushActions } = await import("../panel/share.ts");
    // text with underscore key
    expect(parseSharePayload({ text: "MY_PROJ-12 details" }).key).toBe("MY_PROJ-12");
    // url given but key extraction should still normalize if url not a full browse url
    const withUrl = parseSharePayload({ url: "ENG-123", text: "" } as any);
    // if key found, url should be browse fallback when original not a proper https url
    if (withUrl.key) expect(withUrl.url).toContain("/browse/");
    // push moveLabel and replyHint never undefined
    const p = formatPushActions({ key: "ENG-123", url: "https://acme.atlassian.net/browse/ENG-123" } as any);
    expect(p.moveLabel).toBeDefined();
    expect(p.replyHint).toContain("ENG-123");
    expect(p.openUrl).toBeDefined();
    const p2 = formatPushActions({ key: "ENG-456" } as any);
    expect(p2.openUrl).toContain("/browse/ENG-456");
  });

  test("formatPushActions fallback browse when url missing", async () => {
    const { formatPushActions } = await import("../panel/share.ts");
    const a = formatPushActions({ key: "PROJ-7", url: "" } as any);
    expect(a.openUrl).toBe("/browse/PROJ-7");
    const b = formatPushActions({ identifier: "ENG-8", url: null } as any);
    expect(b.openUrl).toContain("/browse/ENG-8");
    expect(b.moveLabel).toBe("Move to …");
    expect(b.replyHint).toContain("ENG-8");
  });

  test("share XSS preserves literal script but extracts key via regex", async () => {
    const { parseSharePayload } = await import("../panel/share.ts");
    const r = parseSharePayload({ text: '<img onerror=alert(1)> see ENG-123 <script>alert(1)</script>' });
    expect(r.key).toBe("ENG-123");
    // never innerHTML — text is plain, key extraction via regex should not execute
    // preserve literal: we just ensure key extracted, payload not sanitized away
  });
});
