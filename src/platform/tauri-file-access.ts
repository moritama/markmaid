import { open, save } from '@tauri-apps/plugin-dialog';
import { readFile, writeFile } from '@tauri-apps/plugin-fs';
import type { FileAccess } from '../ports/file-access';

const FILTERS = [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }];

/** 読み書きできるのは、ダイアログで選ばれたファイルだけ（dialog プラグインが 1 件ずつ許可する） */
export const tauriFileAccess: FileAccess = {
  pickOpenPath: () => open({ multiple: false, directory: false, filters: FILTERS }),
  pickSavePath: (suggestedName) => save({ defaultPath: suggestedName, filters: FILTERS }),
  read: (path) => readFile(path),
  write: (path, bytes) => writeFile(path, bytes),
};
