/** 窓の題名・ドロップ・閉じる操作。Tauri の実装は src/platform/tauri-window.ts。 */
export interface AppWindow {
  /** 窓の題名を設定する。 */
  setTitle(title: string): Promise<void>;
  /** ファイルなどが落とされたら、そのパスで handler を呼ぶ。 */
  onDrop(handler: (paths: string[]) => void): Promise<void>;
  /** 閉じる操作のたびに canClose を呼び、true のときだけ窓を閉じる。 */
  guardClose(canClose: () => Promise<boolean>): Promise<void>;
}
