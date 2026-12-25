import { message } from '@tauri-apps/plugin-dialog';
import type { Prompts } from '../ports/prompts';

const SAVE = '保存する';
const DISCARD = '保存しない';
const CANCEL = 'キャンセル';

/** Tauri の dialog プラグインを用いた利用者への確かめと知らせの実装。 */
export const tauriPrompts: Prompts = {
  async confirmUnsaved(fileName) {
    try {
      const answer = await message(
        `「${fileName ?? '無題'}」の変更を保存しますか？\n保存しないと、変更は失われます。`,
        {
          title: 'Markmaid',
          kind: 'warning',
          buttons: { yes: SAVE, no: DISCARD, cancel: CANCEL },
        },
      );
      if (answer === SAVE || answer === 'Yes') return 'save';
      if (answer === DISCARD || answer === 'No') return 'discard';
      return 'cancel';
    } catch {
      // ダイアログ表示に失敗した場合は安全側（何も閉じず・開かない）に倒す
      return 'cancel';
    }
  },

  async notify(text) {
    try {
      await message(text, { title: 'Markmaid', kind: 'info' });
    } catch {
      // 知らせられなくても処理は継続する
    }
  },
};
