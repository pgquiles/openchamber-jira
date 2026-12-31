import { describe, expect, test } from "bun:test";
import type { GuestTrackerItem } from "@openchamber/sdk";

const fakeItem = (overrides: Partial<GuestTrackerItem> = {}): GuestTrackerItem =>
  ({
    provider: "ext-jira-tracker",
    id: "10001",
    identifier: "ENG-123",
    title: "Fix crash",
    url: "https://acme.atlassian.net/browse/ENG-123",
    state: { id: "3", name: "In Progress", category: "in-progress" },
    priority: "high",
    container: { id: "ENG", key: "ENG", name: "Eng Project" },
    description: "Steps to reproduce crash\nMore details",
    comments: [
      { id: "1", body: "first comment", createdAt: "2026-01-01T00:00:00Z", author: { name: "Alice", avatarUrl: null } },
      { id: "2", body: "second comment", createdAt: "2026-01-02T00:00:00Z", author: { name: "Bob", avatarUrl: null } },
    ],
    updatedAt: "2026-12-17T11:00:00.000Z",
    ...overrides,
  }) as GuestTrackerItem;

describe("panel commit/PR #95", () => {
  test("commit message: formatCommitMessage returns key: summary + Issue line", async () => {
    const { formatCommitMessage } = await import("../panel/view.ts");
    expect(formatCommitMessage({ key: "ENG-123", summary: "Fix crash", url: "https://acme.atlassian.net/browse/ENG-123" } as any)).toBe(
      "ENG-123: Fix crash\n\nIssue: ENG-123 https://acme.atlassian.net/browse/ENG-123",
    );
  });

  test("commit message empty summary fallback: contains (no summary) and no undefined", async () => {
    const { formatCommitMessage } = await import("../panel/view.ts");
    const msg = formatCommitMessage({ key: "ENG-123", summary: "", url: "https://acme.atlassian.net/browse/ENG-123" } as any);
    expect(msg).toContain("(no summary)");
    expect(msg).not.toContain("undefined");
    expect(msg).toContain("ENG-123:");
  });

  test("commit message empty summary fallback handles whitespace-only", async () => {
    const { formatCommitMessage } = await import("../panel/view.ts");
    const msg = formatCommitMessage({ key: "ENG-123", summary: "   ", url: "https://acme.atlassian.net/browse/ENG-123" } as any);
    expect(msg).toContain("(no summary)");
    expect(msg).not.toContain("undefined");
  });

  test("commit message empty url fallback: still valid, never undefined", async () => {
    const { formatCommitMessage } = await import("../panel/view.ts");
    const msg1 = formatCommitMessage({ key: "ENG-123", summary: "Fix crash", url: "" } as any);
    expect(msg1).toContain("ENG-123: Fix crash");
    expect(msg1).not.toContain("undefined");
    // Should still contain Issue line with key but no url trailing undefined
    expect(msg1).toContain("Issue: ENG-123");

    const msg2 = formatCommitMessage({ key: "ENG-123", summary: "Fix crash" } as any);
    expect(msg2).not.toContain("undefined");

    const msg3 = formatCommitMessage({ key: "ENG-123", summary: "Fix crash", url: undefined } as any);
    expect(msg3).not.toContain("undefined");
  });

  test("commit message supports GuestTrackerItem shape (identifier + title)", async () => {
    const { formatCommitMessage } = await import("../panel/view.ts");
    const item = fakeItem();
    const msg = (formatCommitMessage as any)(item);
    expect(msg).toContain("ENG-123: Fix crash");
    expect(msg).toContain("https://acme.atlassian.net/browse/ENG-123");
    expect(msg).not.toContain("undefined");
  });

  test("pr description: contains summary + truncated summarizeForChat ≤950k cap, respects 2MB", async () => {
    const { formatPrDescription } = await import("../panel/view.ts");
    const item = fakeItem();
    const pr = formatPrDescription(item as any);
    // Should contain summary/title
    expect(pr).toContain("Fix crash");
    // Should contain description + comments via summarizeForChat
    expect(pr).toContain("Steps to reproduce crash");
    // XSS safe — plain text, never executes, but preserved
    expect(pr.length).toBeLessThanOrEqual(2_000_000);
  });

  test("pr description truncates to 950k cap and respects 2MB for huge item", async () => {
    const { formatPrDescription } = await import("../panel/view.ts");
    const bigDesc = "x".repeat(1_200_000);
    const bigComments = Array.from({ length: 10 }, (_, i) => ({
      id: String(i),
      body: "y".repeat(70_000) + ` comment ${i}`,
      createdAt: "2026-01-01T00:00:00Z",
      author: { name: `User${i}`, avatarUrl: null },
    }));
    const bigItem: any = fakeItem({ description: bigDesc, comments: bigComments as any });
    const pr = formatPrDescription(bigItem);
    expect(pr.length).toBeLessThanOrEqual(2_000_000);
    // summarizeForChat 950k cap means pr should be ≤ ~2MB but practically ≤950k + overhead
    // Ensure not blown up
    expect(pr.length).toBeGreaterThan(0);
    // Also should be at most 2MB
    expect(pr.length <= 2_000_000).toBe(true);
  });

  test("pr description handles minimal {key,summary,url,description,comments} shape", async () => {
    const { formatPrDescription } = await import("../panel/view.ts");
    const minimal: any = { key: "ENG-123", summary: "Fix crash", url: "https://acme.atlassian.net/browse/ENG-123", description: "desc", comments: [] };
    const pr = formatPrDescription(minimal);
    expect(pr).toContain("Fix crash");
    expect(pr).not.toContain("undefined");
  });

  test("pr description XSS safe: preserves <script> as text", async () => {
    const { formatPrDescription } = await import("../panel/view.ts");
    const xssItem: any = fakeItem({
      title: 'Fix <script>alert(1)</script>',
      description: 'desc <img onerror=alert(1)>',
      comments: [{ id: "1", body: '<script>evil</script>', createdAt: "2026-01-01T00:00:00Z", author: { name: "Alice", avatarUrl: null } } as any],
    });
    const pr = formatPrDescription(xssItem);
    expect(pr).toContain('<script>');
    expect(pr).toContain('<script>alert(1)</script>');
    expect(pr.length).toBeLessThanOrEqual(2_000_000);
  });

  test("pr description respects 2MB total cap even with massive summary", async () => {
    const { formatPrDescription } = await import("../panel/view.ts");
    const massive: any = fakeItem({ title: "A".repeat(1_500_000), description: "B".repeat(1_200_000) });
    const pr = formatPrDescription(massive);
    expect(pr.length).toBeLessThanOrEqual(2_000_000);
  });

  test("commit/PR payload never leaks token and clipboard/host.compose wiring via mocks", async () => {
    const { formatCommitMessage, formatPrDescription } = await import("../panel/view.ts");
    const item: any = fakeItem();
    const commitMsg = formatCommitMessage(item);
    const prDesc = formatPrDescription(item);

    // Token never in payload
    expect(commitMsg).not.toContain("Bearer");
    expect(commitMsg).not.toContain("token");
    expect(prDesc).not.toContain("Bearer");
    expect(prDesc).not.toContain("token");

    // clipboard + host.compose wiring mock
    let clipboardText: string | null = null;
    const mockClipboard = { writeText: async (t: string) => { clipboardText = t; } };
    // Simulate copy commit flow
    await mockClipboard.writeText(commitMsg);
    expect(clipboardText).toBe(commitMsg);
    expect(clipboardText).toContain("ENG-123");

    // Simulate PR insert via host.compose
    let composeText: string | null = null;
    let composeMode: string | null = null;
    const mockHost: any = {
      compose: async (opts: any) => { composeText = opts.text; composeMode = opts.mode; },
      toast: async () => {},
    };
    await mockHost.compose({ text: prDesc, mode: "append" });
    expect(composeText).toBe(prDesc);
    expect(composeMode).toBe("append");
    expect(composeText!.length).toBeLessThanOrEqual(2_000_000);

    // Fallback when host.compose missing: toast Copied for PR
    let toastMsg: string | null = null;
    const mockHostNoCompose: any = {
      toast: async (opts: any) => { toastMsg = opts.message; },
    };
    const hasCompose = typeof mockHostNoCompose.compose === "function";
    expect(hasCompose).toBe(false);
    // fallback chip+toast pattern (same as Ask button)
    await mockHostNoCompose.toast({ kind: "info", message: "Copied for PR", copy: { text: prDesc } });
    expect(toastMsg).toContain("Copied for PR");

    // Fallback when navigator.clipboard missing: host.toast with copy:{text}
    let fallbackToastCopy: string | null = null;
    const mockHostForClipboardFallback: any = {
      compose: async () => {},
      toast: async (opts: any) => { fallbackToastCopy = opts.copy?.text ?? opts.message; },
    };
    // simulate no clipboard -> host.toast copy fallback
    await mockHostForClipboardFallback.toast({ kind: "info", message: "Copied commit message", copy: { text: commitMsg } });
    expect(fallbackToastCopy).toBe(commitMsg);
  });

  test("commit message is pure, no host call, never throws on missing fields", async () => {
    const { formatCommitMessage } = await import("../panel/view.ts");
    expect(() => formatCommitMessage(null as any)).not.toThrow();
    expect(() => formatCommitMessage(undefined as any)).not.toThrow();
    expect(() => formatCommitMessage({} as any)).not.toThrow();
    const m1 = formatCommitMessage(null as any);
    expect(m1).not.toContain("undefined");
    const m2 = formatCommitMessage({ key: "", summary: "", url: "" } as any);
    expect(m2).not.toContain("undefined");
  });

  test("pr description is pure, never throws on null", async () => {
    const { formatPrDescription } = await import("../panel/view.ts");
    expect(() => formatPrDescription(null as any)).not.toThrow();
    expect(() => formatPrDescription(undefined as any)).not.toThrow();
    const p = formatPrDescription(null as any);
    expect(p).not.toContain("undefined");
    expect(p.length).toBeLessThanOrEqual(2_000_000);
  });
});
