import { createDeviceAuthorizationRequestSchema } from "@keephq/api-contract";
import { describe, expect, it } from "vitest";

import { DEVICE_SCOPES } from "./api";

describe("native device authorization scopes", () => {
  it("requests the reviewed 12-scope contract without clipboard receive", () => {
    expect(DEVICE_SCOPES).toHaveLength(12);
    expect(new Set(DEVICE_SCOPES).size).toBe(DEVICE_SCOPES.length);
    expect(DEVICE_SCOPES).toEqual([
      "projects:read",
      "environments:read",
      "variables:read",
      "variables:write",
      "clipboard:read",
      "clipboard:write",
      "passwords:read",
      "passwords:write",
      "authenticator:read",
      "authenticator:write",
      "prompts:read",
      "prompts:write",
    ]);
    expect(DEVICE_SCOPES).not.toContain("clipboard:receive");
    expect(
      createDeviceAuthorizationRequestSchema.safeParse({
        deviceName: "Android test",
        codeChallenge: "x".repeat(43),
        scopes: [...DEVICE_SCOPES],
      }).success,
    ).toBe(true);
  });
});
