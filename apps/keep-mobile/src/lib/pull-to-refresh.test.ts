import { describe, expect, it } from "vitest";

import { shouldRefresh } from "./pull-to-refresh";

describe("shouldRefresh", () => {
  it("requires the full threshold", () => {
    expect(shouldRefresh(71, 72)).toBe(false);
    expect(shouldRefresh(72, 72)).toBe(true);
    expect(shouldRefresh(130, 72)).toBe(true);
  });
});
