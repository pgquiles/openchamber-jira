import { describe, expect, test } from "bun:test";

// Helper to get today's local YYYY-MM-DD same as widget.ts
const todayLocal = (): string => {
  const d = new Date();
  const y = String(d.getFullYear()).padStart(4, "0");
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
};

describe("panel widget #101 + Siri/Spotlight #102", () => {
  test("widget snapshot counts assigned + dueToday + 2 recent keys", async () => {
    const { formatWidgetSnapshot } = await import("../panel/widget.ts");
    const today = todayLocal();
    const snap = formatWidgetSnapshot([
      { key: "ENG-1", assignee: "me", dueDate: today } as any,
      { key: "ENG-2", assignee: "me" } as any,
    ]);
    expect(snap.assignedCount).toBe(2);
    expect(snap.dueTodayCount).toBe(1);
    expect(snap.recentKeys.length).toBe(2);
    // also check keys are correct
    expect(snap.recentKeys).toEqual(["ENG-1", "ENG-2"]);
  });

  test("widget snapshot dueToday uses fields.dueDate and local TZ fallback", async () => {
    const { formatWidgetSnapshot } = await import("../panel/widget.ts");
    const today = todayLocal();
    const snap = formatWidgetSnapshot([
      { identifier: "ENG-10", fields: [{ id: "due-date", label: "Due date", value: today }] } as any,
      { identifier: "ENG-11", fields: [{ id: "due-date", label: "Due date", value: "2099-01-01" }] } as any,
    ]);
    expect(snap.dueTodayCount).toBe(1);
    expect(snap.assignedCount).toBe(2);
  });

  test("intent response truncates to 2MB and never contains Bearer/token", async () => {
    const { formatIntentResponse } = await import("../panel/widget.ts");
    const huge = "x".repeat(1_100_000);
    const out = formatIntentResponse("show queue", [
      { key: "ENG-1", summary: huge, url: "https://acme.atlassian.net/browse/ENG-1" } as any,
    ]);
    expect(out.length).toBeLessThanOrEqual(2_000_000);
    expect(out).not.toMatch(/Bearer|token/i);
  });

  test("intent response preserves XSS as plain text and includes Q and Issue line", async () => {
    const { formatIntentResponse } = await import("../panel/widget.ts");
    const payload = '<script>alert(1)</script> ENG-1';
    const out = formatIntentResponse(payload, [
      { key: "ENG-1", summary: "Fix crash", url: "https://acme.atlassian.net/browse/ENG-1" } as any,
    ]);
    // XSS payload preserved literally, never stripped — plain text chip
    expect(out).toContain("<script>");
    expect(out).toContain("Q:");
    expect(out).toContain("Issue: ENG-1");
    expect(out.length).toBeLessThanOrEqual(2_000_000);
  });

  test("spotlight index preserves key+title+url for tap → browse/{id} fallback", async () => {
    const { indexSpotlightEntry } = await import("../panel/widget.ts");
    expect(
      indexSpotlightEntry({
        key: "ENG-123",
        summary: "Fix crash",
        url: "https://acme.atlassian.net/browse/ENG-123",
      } as any),
    ).toEqual({
      key: "ENG-123",
      title: "Fix crash",
      url: "https://acme.atlassian.net/browse/ENG-123",
    });
  });

  test("spotlight fallback url uses browse/{id} when url missing", async () => {
    const { indexSpotlightEntry } = await import("../panel/widget.ts");
    const entry = indexSpotlightEntry({ key: "ENG-999", summary: "" } as any);
    expect(entry.key).toBe("ENG-999");
    expect(entry.title).toBe("ENG-999");
    expect(entry.url).toContain("/browse/ENG-999");
  });

  test("widget snapshot recentKeys first 2 keys with identifier shape", async () => {
    const { formatWidgetSnapshot } = await import("../panel/widget.ts");
    const snap = formatWidgetSnapshot([
      { identifier: "PROJ-1", title: "A" } as any,
      { identifier: "PROJ-2", title: "B" } as any,
      { identifier: "PROJ-3", title: "C" } as any,
    ]);
    expect(snap.recentKeys).toEqual(["PROJ-1", "PROJ-2"]);
    expect(snap.assignedCount).toBe(3);
  });

  test("formatWidgetSnapshot is pure and handles empty array", async () => {
    const { formatWidgetSnapshot } = await import("../panel/widget.ts");
    const snap = formatWidgetSnapshot([]);
    expect(snap.assignedCount).toBe(0);
    expect(snap.dueTodayCount).toBe(0);
    expect(snap.recentKeys).toEqual([]);
  });
});
