/** アプリ全体で扱う操作コマンド一覧。 */
export const COMMANDS = [
  'new',
  'open',
  'open-folder',
  'save',
  'save-as',
  'find',
  'toggle-mode',
  'toggle-sidebar',
  'toggle-outline',
  'next-tab',
  'previous-tab',
] as const;

/** 操作コマンドの型。 */
export type Command = (typeof COMMANDS)[number];

const COMMAND_SET: ReadonlySet<string> = new Set(COMMANDS);

/** 値が既知の操作コマンド文字列であるかを判定する。 */
export function isCommand(value: unknown): value is Command {
  return typeof value === 'string' && COMMAND_SET.has(value);
}

/** キーとメニューからの別経路重複実行を抑止する最小間隔（ミリ秒）。 */
const DEDUPE_MS = 300;

/**
 * 1 回のキー操作がキーイベントとメニューイベントの両方から届く場合に備え、
 * 操作ごとに 300 ms 未満の別経路からの重複実行を抑止するゲートを生成する。
 */
export function createCommandGate(
  now: () => number,
): (command: Command, from: 'key' | 'menu') => boolean {
  const last = new Map<Command, { at: number; from: 'key' | 'menu' }>();
  return (command, from) => {
    const t = now();
    const prev = last.get(command);
    if (prev !== undefined && prev.from !== from && t - prev.at < DEDUPE_MS) {
      return false;
    }
    last.set(command, { at: t, from });
    return true;
  };
}
