import { describe, expect, test } from "bun:test";
import { summarizeForChat } from "../panel/view.ts";
import type { GuestTrackerItem } from "@openchamber/sdk";

const fakeItem = (overrides: Partial<GuestTrackerItem> = {}): GuestTrackerItem =>
  ({
    provider: "ext-jira-tracker",
    id: "10001",
    identifier: "OPS-123",
    title: "Login fails on Safari",
    url: "https://example.test/browse/OPS-123",
    state: { id: "3", name: "In Progress", category: "in-progress" },
    priority: "high",
    container: { id: "OPS", key: "OPS", name: "Ops Project" },
    description: "Steps to reproduce:\n1. Open Safari\n2. Login",
    comments: [
      { id: "1", body: "comment 1 old", createdAt: "2026-01-01T00:00:00Z", author: { name: "Alice", avatarUrl: null } },
      { id: "2", body: "comment 2", createdAt: "2026-01-02T00:00:00Z", author: { name: "Bob", avatarUrl: null } },
      { id: "3", body: "comment 3", createdAt: "2026-01-03T00:00:00Z", author: { name: "Carol", avatarUrl: null } },
      { id: "4", body: "comment 4 newest", createdAt: "2026-01-04T00:00:00Z", author: { name: "Dave", avatarUrl: null } },
      { id: "5", body: "comment 5 newest2", createdAt: "2026-01-05T00:00:00Z", author: { name: "Eve", avatarUrl: null } },
    ],
    updatedAt: "2026-12-17T11:00:00.000Z",
    ...overrides,
  }) as GuestTrackerItem;

const fakeItemWith100Comments = (): GuestTrackerItem => {
  const comments = Array.from({ length: 100 }, (_, i) => ({
    id: String(i + 1),
    body: `comment body ${i + 1} ` + "x".repeat(20_000),
    createdAt: `2026-01-${String((i % 28) + 1).padStart(2, "0")}T00:00:00Z`,
    author: { name: `User${i + 1}`, avatarUrl: null },
  }));
  return fakeItem({ comments } as Partial<GuestTrackerItem>);
};

describe("summarizeForChat", () => {
  test("summarizeForChat includes key, state, 3 newest comments, respects 2MB host cap", () => {
    const item = fakeItem();
    const text = summarizeForChat(item);
    expect(text.includes("OPS-123")).toBe(true);
    expect(text.includes("In Progress")).toBe(true);
    // should include 3 newest comments (ids 3,4,5) and not oldest dropped
    expect(text.includes("comment 3")).toBe(true);
    expect(text.includes("comment 4 newest")).toBe(true);
    expect(text.includes("comment 5 newest2")).toBe(true);
    expect(text.includes("comment 1 old")).toBe(false);

    // 100 comments with large bodies must stay under host 2MB cap -> enforce <1_000_000
    const big = fakeItemWith100Comments();
    const bigText = summarizeForChat(big);
    expect(bigText.length).toBeLessThan(1_000_000);
    expect(bigText.includes("OPS-123")).toBe(true);
  });

  test("summarizeForChat handles empty description as no block", () => {
    const item = fakeItem({ description: null } as any);
    const text = summarizeForChat(item);
    expect(text.includes("OPS-123")).toBe(true);
    // should still have header and not crash
    expect(text.length).toBeGreaterThan(0);
  });
});
