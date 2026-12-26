import { listen } from '@tauri-apps/api/event';

/** macOS のメニューの「タブを閉じる」（Cmd+W）を受ける。 */
export async function onCloseTab(handler: () => void): Promise<void> {
  await listen('markmaid://close-tab', () => handler());
}
