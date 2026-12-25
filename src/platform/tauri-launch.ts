import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

/**
 * 起動の引数や Finder から渡されたファイルを、届くたびに handler に渡す。
 * listen 登録後に取りに行くことで、画面の準備前に届いた分も落とさない。
 */
export async function onOpenFiles(handler: (paths: string[]) => void): Promise<void> {
  const take = async (): Promise<void> => {
    const paths = await invoke<string[]>('take_opened_files');
    if (paths.length > 0) handler(paths);
  };
  await listen('markmaid://open-files', () => void take().catch(() => {}));
  await take();
}
