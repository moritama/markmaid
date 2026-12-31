import { readFileSync } from 'node:fs';
import path from 'node:path';
import { EditorView } from 'codemirror';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Command } from '../src/core/commands';

// 指示書 §5.4（メニューとキー）・§5.3（印、編集モードで目次が変わる時）と §6 T05 の受け入れ条件のうち、
// main.ts のつなぎを、index.html と main.ts を本物のまま動かして確かめる（tests/menu-wiring.test.ts と同じやり方）。
// - メニュー・キー・ボタンのどれでも目次を出し入れできる。1 回のキー操作（キーとメニューの両方から届く）で 2 回動かない
//   （T08 で、ボタンを目次の段の見出し #outline-header に、aria-pressed を aria-expanded に替えた。設計メモ T08）
// - フォルダを開いていなくても、メニューとキーで出せる
// - 編集モードで見出しを書き換えると、表示画面と同じ時に目次も変わる
// - スクロールと、押した見出しに印が付く（つなぎの確かめ。細かい規則は tests/outline-current.test.ts）
// Tauri に頼る src/platform/ の部品は、同じ形の偽物に差し替える。メニューから届く操作は、onMenuCommand に渡した関数を直に呼ぶ。
// jsdom の navigator.platform は空なので、main.ts は macOS ではない（Ctrl）として動く。
// キーとメニューの重なりの判定に使う時計（performance.now・Date.now）は、手で進める時計に差し替える（実際の時間は待たない）。
// jsdom には大きさが無いので、.preview-pane の scrollTop と、見出しの getBoundingClientRect を偽物にする
// （tests/outline-wiring.test.ts と同じ。見出しの文字の「位置 N」の N を、スクロールする中身の上端からの px とみなす）。

const h = vi.hoisted(() => ({
  files: new Map<string, string>(),
  openFiles: null as null | ((paths: string[]) => void),
  menu: null as null | ((command: Command) => void),
  openDialogs: 0,
  folderMenu: [] as boolean[],
}));

vi.mock('../src/platform/tauri-commands', () => ({
  onMenuCommand: async (handler: (command: Command) => void): Promise<void> => {
    h.menu = handler;
  },
  setFolderMenu: async (open: boolean): Promise<void> => {
    h.folderMenu.push(open);
  },
}));
vi.mock('../src/platform/tauri-recent', () => ({
  tauriRecent: {
    rememberFile: async () => {},
    takeFolder: async () => null,
    onFolder: async () => {},
    onMissing: async () => {},
  },
}));
vi.mock('../src/platform/tauri-history', () => ({
  tauriHistory: {
    restoreTabs: async () => ({ paths: [], active: null, missing: 0 }),
    rememberTabs: async () => {},
  },
}));
vi.mock('../src/platform/tauri-window', () => ({
  createTauriWindow: () => ({
    setTitle: async () => {},
    onDrop: async () => {},
    guardClose: async () => {},
  }),
}));
vi.mock('../src/platform/tauri-launch', () => ({
  onOpenFiles: async (handler: (paths: string[]) => void) => {
    h.openFiles = handler;
  },
}));
vi.mock('../src/platform/tauri-menu', () => ({ onCloseTab: async () => {} }));
vi.mock('../src/platform/tauri-file-access', () => ({
  tauriFileAccess: {
    pickOpenPath: async () => {
      h.openDialogs += 1;
      return null;
    },
    pickSavePath: async () => null,
    read: async (p: string) => {
      const text = h.files.get(p);
      if (text === undefined) throw new Error('ファイルがありません');
      return new TextEncoder().encode(text);
    },
    write: async (p: string, bytes: Uint8Array) => {
      h.files.set(p, new TextDecoder().decode(bytes));
    },
  },
}));
vi.mock('../src/platform/tauri-prompts', () => ({
  tauriPrompts: { confirmUnsaved: async () => 'cancel' as const, notify: async () => {} },
}));
vi.mock('../src/platform/tauri-external-changes', () => ({
  tauriExternalChanges: { stamp: async () => '1', confirmReload: async () => false },
}));
vi.mock('../src/platform/tauri-file-key', () => ({ tauriFileKey: async (p: string) => p }));
vi.mock('../src/platform/tauri-images', () => ({
  createTauriImageLoader: () => ({ load: async () => null, clear: () => {} }),
}));
vi.mock('../src/platform/tauri-app-info', () => ({ appVersion: async () => '1.2.3' }));
vi.mock('../src/platform/tauri-link-opener', () => ({ tauriLinkOpener: { open: async () => {} } }));
vi.mock('../src/platform/tauri-folders', () => ({
  tauriFolders: {
    choose: async () => null,
    restore: async () => null,
    list: async () => ({ entries: [], truncated: false }),
    allowFile: async (_id: number, relative: string) => `/d/${relative}`,
  },
}));
vi.mock('mermaid', () => ({ default: { initialize: () => {}, run: async () => {} } }));

// jsdom の Range には getClientRects・getBoundingClientRect が無い（tests/menu-wiring.test.ts と同じ補い）
beforeAll(() => {
  const proto = Range.prototype as unknown as Record<string, unknown>;
  const empty = { x: 0, y: 0, left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) };
  if (typeof proto['getClientRects'] !== 'function') {
    Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] });
  }
  if (typeof proto['getBoundingClientRect'] !== 'function') {
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => empty });
  }
});

// 編集画面に文字を入れた後、CodeMirror と描き直しのタイマーが遅れて動くのを待ってから環境を片付ける
// （指示書 §6 T07・T08「一緒に直すテスト」。T08 で 200 ms から 400 ms にした）
const realSetTimeout = globalThis.setTimeout;
afterAll(async () => {
  await new Promise((r) => realSetTimeout(r, 400));
});

const html = readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');

/** 表示画面の上端（ウィンドウの上から）、中身の高さ、見える高さ。scrollTop は 0〜1500 */
const PANE_TOP = 40;
const CONTENT_HEIGHT = 2000;
const VIEW_HEIGHT = 500;

let spies: { mockRestore(): void }[] = [];
const listened: [EventTarget, string, EventListenerOrEventListenerObject, boolean | EventListenerOptions | undefined][] = [];
const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown): void => {
  unhandled.push(reason);
};

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('setInterval', () => 1);
  vi.stubGlobal('clearInterval', () => {});
  h.files.clear();
  h.openFiles = null;
  h.menu = null;
  h.openDialogs = 0;
  h.folderMenu = [];
  unhandled.length = 0;
  process.on('unhandledRejection', onUnhandled);
  localStorage.clear();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  document.body.replaceChildren(...[...doc.body.children].filter((e) => e.tagName !== 'SCRIPT').map((e) => document.importNode(e, true)));
  for (const target of [window, document] as EventTarget[]) {
    const original = target.addEventListener.bind(target);
    spies.push(
      vi.spyOn(target, 'addEventListener').mockImplementation((type, listener, options) => {
        if (listener !== null) listened.push([target, type, listener, options]);
        original(type, listener, options);
      }),
    );
  }
  const pane = document.querySelector<HTMLElement>('.preview-pane')!;
  let top = 0;
  Object.defineProperties(pane, {
    scrollTop: {
      configurable: true,
      get: (): number => top,
      set: (v: number): void => {
        top = Math.max(0, Math.min(v, CONTENT_HEIGHT - VIEW_HEIGHT));
      },
    },
    scrollHeight: { configurable: true, get: () => CONTENT_HEIGHT },
    clientHeight: { configurable: true, get: () => VIEW_HEIGHT },
  });
  spies.push(
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element): DOMRect {
      if (this === pane) return new DOMRect(0, PANE_TOP, 800, VIEW_HEIGHT);
      const m = /^H[1-6]$/.test(this.tagName) ? /位置 (\d+)/.exec(this.textContent ?? '') : null;
      if (m !== null && pane.contains(this)) return new DOMRect(0, PANE_TOP + Number(m[1]) - top, 600, 24);
      return new DOMRect(0, 0, 0, 0);
    }),
  );
});

afterEach(() => {
  process.off('unhandledRejection', onUnhandled);
  for (const s of spies) s.mockRestore();
  spies = [];
  for (const [target, type, listener, options] of listened.splice(0)) target.removeEventListener(type, listener, options);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  document.body.replaceChildren();
});

// ---------------------------------------------------------------- 操作と観察
const $ = <T extends HTMLElement>(q: string): T => document.querySelector<T>(q)!;
const nav = (): HTMLElement => $('#outline');
/** T08 で、ツールバーの「目次」ボタン（#toggle-outline、aria-pressed）を、目次の段の見出し（#outline-header、aria-expanded）に替えた */
const button = (): HTMLButtonElement => $<HTMLButtonElement>('#outline-header');
const pane = (): HTMLElement => $('.preview-pane');
const rows = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('#outline button.outline-row')];
const rowTexts = (): string[] => rows().map((r) => r.textContent ?? '');
const current = (): string[] => rows().filter((r) => r.getAttribute('aria-current') === 'true').map((r) => r.textContent ?? '');
const stored = (): unknown => {
  const raw = localStorage.getItem('markmaid.outline');
  return raw === null ? null : (JSON.parse(raw) as unknown);
};
/** 目次が出ていることと、ボタン・覚えた値がそろっていること */
const shownState = (): [boolean, string | null, unknown] => [!nav().hidden, button().getAttribute('aria-expanded'), stored()];
const SHOWN: [boolean, string, unknown] = [true, 'true', { visible: true }];
const HIDDEN: [boolean, string, unknown] = [false, 'false', { visible: false }];

const key = (init: KeyboardEventInit, target: EventTarget = window): boolean =>
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
const outlineKey = (target?: EventTarget): boolean => key({ key: 'O', ctrlKey: true, shiftKey: true }, target);
const menu = (command: Command): void => {
  if (h.menu === null) throw new Error('main.ts が onMenuCommand に関数を渡していない');
  h.menu(command);
};

const until = async (f: () => boolean, what: string): Promise<void> => {
  await vi.waitFor(
    () => {
      if (!f()) throw new Error(`待っても成り立たない: ${what}`);
    },
    { timeout: 3000, interval: 5 },
  );
};
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0));
};
/** 次の描画のフレームまで待つ */
const frame = async (): Promise<void> => {
  for (let i = 0; i < 3; i += 1) await new Promise((r) => requestAnimationFrame(() => r(undefined)));
};

let clock = 0;
const freezeClock = (): void => {
  clock = 1_000_000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
};
const advance = (ms: number): void => {
  clock += ms;
};

const A = '/d/a.md';
const start = async (files: Record<string, string> = {}): Promise<void> => {
  for (const [p, text] of Object.entries(files)) h.files.set(p, text);
  await import('../src/main');
  await until(() => h.openFiles !== null, 'onOpenFiles を登録する');
  await until(() => h.menu !== null, 'onMenuCommand に関数を渡す');
  await settle();
};
const openA = async (text: string, firstHeading: string): Promise<void> => {
  await start({ [A]: text });
  h.openFiles!([A]);
  await until(() => document.querySelector('#preview h1')?.textContent === firstHeading, 'a.md を出す');
  await settle();
};

const editorView = (): EditorView => {
  const dom = $('#editor').querySelector<HTMLElement>('.cm-editor');
  if (dom === null) throw new Error('.cm-editor が無い');
  const v = EditorView.findFromDOM(dom);
  if (v === null) throw new Error('EditorView が無い');
  return v;
};

// ================================================================ メニュー・キー・ボタン
describe('メニュー・キー・ボタンのどれでも出し入れできる（§5.4、§6 T05 うまくいく場合）', () => {
  it('Ctrl+Shift+O で出て、もう一度で隠れる。ボタンの aria-pressed と覚えた値もそろう。ブラウザの既定の動きは止める', async () => {
    freezeClock();
    await openA('# あ\n', 'あ');
    expect(nav().hidden).toBe(true);
    expect(outlineKey()).toBe(false); // preventDefault
    expect(shownState()).toEqual(SHOWN);
    expect(rowTexts()).toEqual(['あ']);
    advance(1000);
    outlineKey();
    expect(shownState()).toEqual(HIDDEN);
    expect(unhandled).toEqual([]);
  });

  it('小文字の o でも同じ。Ctrl+Shift+O は「開く」のダイアログを出さない', async () => {
    freezeClock();
    await openA('# あ\n', 'あ');
    key({ key: 'o', ctrlKey: true, shiftKey: true });
    expect(shownState()).toEqual(SHOWN);
    await settle();
    expect(h.openDialogs).toBe(0);
  });

  it('メニューの toggle-outline で出て、もう一度で隠れる', async () => {
    freezeClock();
    await openA('# あ\n', 'あ');
    menu('toggle-outline');
    expect(shownState()).toEqual(SHOWN);
    advance(1000);
    menu('toggle-outline');
    expect(shownState()).toEqual(HIDDEN);
  });

  it('フォルダを開いていなくても、メニューとキーで出し入れできる（「一覧」は隠れたまま）', async () => {
    freezeClock();
    await start();
    expect($('#sidebar').hidden).toBe(true);
    menu('toggle-outline');
    expect(shownState()).toEqual(SHOWN);
    expect(nav().textContent).toBe('見出しがありません');
    advance(1000);
    outlineKey();
    expect(shownState()).toEqual(HIDDEN);
    expect($('#sidebar').hidden).toBe(true);
    // T08 で「「一覧」ボタン（#toggle-sidebar）が隠れたまま」の確かめを消した（ボタンそのものが無くなった）
  });

  it('ボタン・キー・メニューは同じ状態を切り替える（どの順に使っても、1 回ごとに反対になる）', async () => {
    freezeClock();
    await openA('# あ\n', 'あ');
    button().click();
    expect(shownState()).toEqual(SHOWN);
    advance(1000);
    outlineKey();
    expect(shownState()).toEqual(HIDDEN);
    advance(1000);
    menu('toggle-outline');
    expect(shownState()).toEqual(SHOWN);
    advance(1000);
    button().click();
    expect(shownState()).toEqual(HIDDEN);
    advance(1000);
    menu('toggle-outline');
    expect(shownState()).toEqual(SHOWN);
    advance(1000);
    outlineKey();
    expect(shownState()).toEqual(HIDDEN);
  });

  it('次の起動でも、キーやメニューで出したかどうかが同じ', async () => {
    freezeClock();
    await openA('# あ\n', 'あ');
    outlineKey();
    expect(stored()).toEqual({ visible: true });
    // 読み込み直す（tests/outline-wiring.test.ts の restart と同じ）
    for (const [target, type, listener, options] of listened.splice(0)) target.removeEventListener(type, listener, options);
    vi.resetModules();
    h.menu = null;
    h.openFiles = null;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    document.body.replaceChildren(...[...doc.body.children].filter((e) => e.tagName !== 'SCRIPT').map((e) => document.importNode(e, true)));
    await start();
    expect(nav().hidden).toBe(false);
    expect(button().getAttribute('aria-expanded')).toBe('true');
  });
});

describe('1 回のキー操作で 2 回動かない（§5.4「createCommandGate を通す」、§6 T05 うまくいかない場合）', () => {
  it('キーが先、メニューが後で、同じ時に届いたら 1 回だけ動く', async () => {
    freezeClock();
    await openA('# あ\n', 'あ');
    outlineKey();
    menu('toggle-outline');
    expect(shownState()).toEqual(SHOWN);
  });

  it('メニューが先、キーが後でも 1 回だけ（キーの既定の動きは止める）', async () => {
    freezeClock();
    await openA('# あ\n', 'あ');
    menu('toggle-outline');
    advance(120);
    expect(outlineKey()).toBe(false);
    expect(shownState()).toEqual(SHOWN);
  });

  it('境界: キーから 299 ms のメニューは捨て、300 ms のメニューは動く', async () => {
    freezeClock();
    await openA('# あ\n', 'あ');
    outlineKey();
    advance(299);
    menu('toggle-outline');
    expect(shownState()).toEqual(SHOWN);
    advance(1); // キーから 300 ms
    menu('toggle-outline');
    expect(shownState()).toEqual(HIDDEN);
  });

  it('ほかの操作（一覧の出し入れ）がメニューから届いた直後でも、目次のキーは動く（操作ごとに別に数える）', async () => {
    freezeClock();
    await openA('# あ\n', 'あ');
    menu('toggle-sidebar');
    outlineKey();
    expect(shownState()).toEqual(SHOWN);
  });
});

describe('キーの取り違え（§5.4、うまくいかない場合）', () => {
  it('Shift の無い Ctrl+O・Alt 付き・変換中では目次は動かない', async () => {
    freezeClock();
    await openA('# あ\n', 'あ');
    key({ key: 'o', ctrlKey: true, shiftKey: true, altKey: true });
    key({ key: 'O', ctrlKey: true, shiftKey: true, isComposing: true });
    key({ key: 'O', metaKey: true, shiftKey: true });
    expect(nav().hidden).toBe(true);
    key({ key: 'o', ctrlKey: true });
    await until(() => h.openDialogs === 1, '「開く」のダイアログ');
    expect(nav().hidden).toBe(true);
    expect(button().getAttribute('aria-expanded')).toBe('false');
  });
});

// ================================================================ 編集モード
describe('編集モード（§5.3、§5.4、§6 T05）', () => {
  it('編集画面に文字を入れている間も、Ctrl+Shift+O で 1 回だけ出し入れでき、文書は変わらない', async () => {
    freezeClock();
    await openA('# あ\n', 'あ');
    key({ key: 'e', ctrlKey: true });
    await until(() => document.querySelector('#editor .cm-content') !== null && !$('#editor').hidden, '編集画面');
    const view = editorView();
    advance(1000);
    expect(outlineKey(view.contentDOM)).toBe(false);
    expect(shownState()).toEqual(SHOWN);
    expect(view.state.doc.toString()).toBe('# あ\n');
    advance(1000);
    outlineKey(view.contentDOM);
    expect(shownState()).toEqual(HIDDEN);
    expect(view.state.doc.toString()).toBe('# あ\n');
  });

  it('見出しを書き換えると、表示画面が描き直された時に目次も変わる', async () => {
    await openA('# あ\n\n## い\n', 'あ');
    button().click();
    expect(rowTexts()).toEqual(['あ', 'い']);
    key({ key: 'e', ctrlKey: true });
    await until(() => document.querySelector('#editor .cm-content') !== null && !$('#editor').hidden, '編集画面');
    const view = editorView();
    view.dispatch({ changes: { from: 0, insert: '## 前\n\n' }, userEvent: 'input.type' });
    await until(() => rowTexts().join() === '前,あ,い', '目次が変わる');
    // 表示画面と目次が同じ見出しを持つ
    const inPreview = [...document.querySelectorAll('#preview h1, #preview h2')].map((e) => e.textContent);
    expect(rowTexts()).toEqual(inPreview);
    view.dispatch({ changes: { from: 0, to: view.state.doc.line(1).length, insert: '## 替えた' }, userEvent: 'input.type' });
    await until(() => rowTexts().join() === '替えた,あ,い', '目次が変わる（2 回目）');
  });
});

// ================================================================ 印のつなぎ
describe('今いる所の印（§5.3。つなぎの確かめ）', () => {
  const TEXT = '# 位置 0 あ\n\n本文\n\n## 位置 800 い\n\n本文\n\n## 位置 1900 う\n\n## 位置 1950 え\n';

  it('目次を出すと今いる見出しに印。表示画面をスクロールすると印が動く', async () => {
    await openA(TEXT, '位置 0 あ');
    button().click();
    expect(current()).toEqual(['位置 0 あ']);
    pane().scrollTop = 900; // 見る所 908 → い
    pane().dispatchEvent(new Event('scroll'));
    await frame();
    expect(current()).toEqual(['位置 800 い']);
  });

  it('末尾の短い節の見出しを押すと、その見出しに印が付き、跳ね返りの scroll でも別の見出しに移らない', async () => {
    await openA(TEXT, '位置 0 あ');
    button().click();
    const row = rows().find((r) => (r.textContent ?? '').includes('う'))!;
    row.click();
    expect(pane().scrollTop).toBe(1500);
    expect(current()).toEqual(['位置 1900 う']);
    pane().dispatchEvent(new Event('scroll'));
    await frame();
    // 1500（末尾）の見る所は 2008 なので、計算では え。押した う のまま
    expect(current()).toEqual(['位置 1900 う']);
  });
});
