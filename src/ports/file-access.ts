/** ファイルの読み書きとダイアログ。テストではメモリ上の偽物に差し替える */
export interface FileAccess {
  /** 開くファイルを選んでもらう。取り消したら null */
  pickOpenPath(): Promise<string | null>;
  /** 保存先を選んでもらう。取り消したら null */
  pickSavePath(suggestedName: string): Promise<string | null>;
  read(path: string): Promise<Uint8Array>;
  write(path: string, bytes: Uint8Array): Promise<void>;
}
