import { invoke } from '@tauri-apps/api/core';
import type { RestoredTabs, TabHistory } from '../ports/history';

/** 前回のタブの記録（Tauri のコマンド restore_tabs・remember_tabs） */
export const tauriHistory: TabHistory = {
  restoreTabs: () => invoke<RestoredTabs>('restore_tabs'),
  rememberTabs: async (paths, active) => {
    await invoke('remember_tabs', { paths, active });
  },
};
