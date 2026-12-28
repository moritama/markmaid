import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { isCommand, type Command } from '../core/commands';

/** メニュー項目選択時に発火する Tauri イベントを受信し、既知のコマンドのみハンドラへ渡す。 */
export async function onMenuCommand(handler: (command: Command) => void): Promise<void> {
  await listen<unknown>('markmaid://menu', (event) => {
    if (isCommand(event.payload)) handler(event.payload);
  });
}

/** Rust 側メニューの「一覧を出す・隠す」項目の有効・無効を切り替える。 */
export async function setFolderMenu(open: boolean): Promise<void> {
  await invoke('set_folder_menu', { open });
}
