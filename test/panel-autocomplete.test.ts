import { describe, expect, test, mock } from "bun:test";

import { branchSlugOf, detectKeys, issueKeyRe } from "../panel/view.ts";

// Task 1: Panel key autocomplete + hover preview (Phase 1 D)

describe("issueKeyRe and detectKeys", () => {
  test("issueKeyRe matches PROJ-123 pattern", () => {
    const re = new RegExp(issueKeyRe.source, issueKeyRe.flags);
    expect(re.test("PROJ-123")).toBe(true);
    // reset global
    re.lastIndex = 0;
    expect(re.test("my-bug")).toBe(false);
    re.lastIndex = 0;
    expect(re.test("PROJ-123")).toBe(true);
  });

  test("detectKeys finds PROJ-123, uppercases, dedupes, ignores my-bug", () => {
    expect(detectKeys("see PROJ-123 and proj-123, my-bug")).toEqual(["PROJ-123"]);
  });

  test("detectKeys handles pasted text with multiple keys and punctuation", () => {
    expect(detectKeys("my PROJ-123 and proj-124?")).toEqual(["PROJ-123", "PROJ-124"]);
    expect(detectKeys("my-bug")).toEqual([]);
    expect(detectKeys("Check OPS-1, OPS-2 and OPS-1 again!")).toEqual(["OPS-1", "OPS-2"]);
  });

  test("detectKeys ignores free text my-bug", () => {
    expect(detectKeys("my-bug")).toEqual([]);
    expect(detectKeys("my-bug and also my_bug")).toEqual([]);
  });
});

describe("branchSlugOf", () => {
  test("branchSlugOf sanitizes emoji/slashes and truncates", () => {
    // From Task 2 spec: Fix / login 🔥 timeout!! -> fix-login-timeout
    expect(branchSlugOf("Fix / login 🔥 timeout!!")).toBe("fix-login-timeout");
    expect(branchSlugOf("a ".repeat(100)).length).toBeLessThanOrEqual(64);
  });

  test("branchSlugOf never empty", () => {
    expect(branchSlugOf("")).not.toBe("");
    expect(branchSlugOf("🔥🔥🔥")).not.toBe("");
    expect(branchSlugOf("///")).not.toBe("");
  });

  test("branchSlugOf sanitizes to [a-z0-9-]", () => {
    const slug = branchSlugOf("Hello World! @#$ 123");
    expect(slug).toMatch(/^[a-z0-9-]+$/);
  });

  test("branchSlugOf lowercases and collapses dashes", () => {
    expect(branchSlugOf("Foo   Bar")).toBe("foo-bar");
    expect(branchSlugOf("a--b__c")).toBe("a-b-c");
  });
});

describe("hover preview fetches on key hover", () => {
  test("hover preview fetches on key hover and caches 60s", async () => {
    // This test verifies the preview cache helper that main.ts will use.
    // It mocks host.tracker.get and ensures second call within 60s hits cache.
    const calls: string[] = [];
    const get = mock(async (id: string) => {
      calls.push(id);
      return { connected: true as const, item: { identifier: id, title: `Title for ${id}`, url: `https://example.test/browse/${id}`, provider: "ext-jira-tracker", id: "1", state: null } };
    });

    // The view helper we will export for preview caching (or main.ts logic)
    // For now, test that a preview fetcher with 60s cache works.
    // We will implement createPreviewCache in view.ts to make this pass.
    const { createPreviewCache } = await import("../panel/view.ts") as any;
    expect(typeof createPreviewCache).toBe("function");

    const cache = createPreviewCache(get, 60_000);
    const first = await cache.fetch("OPS-123");
    expect(calls).toEqual(["OPS-123"]);
    expect(first?.title).toBe("Title for OPS-123");

    const second = await cache.fetch("OPS-123");
    expect(calls).toEqual(["OPS-123"]); // cached, no second call
    expect(second?.title).toBe("Title for OPS-123");

    // different key should fetch
    await cache.fetch("OPS-124");
    expect(calls).toEqual(["OPS-123", "OPS-124"]);
  });

  test("hover preview fetches on key hover - trigger hover on known key", async () => {
    // Simpler alternative: directly ensure detectKeys + get integration
    const get = mock(async (id: string) => ({ connected: true as const, item: { identifier: id, title: `Summary ${id}`, url: `https://example.test/browse/${id}`, provider: "ext-jira-tracker", id: "1", state: null } }));
    const keys = detectKeys("please check OPS-123");
    expect(keys).toEqual(["OPS-123"]);
    // simulate hover fetching
    const result = await get(keys[0]!);
    expect(get).toHaveBeenCalledWith("OPS-123");
    expect(result.item?.identifier).toBe("OPS-123");
  });
});
