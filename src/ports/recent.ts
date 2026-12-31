import type { FolderInfo } from './folders';

/** 最近使った一覧から見つからなくなった項目の情報。 */
export interface MissingItem {
  kind: 'file' | 'folder';
  name: string;
}

/** 最近使ったファイル・フォルダの記録とメニューイベントを扱うポート。 */
export interface Recent {
  rememberFile(path: string): Promise<void>;
  takeFolder(): Promise<FolderInfo | null>;
  onFolder(handler: () => void): Promise<void>;
  onMissing(handler: (item: MissingItem) => void): Promise<void>;
}
