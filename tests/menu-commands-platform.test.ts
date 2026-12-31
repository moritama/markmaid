import { beforeEach, describe, expect, it, vi } from 'vitest';

// 指示書 §5.2（src/platform/tauri-commands.ts）を、Tauri の listen・invoke を偽物に差し替えて動かして確かめる。
// イベントの名前・コマンドの名前を定数にしても、引数を { open: x } と書いても通るように、文字ではなく呼ばれ方を見る
// （テストレビューへの対応。tests/dirty-marks-wiring.test.ts も src/platform/ を偽物の Tauri で動かしている）。
// 失敗したときに Promise を失敗させるか、中で受けるかは決めない（main.ts が止まらないことは tests/menu-wiring.test.ts で見る）。

type Listener = (event: { event: string; id: number; payload: unknown }) => void;
const t = vi.hoisted(() => ({
  listens: [] as { name: string; handler: (event: { event: string; id: number; payload: unknown }) => void }[],
  invokes: [] as { cmd: string; args: unknown }[],
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, handler: Listener): Promise<() => void> => {
    t.listens.push({ name, handler });
    return () => {};
  },
}));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (cmd: string, args?: unknown): Promise<unknown> => {
    t.invokes.push({ cmd, args });
    return null;
  },
}));

beforeEach(() => {
  vi.resetModules();
  t.listens = [];
  t.invokes = [];
});

const load = async (): Promise<typeof import('../src/platform/tauri-commands')> => import('../src/platform/tauri-commands');
const send = (payload: unknown): void => {
  for (const l of t.listens.filter((x) => x.name === 'markmaid://menu')) l.handler({ event: 'markmaid://menu', id: 1, payload });
};

describe('onMenuCommand（§5.2）', () => {
  it('Tauri のイベント markmaid://menu を受け、10 個の操作の名前を、そのまま関数に渡す', async () => {
    const { onMenuCommand } = await load();
    const got: string[] = [];
    await onMenuCommand((c: string) => got.push(c));
    expect(t.listens.map((l) => l.name)).toEqual(['markmaid://menu']);
    const all = ['new', 'open', 'open-folder', 'save', 'save-as', 'find', 'toggle-mode', 'toggle-sidebar', 'next-tab', 'previous-tab'];
    for (const c of all) send(c);
    expect(got).toEqual(all);
  });

  it('知らない名前・文字列でないものは捨てる（関数を呼ばず、落ちない）', async () => {
    const { onMenuCommand } = await load();
    const got: unknown[] = [];
    await onMenuCommand((c: unknown) => got.push(c));
    for (const p of ['unknown', 'markmaid-quit', 'markmaid-close-tab', '', 'SAVE', null, undefined, 1, ['save'], { command: 'save' }]) {
      expect(() => send(p)).not.toThrow();
    }
    expect(got).toEqual([]);
  });
});

// T08 で書き換えた。前は「setFolderMenu がコマンド set_folder_menu を { open } で呼ぶ」。
// §5.6「使わなくなる…setFolderMenu（src/platform/tauri-commands.ts）を消す」（設計メモ T08「期待値を変えた既存テスト」）
describe('setFolderMenu は無い（§5.6）', () => {
  it('setFolderMenu を export せず、読み込んでも set_folder_menu を呼ばない', async () => {
    const mod: Record<string, unknown> = { ...(await load()) };
    expect(Object.keys(mod)).not.toContain('setFolderMenu');
    expect(t.invokes.filter((i) => i.cmd === 'set_folder_menu')).toEqual([]);
  });
});
