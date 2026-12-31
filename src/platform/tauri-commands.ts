import { listen } from '@tauri-apps/api/event';
import { isCommand, type Command } from '../core/commands';

/** メニュー項目選択時に発火する Tauri イベントを受信し、既知のコマンドのみハンドラへ渡す。 */
export async function onMenuCommand(handler: (command: Command) => void): Promise<void> {
  await listen<unknown>('markmaid://menu', (event) => {
    if (isCommand(event.payload)) handler(event.payload);
  });
}
