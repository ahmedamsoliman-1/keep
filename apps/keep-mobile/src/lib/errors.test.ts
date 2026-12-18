import { KeepApiError } from "@keephq/api-client";
import { describe, expect, it } from "vitest";

import { DEVICE_SCOPES } from "./api";
import {
  describeError,
  isConflict,
  isNetworkError,
  isNotFound,
  isUnauthorized,
} from "./errors";

describe("API error mapping", () => {
  it("maps version conflicts to a refresh instruction", () => {
    const error = new KeepApiError(
      409,
      {
        code: "PASSWORD_VERSION_CONFLICT",
        message: "Version conflict.",
      },
      "request-id",
    );
    expect(describeError(error, "fallback")).toContain(
      "changed on another device",
    );
    expect(isConflict(error)).toBe(true);
    expect(isUnauthorized(error)).toBe(false);
  });

  it("classifies auth, missing items and transport failures", () => {
    const unauthorized = new KeepApiError(
      401,
      { code: "UNAUTHENTICATED", message: "Sign in." },
      "request-id",
    );
    const missing = new KeepApiError(
      404,
      { code: "PROMPT_ITEM_NOT_FOUND", message: "Gone." },
      "request-id",
    );
    expect(isUnauthorized(unauthorized)).toBe(true);
    expect(isNotFound(missing)).toBe(true);
    expect(describeError(missing, "fallback")).toBe(
      "That prompt no longer exists.",
    );
    expect(isNetworkError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isNetworkError(unauthorized)).toBe(false);
  });

  it("only requests scopes the device-authorization contract allows", () => {
    expect(new Set(DEVICE_SCOPES).size).toBe(DEVICE_SCOPES.length);
    expect(DEVICE_SCOPES.length).toBeLessThanOrEqual(15);
    expect(DEVICE_SCOPES).toContain("environments:read");
    expect(DEVICE_SCOPES).toContain("passwords:read");
    expect(DEVICE_SCOPES).toContain("passwords:write");
    expect(DEVICE_SCOPES).toContain("authenticator:read");
    expect(DEVICE_SCOPES).toContain("authenticator:write");
    expect(DEVICE_SCOPES).toContain("prompts:read");
    expect(DEVICE_SCOPES).toContain("prompts:write");
    expect(DEVICE_SCOPES).toContain("apikeys:read");
    expect(DEVICE_SCOPES).toContain("apikeys:write");
    expect(DEVICE_SCOPES).toContain("clipboard:write");
  });
});
