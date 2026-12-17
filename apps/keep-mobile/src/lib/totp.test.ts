import { describe, expect, it } from "vitest";

import { normalizeAuthenticatorEntry } from "./entries";
import {
  decodeBase32,
  generateTotpCode,
  parseOtpAuthUri,
  validateTotpEntry,
} from "./totp";

const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

function entry(overrides: Record<string, unknown> = {}) {
  return normalizeAuthenticatorEntry({
    issuer: "Example",
    accountName: "alice@example.com",
    secret: RFC_SECRET,
    algorithm: "SHA1",
    digits: 8,
    period: 30,
    notes: "",
    ...overrides,
  });
}

describe("TOTP", () => {
  it("decodes base32 the same way as the web client", () => {
    const bytes = decodeBase32("JBSWY3DPEHPK3PXP");
    expect(Array.from(bytes.slice(0, 1))).toEqual([0x48]);
    expect(bytes.length).toBeGreaterThan(8);
  });

  it("matches RFC 6238 SHA-1 vectors", async () => {
    const vectors: Array<[number, string]> = [
      [59_000, "94287082"],
      [1_111_111_109_000, "07081804"],
      [1_111_111_111_000, "14050471"],
      [1_234_567_890_000, "89005924"],
      [2_000_000_000_000, "69279037"],
    ];
    for (const [now, expected] of vectors) {
      const snapshot = await generateTotpCode(entry(), now);
      expect(snapshot.code).toBe(expected);
    }
  });

  it("returns the 6-digit code and countdown for default accounts", async () => {
    const snapshot = await generateTotpCode(entry({ digits: 6 }), 59_000);
    expect(snapshot.code).toBe("287082");
    expect(snapshot.remainingSeconds).toBe(1);
  });

  it("supports SHA-256 accounts", async () => {
    const snapshot = await generateTotpCode(
      entry({ algorithm: "SHA256", digits: 8 }),
      59_000,
    );
    expect(snapshot.code).toMatch(/^\d{8}$/u);
  });

  it("parses standard otpauth links", () => {
    const parsed = parseOtpAuthUri(
      "otpauth://totp/GitHub:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA256&digits=7&period=60",
    );
    expect(parsed.issuer).toBe("GitHub");
    expect(parsed.accountName).toBe("alice@example.com");
    expect(parsed.secret).toBe("JBSWY3DPEHPK3PXP");
    expect(parsed.algorithm).toBe("SHA256");
    expect(parsed.digits).toBe(7);
    expect(parsed.period).toBe(60);
  });

  it("rejects malformed links and secrets", async () => {
    expect(() => parseOtpAuthUri("https://example.com")).toThrow();
    expect(() =>
      parseOtpAuthUri("otpauth://totp/Example?issuer=Example"),
    ).toThrow();
    expect(() => decodeBase32("not*base32")).toThrow();
    expect(await validateTotpEntry(entry({ secret: "!!!!" }))).toBe(false);
    expect(await validateTotpEntry(entry())).toBe(true);
  });
});
