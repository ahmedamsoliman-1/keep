import { describe, expect, it } from "vitest";

import {
  groupCode,
  hostFromUrl,
  initials,
  passwordStrength,
  relativeTime,
  safeHttpUrl,
  scopeLabel,
  tagsFromInput,
} from "./format";

describe("mobile formatting", () => {
  it("formats relative times without future dates", () => {
    const now = Date.parse("2026-05-01T12:00:00Z");
    expect(relativeTime("2026-05-01T11:59:30Z", now)).toBe("just now");
    expect(relativeTime("2026-05-01T11:55:00Z", now)).toBe("5m ago");
    expect(relativeTime("2026-05-01T09:00:00Z", now)).toBe("3h ago");
    expect(relativeTime("2026-04-29T12:00:00Z", now)).toBe("2d ago");
    expect(relativeTime(null, now)).toBe("");
  });

  it("groups authenticator codes for readability", () => {
    expect(groupCode("123456")).toBe("123 456");
    expect(groupCode("12345678")).toBe("1234 5678");
  });

  it("derives safe hostnames and initials", () => {
    expect(hostFromUrl("https://www.github.com/login")).toBe("github.com");
    expect(hostFromUrl("github.com")).toBe("github.com");
    expect(hostFromUrl("not a url")).toBe("not a url");
    expect(initials("Ada Lovelace")).toBe("AL");
    expect(initials("")).toBe("•");
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("https://keep.aamsdn.space")).toBe(
      "https://keep.aamsdn.space/",
    );
  });

  it("cleans tags deterministically", () => {
    expect(tagsFromInput(" work, Work, personal , ,admin ")).toEqual([
      "work",
      "personal",
      "admin",
    ]);
  });

  it("describes device scopes for the settings screen", () => {
    expect(scopeLabel("passwords:read")).toBe("Read passwords");
    expect(scopeLabel("clipboard:receive")).toBe("Receive shared clipboard");
    expect(scopeLabel("prompts:write")).toBe("Manage prompts");
  });

  it("scores password strength without throwing on empty input", () => {
    expect(passwordStrength("").label).toBe("Empty");
    expect(passwordStrength("short").score).toBeLessThan(3);
    expect(passwordStrength("A-longer-password-123!").score).toBe(4);
  });
});
