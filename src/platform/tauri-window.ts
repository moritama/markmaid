import { getCurrentWindow } from '@tauri-apps/api/window';
import type { AppWindow } from '../ports/app-window';

/** Tauri の現在の窓に対する題名・ドロップ・閉じる操作の実装を生成する。 */
export function createTauriWindow(): AppWindow {
  const win = getCurrentWindow();
  return {
    setTitle: (title) => win.setTitle(title),

    onDrop: async (handler) => {
      await win.onDragDropEvent((event) => {
        if (event.payload.type === 'drop') {
          handler(event.payload.paths);
        }
      });
    },

    guardClose: async (canClose) => {
      let asking = false;
      await win.onCloseRequested(async (event) => {
        // 先に既定の終了を止めておき、閉じてよいと確認できたときだけ自分で destroy する
        event.preventDefault();
        if (asking) return;
        asking = true;
        try {
          if (await canClose()) {
            await win.destroy();
          }
        } catch {
          // 閉じられない場合は窓を残す
        } finally {
          asking = false;
        }
      });
    },
  };
}
