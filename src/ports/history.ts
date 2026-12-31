/** 前回のタブの復元の結果 */
export interface RestoredTabs {
  paths: string[];
  active: string | null;
  missing: number;
}

/** 前回のタブの記録と復元を行うポート */
export interface TabHistory {
  restoreTabs(): Promise<RestoredTabs>;
  rememberTabs(paths: string[], active: string | null): Promise<void>;
}
