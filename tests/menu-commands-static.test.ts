// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// T05（指示書 §5.2、§2「今あるテストを壊さない」）のうち、Tauri を動かさないと試せない画面側の部品
// （src/platform/tauri-commands.ts）と、main.ts の import の形を、ソースの文字を読んで確かめる
// （tests/tabs-static.test.ts と同じやり方。このファイルでは src/platform/ を import しない）。
// 動き（メニューから届いた操作が、キーと同じことをする）は tests/menu-wiring.test.ts で、偽物の onMenuCommand を使って確かめる。

// Vitest の実行場所（リポジトリ直下）から数える
const repo = process.cwd();
const read = (...p: string[]): string => readFileSync(path.resolve(repo, ...p), 'utf8');
/** コメントを除く。文字列（"…"・'…'・`…`）の中の // は残す（'markmaid://menu' を壊さない） */
const stripTsComments = (src: string): string =>
  src.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => (m.startsWith('/') ? '' : m));

const commandsFile = path.resolve(repo, 'src', 'platform', 'tauri-commands.ts');
const source = (): string => {
  expect(existsSync(commandsFile), 'src/platform/tauri-commands.ts が無い').toBe(true);
  return existsSync(commandsFile) ? stripTsComments(readFileSync(commandsFile, 'utf8')) : '';
};

describe('src/platform/tauri-commands.ts（§5.2）', () => {
  it('onMenuCommand と setFolderMenu を export する', () => {
    const src = source();
    expect(src).toMatch(/export\s+(?:async\s+function\s+onMenuCommand|function\s+onMenuCommand|const\s+onMenuCommand)\b/);
    expect(src).toMatch(/export\s+(?:async\s+function\s+setFolderMenu|function\s+setFolderMenu|const\s+setFolderMenu)\b/);
  });

  it('onMenuCommand は、Tauri のイベント markmaid://menu を listen し、isCommand で知らない名前を捨てる', () => {
    const src = source();
    expect(src).toMatch(/import\s*\{[^}]*\blisten\b[^}]*\}\s*from\s*['"]@tauri-apps\/api\/event['"]/);
    expect(src).toMatch(/\blisten\s*(?:<[^>]*>)?\s*\(/);
    // イベントの名前と中身の扱いは tests/menu-commands-platform.test.ts で動かして確かめる（名前を定数にしてもよい）
    expect(src).toMatch(/import\s*\{[^}]*\bisCommand\b[^}]*\}\s*from\s*['"]\.\.\/core\/commands['"]/);
    expect(src).toMatch(/\bisCommand\s*\(/);
    expect(src).toMatch(/\.payload\b/);
  });

  it('setFolderMenu は、コマンド set_folder_menu を { open } で呼ぶ', () => {
    const src = source();
    expect(src).toMatch(/import\s*\{[^}]*\binvoke\b[^}]*\}\s*from\s*['"]@tauri-apps\/api\/core['"]/);
    expect(src).toMatch(/\binvoke\s*(?:<[^>]*>)?\s*\(/);
    // コマンドの名前と引数は tests/menu-commands-platform.test.ts で動かして確かめる（定数・{ open: x } でもよい）
  });

  it('自動の送信や外との通信をしない（fetch・WebSocket・XMLHttpRequest を使わない。H13）', () => {
    expect(source()).not.toMatch(/\bfetch\s*\(|WebSocket|XMLHttpRequest|sendBeacon/);
  });
});

describe('今あるファイルには足さない（§2「今あるテストを壊さない」、§6 T05 の注意）', () => {
  it('tauri-menu.ts・tauri-launch.ts・tauri-window.ts に、メニューの操作と set_folder_menu を足さない', () => {
    for (const f of ['tauri-menu.ts', 'tauri-launch.ts', 'tauri-window.ts']) {
      expect(read('src', 'platform', f), f).not.toMatch(/onMenuCommand|setFolderMenu|markmaid:\/\/menu|set_folder_menu/);
    }
  });

  it('src/core/commands.ts は Tauri にも画面にも頼らない（H1）', () => {
    const src = stripTsComments(read('src', 'core', 'commands.ts'));
    expect(src).not.toMatch(/@tauri-apps|from\s*['"]\.\.\/(?:ui|platform)\//);
    expect(src).not.toMatch(/\b(?:document|window)\s*\./);
  });
});

describe('main.ts のつなぎ（§5.2「キー・メニューのどちらも同じ関数で行う」）', () => {
  const main = (): string => stripTsComments(read('src', 'main.ts'));

  it('onMenuCommand・setFolderMenu を ./platform/tauri-commands から、createCommandGate を ./core/commands から使う', () => {
    const src = main();
    expect(src).toMatch(/from\s*['"]\.\/platform\/tauri-commands['"]/);
    expect(src).toMatch(/from\s*['"]\.\/core\/commands['"]/);
    expect(src).toMatch(/\bonMenuCommand\s*\(/);
    expect(src).toMatch(/\bsetFolderMenu\s*\(/);
    expect(src).toMatch(/\bcreateCommandGate\s*\(/);
  });

  it('createCommandGate は 1 つだけ作る（キーとメニューが同じ記録を見る）', () => {
    expect([...main().matchAll(/\bcreateCommandGate\s*\(/g)]).toHaveLength(1);
  });
});
