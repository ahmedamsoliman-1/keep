import { describe, expect, it } from "vitest";

import { generateTotpCode, parseOtpAuthUri } from "./authenticator-entry";

describe("parseOtpAuthUri", () => {
  it("parses a standard otpauth URI into a normalized entry", () => {
    expect(
      parseOtpAuthUri(
        "otpauth://totp/GitHub:octocat@example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA1&digits=6&period=30",
      ),
    ).toMatchObject({
      issuer: "GitHub",
      accountName: "octocat@example.com",
      secret: "JBSWY3DPEHPK3PXP",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
    });
  });
});

describe("generateTotpCode", () => {
  it("matches the RFC 6238 SHA1 test vector at 59 seconds", async () => {
    const snapshot = await generateTotpCode(
      {
        issuer: "Test",
        accountName: "alice",
        secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
        algorithm: "SHA1",
        digits: 8,
        period: 30,
        notes: "",
      },
      59_000,
    );
    expect(snapshot.code).toBe("94287082");
  });
});
