import { describe, expect, it, vi } from "vitest";

import { clearMatchingClipboard } from "./clipboard-cleanup";

function clipboard(initial: string) {
  const state = { current: initial };
  return {
    get value() {
      return state.current;
    },
    read: vi.fn(() => Promise.resolve(state.current)),
    write: vi.fn((text: string) => {
      state.current = text;
      return Promise.resolve();
    }),
  };
}

describe("best-effort OS clipboard cleanup", () => {
  it("clears the expected plaintext while ownership remains current", async () => {
    const os = clipboard("private value");
    await expect(
      clearMatchingClipboard(os, "private value", () => true),
    ).resolves.toBe(true);
    expect(os.value).toBe("");
    expect(os.write).toHaveBeenCalledOnce();
  });

  it("never erases a newer value copied by another app", async () => {
    const os = clipboard("new value");
    await expect(
      clearMatchingClipboard(os, "old value", () => true),
    ).resolves.toBe(false);
    expect(os.value).toBe("new value");
    expect(os.write).not.toHaveBeenCalled();
  });

  it("does not clear if a newer application copy starts during the read", async () => {
    const os = clipboard("same value");
    let owned = true;
    os.read.mockImplementation(() => {
      owned = false;
      return Promise.resolve(os.value);
    });
    await expect(
      clearMatchingClipboard(os, "same value", () => owned),
    ).resolves.toBe(false);
    expect(os.value).toBe("same value");
    expect(os.write).not.toHaveBeenCalled();
  });

  it("fails closed when the native clipboard cannot be read or cleared", async () => {
    const unreadable = clipboard("private value");
    unreadable.read.mockRejectedValue(
      new Error("native clipboard unavailable"),
    );
    await expect(
      clearMatchingClipboard(unreadable, "private value", () => true),
    ).resolves.toBe(false);
    expect(unreadable.value).toBe("private value");

    const unwritable = clipboard("private value");
    unwritable.write.mockRejectedValue(new Error("write failed"));
    await expect(
      clearMatchingClipboard(unwritable, "private value", () => true),
    ).resolves.toBe(false);
    expect(unwritable.value).toBe("private value");
  });

  it("does not inspect the OS clipboard after revocation or for empty text", async () => {
    const os = clipboard("private value");
    await expect(
      clearMatchingClipboard(os, "private value", () => false),
    ).resolves.toBe(false);
    await expect(clearMatchingClipboard(os, "", () => true)).resolves.toBe(
      false,
    );
    expect(os.read).not.toHaveBeenCalled();
    expect(os.write).not.toHaveBeenCalled();
  });
});
