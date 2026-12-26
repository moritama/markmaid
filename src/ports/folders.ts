/** 開いたフォルダの識別情報 */
export interface FolderInfo {
  id: number;
  name: string;
}

/** フォルダ一覧の 1 項目 */
export interface FolderEntry {
  name: string;
  relative: string;
  path: string;
  kind: 'folder' | 'file';
}

/** フォルダの 1 段分の読み取り結果 */
export interface FolderListing {
  entries: FolderEntry[];
  truncated: boolean;
}

/** フォルダ操作のポート */
export interface Folders {
  choose(): Promise<FolderInfo | null>;
  restore(): Promise<FolderInfo | null>;
  list(id: number, relative: string): Promise<FolderListing>;
  allowFile(id: number, relative: string): Promise<string>;
}
