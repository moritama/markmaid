import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { FolderInfo } from '../ports/folders';
import type { MissingItem, Recent } from '../ports/recent';

/** イベントのペイロードが MissingItem の形を満たすかを検証する。 */
const isMissing = (v: unknown): v is MissingItem => {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (o['kind'] === 'file' || o['kind'] === 'folder') && typeof o['name'] === 'string';
};

/** Tauri バックエンドと通信して最近使ったファイル・フォルダを管理する実装。 */
export const tauriRecent: Recent = {
  rememberFile: async (path) => {
    await invoke('remember_file', { path });
  },
  takeFolder: async () => (await invoke<FolderInfo | null>('take_recent_folder')) ?? null,
  onFolder: async (handler) => {
    await listen('markmaid://recent-folder', () => handler());
  },
  onMissing: async (handler) => {
    await listen<unknown>('markmaid://recent-missing', (e) => {
      if (isMissing(e.payload)) handler(e.payload);
    });
  },
};
