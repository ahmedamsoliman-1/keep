import { describe, expect, it } from "vitest";

import {
  daysUntilExpiry,
  expiryStatus,
  formatExpiry,
  maskKey,
  normalizeExpiryDate,
} from "./api-key-entry";

describe("normalizeExpiryDate", () => {
  it("accepts only valid YYYY-MM-DD strings", () => {
    expect(normalizeExpiryDate("2027-02-28")).toBe("2027-02-28");
    expect(normalizeExpiryDate(" 2027-02-28 ")).toBe("2027-02-28");
    expect(normalizeExpiryDate("2027-13-01")).toBeNull();
    expect(normalizeExpiryDate("02/2027")).toBeNull();
    expect(normalizeExpiryDate(null)).toBeNull();
    expect(normalizeExpiryDate(undefined)).toBeNull();
  });
});

describe("expiryStatus", () => {
  it("classifies expiry states relative to today", () => {
    expect(expiryStatus(null)).toBe("none");
    expect(expiryStatus("1999-12-31")).toBe("expired");
    expect(expiryStatus("2999-12-31")).toBe("active");
  });

  it("counts days until the end of the expiry date", () => {
    const now = new Date("2026-12-07T10:00:00Z");
    expect(daysUntilExpiry("2026-12-07", now)).toBe(0);
    expect(daysUntilExpiry("2026-12-06", now)).toBeLessThan(0);
    expect(daysUntilExpiry("2026-12-08", now)).toBe(1);
  });
});

describe("formatExpiry", () => {
  it("renders human-friendly expiry text", () => {
    const now = new Date(2026, 11, 7);
    expect(formatExpiry(null, now)).toBe("No expiry");
    expect(formatExpiry("2026-12-06", now)).toBe("Expired Dec 6, 2026");
    expect(formatExpiry("2026-12-08", now)).toBe("Expires tomorrow");
    expect(formatExpiry("2026-12-20", now)).toBe("Expires in 13 days");
    expect(formatExpiry("2027-06-01", now)).toBe("Expires Jun 1, 2027");
  });
});

describe("maskKey", () => {
  it("reveals only the first and last four characters", () => {
    expect(maskKey("")).toBe("—");
    expect(maskKey("short")).toBe("•••••");
    expect(maskKey("sk_live_abcdefgh12345678")).toBe(
      "sk_l••••••••••••••••5678",
    );
  });
});
