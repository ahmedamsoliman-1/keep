import { describe, expect, it } from "vitest";

import { keyHealthFromExpiries } from "./overview";

describe("keyHealthFromExpiries", () => {
  const now = new Date("2026-12-17T12:00:00.000Z");

  it("buckets expired, soon and active dates", () => {
    const health = keyHealthFromExpiries(
      ["2026-12-16", "2026-12-20", "2024-01-01", "2027-03-01", null, ""],
      now,
    );
    expect(health.expired).toBe(2);
    expect(health.soon).toBe(1);
    expect(health.active).toBe(1);
  });

  it("counts today as expiring soon, not expired", () => {
    const health = keyHealthFromExpiries(["2026-12-17"], now);
    expect(health).toEqual({ active: 0, soon: 1, expired: 0 });
  });

  it("ignores keys without an expiry date", () => {
    expect(keyHealthFromExpiries([null, ""], now)).toEqual({
      active: 0,
      soon: 0,
      expired: 0,
    });
  });
});
