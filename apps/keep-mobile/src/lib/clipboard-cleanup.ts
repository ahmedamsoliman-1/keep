export interface PlaintextClipboard {
  read: () => Promise<string>;
  write: (text: string) => Promise<void>;
}

/**
 * Best-effort protection for plaintext the application placed on the OS
 * clipboard. Never clear when reading fails, another app changed the text, or
 * a new copy/owning operation started while the async read was in flight.
 */
export async function clearMatchingClipboard(
  clipboard: PlaintextClipboard,
  expected: string,
  stillOwned: () => boolean,
): Promise<boolean> {
  if (!expected || !stillOwned()) return false;
  try {
    const current = await clipboard.read();
    if (!stillOwned() || current !== expected) return false;
    await clipboard.write("");
    return true;
  } catch {
    return false;
  }
}
