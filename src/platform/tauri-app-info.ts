import { getVersion } from '@tauri-apps/api/app';

/** アプリの版（tauri.conf.json の version。元は package.json）。権限は core:default に含まれる */
export const appVersion = (): Promise<string> => getVersion();
