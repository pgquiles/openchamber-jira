import { describe, expect, test } from "bun:test";

import { branchHintFor, branchSlugOf } from "../panel/view.ts";

describe("branchHintFor", () => {
  test("branchSlugOf sanitizes emoji/slashes and truncates", () => {
    expect(
      branchHintFor({ identifier: "OPS-123", title: "Fix / login 🔥 timeout!!" } as any),
    ).toBe("feature/OPS-123-fix-login-timeout");
    expect(branchSlugOf("a ".repeat(100)).length).toBeLessThanOrEqual(64);
  });
});
