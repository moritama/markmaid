import { invoke } from '@tauri-apps/api/core';
import type { FolderInfo, FolderListing, Folders } from '../ports/folders';

/** Tauri コマンドを通じたフォルダ選択・読み取りの実装 */
export const tauriFolders: Folders = {
  choose: async () => (await invoke<FolderInfo | null>('choose_folder')) ?? null,
  restore: async () => (await invoke<FolderInfo | null>('restore_folder')) ?? null,
  list: (id, relative) => invoke<FolderListing>('list_folder', { id, relative }),
  allowFile: (id, relative) => invoke<string>('allow_folder_file', { id, relative }),
};
