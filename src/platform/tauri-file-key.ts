import { invoke } from '@tauri-apps/api/core';

/** 同じファイルなら同じ文字列。分からない・開くことを許していないファイルは null */
export async function tauriFileKey(path: string): Promise<string | null> {
  try {
    return (await invoke<string | null>('file_key', { path })) ?? null;
  } catch {
    return null;
  }
}
