import { message } from '@tauri-apps/plugin-dialog';
import { stat } from '@tauri-apps/plugin-fs';
import type { ExternalChanges } from '../ports/external-changes';

const RELOAD = '読み直す';
const KEEP = 'このまま';

/** Tauri の fs・dialog プラグインを用いた外部変更の検知と確認の実装。 */
export const tauriExternalChanges: ExternalChanges = {
  async stamp(path) {
    try {
      const info = await stat(path);
      return `${info.mtime?.getTime() ?? '-'}:${info.size}`;
    } catch {
      // ファイルが存在しない・読めない場合は「何もしない」側へ倒す
      return null;
    }
  },

  async confirmReload(fileName) {
    try {
      const answer = await message(
        `「${fileName}」がほかのアプリで変更されました。読み直しますか？\n読み直すと、Markmaid での変更は失われます。`,
        {
          title: 'Markmaid',
          kind: 'warning',
          buttons: { ok: RELOAD, cancel: KEEP },
        },
      );
      return answer === RELOAD || answer === 'Ok';
    } catch {
      // 確認ダイアログが出せない場合は内容を失わないよう読み直さない
      return false;
    }
  },
};
