import { invoke } from "@tauri-apps/api/core";

/** Pending Share-sheet text supplied by Android, consumed once. */
export async function consumeSharedText(): Promise<string | null> {
  try {
    return (await invoke<string | null>("share_consume_text")) ?? null;
  } catch {
    return null;
  }
}

/** Tab requested by a Quick Settings tile, consumed once. */
export async function consumeRequestedTab(): Promise<string | null> {
  try {
    return (await invoke<string | null>("share_consume_requested_tab")) ?? null;
  } catch {
    return null;
  }
}
