import { readFileSync } from 'node:fs';
import path from 'node:path';
import { EditorView } from 'codemirror';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Command } from '../src/core/commands';
import type { FolderEntry, FolderInfo, FolderListing } from '../src/ports/folders';

// 指示書 §5.2（main.ts の節）と §6 T05 の受け入れ条件を、index.html と main.ts を本物のまま動かして確かめる。
// Tauri に頼る src/platform/ の部品だけを、同じ形の偽物に差し替える（tests/new-save-as-wiring.test.ts と同じやり方）。
// src/platform/tauri-commands.ts も偽物にし、メニューから届く操作は、main.ts が onMenuCommand に渡した関数を直に呼んで送る。
// jsdom の navigator.platform は空なので、main.ts は macOS ではない（Ctrl）として動く。
// 時間: キーとメニューの重なりの判定（createCommandGate）に main.ts が渡す時計（performance.now・Date.now）を、
// 手で進める時計に差し替える（実際の時間は待たない）。

const h = vi.hoisted(() => ({
  files: new Map<string, string>(),
  written: [] as string[],
  titles: [] as string[],
  openFiles: null as null | ((paths: string[]) => void),
  /** main.ts が onMenuCommand に渡した関数 */
  menu: null as null | ((command: Command) => void),
  /** onMenuCommand・setFolderMenu を失敗させるか */
  menuFails: false,
  folderMenuFails: false,
  /** setFolderMenu に渡された値（呼ばれた順） */
  folderMenu: [] as boolean[],
  /** 開くダイアログが出た回数と、そこで選ぶもの（null は取り消し。空なら取り消し） */
  openDialogs: 0,
  openPicks: [] as (string | null)[],
  saveDialogs: [] as string[],
  savePicks: [] as (string | null)[],
  chooseCalls: 0,
  /** フォルダを選ぶダイアログで選ぶもの（null は取り消し） */
  choosePick: null as FolderInfo | null,
  /** 前のフォルダとして戻すもの */
  restored: null as FolderInfo | null,
}));

vi.mock('../src/platform/tauri-commands', () => ({
  onMenuCommand: async (handler: (command: Command) => void): Promise<void> => {
    if (h.menuFails) throw new Error('メニューがありません');
    h.menu = handler;
  },
  setFolderMenu: async (open: boolean): Promise<void> => {
    h.folderMenu.push(open);
    if (h.folderMenuFails) throw new Error('メニューがありません');
  },
}));
vi.mock('../src/platform/tauri-window', () => ({
  createTauriWindow: () => ({
    setTitle: async (title: string) => {
      h.titles.push(title);
    },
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
      return h.openPicks.shift() ?? null;
    },
    pickSavePath: async (suggested: string) => {
      h.saveDialogs.push(suggested);
      return h.savePicks.shift() ?? null;
    },
    read: async (p: string) => {
      const text = h.files.get(p);
      if (text === undefined) throw new Error('ファイルがありません');
      return new TextEncoder().encode(text);
    },
    write: async (p: string, bytes: Uint8Array) => {
      h.files.set(p, new TextDecoder().decode(bytes));
      h.written.push(p);
    },
  },
}));
vi.mock('../src/platform/tauri-prompts', () => ({
  tauriPrompts: {
    confirmUnsaved: async () => 'cancel' as const,
    notify: async () => {},
  },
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
    choose: async (): Promise<FolderInfo | null> => {
      h.chooseCalls += 1;
      return h.choosePick;
    },
    restore: async (): Promise<FolderInfo | null> => h.restored,
    list: async (_id: number, relative: string): Promise<FolderListing> => {
      if (relative !== '') throw `${relative} はありません`;
      const entries: FolderEntry[] = [...h.files.keys()]
        .filter((p) => /^\/d\/[^/]+$/.test(p))
        .sort()
        .map((p) => ({ name: p.slice(3), relative: p.slice(3), path: p, kind: 'file' }));
      return { entries, truncated: false };
    },
    allowFile: async (_id: number, relative: string): Promise<string> => `/d/${relative}`,
  },
}));

// jsdom の Range には getClientRects・getBoundingClientRect が無い（tests/editor.test.ts と同じ補い。判定には使わない）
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

const html = readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');

// main.ts を試験ごとに読み込み直すので、window・document に付けた受け手を、試験の後に外す
let spies: { mockRestore(): void }[] = [];
const listened: [EventTarget, string, EventListenerOrEventListenerObject, boolean | EventListenerOptions | undefined][] = [];
/** 処理されなかった Promise の失敗（Tauri の呼び出しの失敗を main.ts が受けているか） */
const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown): void => {
  unhandled.push(reason);
};

beforeEach(() => {
  vi.resetModules();
  // 外での変更を 2 秒ごとに調べる setInterval は、時間では動かさない
  vi.stubGlobal('setInterval', () => 1);
  vi.stubGlobal('clearInterval', () => {});
  h.files.clear();
  h.written = [];
  h.titles = [];
  h.openFiles = null;
  h.menu = null;
  h.menuFails = false;
  h.folderMenuFails = false;
  h.folderMenu = [];
  h.openDialogs = 0;
  h.openPicks = [];
  h.saveDialogs = [];
  h.savePicks = [];
  h.chooseCalls = 0;
  h.choosePick = null;
  h.restored = null;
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
const all = <T extends HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)];
const hidden = (el: HTMLElement): boolean => el.hidden === true;
const nameOf = (l: HTMLElement): string => (l.textContent ?? '').replace(/^●\s*/, '').trim();
const labels = (): string[] => all('#tab-bar .tab-label').map(nameOf);
const activeLabel = (): string => {
  const l = all('#tab-bar .tab-label').find((x) => x.getAttribute('aria-pressed') === 'true');
  return l === undefined ? '' : nameOf(l);
};
const h1 = (): string => document.querySelector('#preview h1')?.textContent ?? '';
const pressed = (): string | null => $('#toggle-mode').getAttribute('aria-pressed');
const editorPane = (): HTMLElement => $('#editor');
const sidebar = (): HTMLElement => $('#sidebar');
const findBar = (): HTMLElement => $('#find-bar');
const sidebarRows = (): HTMLElement[] => all('#sidebar button');

const key = (init: KeyboardEventInit): boolean =>
  window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
const menu = (command: Command): void => {
  if (h.menu === null) throw new Error('main.ts が onMenuCommand に関数を渡していない');
  h.menu(command);
};

const view = (): EditorView => {
  const dom = editorPane().querySelector<HTMLElement>('.cm-editor');
  if (dom === null) throw new Error('.cm-editor が無い');
  const v = EditorView.findFromDOM(dom);
  if (v === null) throw new Error('EditorView が無い');
  return v;
};
const editorShown = (): boolean =>
  pressed() === 'true' && !hidden(editorPane()) && editorPane().querySelector('.cm-editor') !== null;
const viewShown = (): boolean => pressed() === 'false' && hidden(editorPane());
const typeAtEnd = (s: string): void => {
  const v = view();
  v.dispatch({ changes: { from: v.state.doc.length, insert: s }, userEvent: 'input.type' });
};
const focusInEditor = (): boolean => {
  const active = document.activeElement;
  return active !== null && editorPane().contains(active);
};

const until = async (f: () => boolean, what: string): Promise<void> => {
  await vi.waitFor(
    () => {
      if (!f()) throw new Error(`待っても成り立たない: ${what}`);
    },
    { timeout: 3000, interval: 5 },
  );
};
/** 待っている処理を流しきる */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0));
};

/**
 * 時計を手で進める。main.ts を読み込む前に差し替える（main.ts が関数を取っておいても効くように）。
 * 進めない間は止まっている（同じ時刻）
 */
let clock = 0;
const freezeClock = (): void => {
  clock = 1_000_000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
};
const advance = (ms: number): void => {
  clock += ms;
};

const start = async (files: Record<string, string> = {}): Promise<void> => {
  for (const [p, text] of Object.entries(files)) h.files.set(p, text);
  await import('../src/main');
  await until(() => h.openFiles !== null, 'onOpenFiles を登録する');
  if (!h.menuFails) await until(() => h.menu !== null, 'onMenuCommand に関数を渡す');
  if (h.restored !== null) await until(() => sidebarRows().length > 0, '前のフォルダの一覧が出る');
  await settle();
};
const launch = async (paths: string[], lastHeading: string): Promise<void> => {
  h.openFiles!(paths);
  await until(() => h1() === lastHeading, `${lastHeading} を出す`);
  await settle();
};
/** /d/a.md・/d/b.md・/d/c.md をこの順に開く（c を見ている） */
const threeTabs = async (): Promise<void> => {
  await start({ '/d/a.md': '# あ', '/d/b.md': '# い', '/d/c.md': '# う' });
  await launch(['/d/a.md', '/d/b.md', '/d/c.md'], 'う');
  expect(labels()).toEqual(['a.md', 'b.md', 'c.md']);
};
const openFolderByMenu = async (): Promise<void> => {
  h.choosePick = { id: 7, name: 'd' };
  menu('open-folder');
  await until(() => !hidden(sidebar()) && sidebarRows().length > 0, '一覧が出る');
  await settle();
};

// ================================================================ メニューから選んでも、キー・ボタンと同じことが起きる

describe('メニューの操作（§6 T05「メニューから選んでも、キー・ボタンと同じことが起きる」）', () => {
  it('main.ts は、起動のときに onMenuCommand に関数を渡す', async () => {
    await start();
    expect(h.menu).toBeTypeOf('function');
  });

  it('open: 開くダイアログが出て、選んだファイルがタブで開く（Ctrl+O と同じ）', async () => {
    await start({ '/d/o.md': '# お' });
    h.openPicks = ['/d/o.md'];
    menu('open');
    await until(() => h1() === 'お', '選んだファイルを出す');
    expect(h.openDialogs).toBe(1);
  });

  it('open: 取り消したら、何も変わらない', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    menu('open');
    await until(() => h.openDialogs === 1, '開くダイアログが出る');
    await settle();
    expect(h1()).toBe('あ');
  });

  it('save: 見ているファイルを保存する（Ctrl+S と同じ）', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    menu('toggle-mode');
    await until(editorShown, '編集モードにする');
    typeAtEnd('!');
    menu('save');
    await until(() => h.files.get('/d/a.md') === '# あ!', '保存する');
    expect(h.written).toEqual(['/d/a.md']);
  });

  it('save-as: 保存先を聞き（今のパスをすすめる）、新しい名前になる（Ctrl+Shift+S と同じ）', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    h.savePicks = ['/d/copy.md'];
    menu('save-as');
    await until(() => labels().includes('copy.md'), 'タブが新しい名前になる');
    expect(h.saveDialogs).toEqual(['/d/a.md']);
    expect(h.files.get('/d/copy.md')).toBe('# あ');
    expect(h.files.get('/d/a.md')).toBe('# あ');
  });

  it('new: 空の「無題」が編集モードで開き、エディタにフォーカスがある（Ctrl+N と同じ）', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    menu('new');
    await until(() => labels().length === 2 && editorShown(), '無題のタブが編集モードで出る');
    expect(labels()).toEqual(['a.md', '無題']);
    expect(activeLabel()).toBe('無題');
    expect(view().state.doc.toString()).toBe('');
    await until(focusInEditor, 'エディタにフォーカスが来る');
  });

  it('new: 続けて選んでも、手つかずの「無題」は増えない', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    menu('new');
    await until(() => labels().length === 2 && editorShown(), '無題が出る');
    menu('new');
    await settle();
    expect(labels()).toEqual(['a.md', '無題']);
  });

  it('toggle-mode: 閲覧と編集が切り替わる（Ctrl+E・「編集」ボタンと同じ）', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    menu('toggle-mode');
    await until(editorShown, '編集モードになる');
    menu('toggle-mode');
    await until(viewShown, '閲覧モードに戻る');
  });

  it('next-tab・previous-tab: タブが 1 つずつ移る（Ctrl+Tab・Ctrl+Shift+Tab と同じ）。端では反対の端へ回る', async () => {
    await threeTabs();
    menu('next-tab');
    await until(() => h1() === 'あ', '次（先頭へ回る）');
    menu('next-tab');
    await until(() => h1() === 'い', '次');
    menu('previous-tab');
    await until(() => h1() === 'あ', '前');
    menu('previous-tab');
    await until(() => h1() === 'う', '前（末尾へ回る）');
  });

  it('next-tab・previous-tab: タブが 1 つなら、何も変わらない', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    menu('next-tab');
    menu('previous-tab');
    await settle();
    expect(h1()).toBe('あ');
    expect(labels()).toEqual(['a.md']);
  });

  it('find: 閲覧モードでは、今の検索欄（#find-bar）が開く（Ctrl+F と同じ）', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    expect(hidden(findBar())).toBe(true);
    menu('find');
    await until(() => !hidden(findBar()), '検索欄が出る');
    expect(editorPane().querySelector('.cm-search')).toBeNull();
  });

  it('find: 編集モードでは、エディタの検索欄（.cm-search）が開き、#find-bar は開かない', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    menu('toggle-mode');
    await until(editorShown, '編集モードになる');
    menu('find');
    await until(() => editorPane().querySelector('.cm-search') !== null, 'エディタの検索欄が出る');
    expect(hidden(findBar())).toBe(true);
    expect(view().state.doc.toString()).toBe('# あ');
  });

  it('open-folder: フォルダを選ぶダイアログが出て、一覧が出る（「フォルダを開く」ボタンと同じ）', async () => {
    await start({ '/d/a.md': '# あ' });
    expect(hidden(sidebar())).toBe(true);
    await openFolderByMenu();
    expect(h.chooseCalls).toBe(1);
    expect(sidebarRows().map((b) => b.textContent)).toContain('a.md');
  });

  it('toggle-sidebar: フォルダを開いた後は、一覧が隠れ、もう一度選ぶと出る（Ctrl+B と同じ）', async () => {
    await start({ '/d/a.md': '# あ' });
    await openFolderByMenu();
    menu('toggle-sidebar');
    expect(hidden(sidebar())).toBe(true);
    menu('toggle-sidebar');
    expect(hidden(sidebar())).toBe(false);
  });

  it('知らない名前が main.ts に届いても、何も起きず、落ちない（§6 T05「知らない名前のイベントでは何も起きない」）', async () => {
    // 名前は onMenuCommand（isCommand）で捨てるが、main.ts の側でも、知らない名前で辞書を引いて落ちたり、
    // 別の操作に流れたりしないことを確かめる（「終了」「タブを閉じる」の id は、メニューの操作ではない）
    await start({ '/d/a.md': '# あ', '/d/b.md': '# い' });
    await launch(['/d/a.md', '/d/b.md'], 'い');
    const before = { labels: labels(), active: activeLabel(), mode: pressed(), titles: h.titles.length };
    for (const name of ['unknown', 'markmaid-quit', 'markmaid-close-tab', '', 'NEW', 'toString', 'constructor', '__proto__']) {
      expect(() => menu(name as Command), name).not.toThrow();
    }
    await settle();
    expect(labels()).toEqual(before.labels);
    expect(activeLabel()).toBe(before.active);
    expect(pressed()).toBe(before.mode);
    expect(h1()).toBe('い');
    expect(hidden(findBar())).toBe(true);
    expect(hidden(sidebar())).toBe(true);
    expect(h.openDialogs).toBe(0);
    expect(h.saveDialogs).toEqual([]);
    expect(h.chooseCalls).toBe(0);
    expect(h.written).toEqual([]);
    expect(unhandled).toEqual([]);
  });
});

describe('編集モードの Ctrl+F は、今までどおり CodeMirror に任せる（§5.2「検索」）', () => {
  it('main.ts は preventDefault せず、#find-bar も開かない', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    menu('toggle-mode');
    await until(editorShown, '編集モードになる');
    await settle();
    // window に送ると CodeMirror には届かないので、main.ts（window の capture の受け手）だけの動きを見る
    expect(key({ key: 'f', ctrlKey: true })).toBe(true);
    await settle();
    expect(hidden(findBar())).toBe(true);
    expect(editorPane().querySelector('.cm-search')).toBeNull();
  });

  it('エディタの中で押すと、CodeMirror の検索欄（.cm-search）が出て、#find-bar は開かない', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    menu('toggle-mode');
    await until(editorShown, '編集モードになる');
    await settle();
    view().contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }));
    await until(() => editorPane().querySelector('.cm-search') !== null, 'エディタの検索欄が出る');
    expect(hidden(findBar())).toBe(true);
    expect(view().state.doc.toString()).toBe('# あ');
  });

  it('閲覧モードの Ctrl+F は、今までどおり #find-bar を開く（比べるための、うまくいく場合）', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    expect(key({ key: 'f', ctrlKey: true })).toBe(false);
    await until(() => !hidden(findBar()), '検索欄が出る');
  });
});

// ================================================================ 「一覧を出す・隠す」が使えるようになる

describe('フォルダを開くと「一覧を出す・隠す」が使えるようになる（§5.2、§6 T05）', () => {
  it('フォルダを開くまでは setFolderMenu(true) を呼ばない。メニューの toggle-sidebar を選んでも、一覧は出ない', async () => {
    await start({ '/d/a.md': '# あ' });
    expect(h.folderMenu).not.toContain(true);
    menu('toggle-sidebar');
    await settle();
    expect(hidden(sidebar())).toBe(true);
    expect(hidden($('#toggle-sidebar'))).toBe(true);
    expect(h.folderMenu).not.toContain(true);
  });

  it('メニューからフォルダを開くと、setFolderMenu(true) を呼ぶ', async () => {
    await start({ '/d/a.md': '# あ' });
    await openFolderByMenu();
    await until(() => h.folderMenu.includes(true), 'setFolderMenu(true) を呼ぶ');
  });

  it('「フォルダを開く」ボタンで開いても、setFolderMenu(true) を呼ぶ', async () => {
    await start({ '/d/a.md': '# あ' });
    h.choosePick = { id: 7, name: 'd' };
    $('#open-folder').click();
    await until(() => sidebarRows().length > 0, '一覧が出る');
    await until(() => h.folderMenu.includes(true), 'setFolderMenu(true) を呼ぶ');
  });

  it('前のフォルダが戻ったときも、setFolderMenu(true) を呼ぶ', async () => {
    h.restored = { id: 3, name: 'd' };
    await start({ '/d/a.md': '# あ' });
    await until(() => h.folderMenu.includes(true), 'setFolderMenu(true) を呼ぶ');
  });

  it('フォルダを選ぶのを取り消したら、setFolderMenu(true) を呼ばず、一覧も出ない', async () => {
    await start({ '/d/a.md': '# あ' });
    h.choosePick = null;
    menu('open-folder');
    await until(() => h.chooseCalls === 1, 'ダイアログが出る');
    await settle();
    expect(h.folderMenu).not.toContain(true);
    expect(hidden(sidebar())).toBe(true);
  });
});

// ================================================================ 1 回のキー操作で 2 回動かない

describe('キーとメニューの両方から届いても 1 回だけ（§5.2 createCommandGate、§6 T05「1 回のキー操作で 2 回動かない」）', () => {
  beforeEach(() => {
    freezeClock();
  });

  it('Ctrl+B の後にメニューの toggle-sidebar が届いても、一覧は 1 回だけ切り替わる（開いてすぐ閉じない）', async () => {
    await start({ '/d/a.md': '# あ' });
    await openFolderByMenu();
    advance(1000);
    expect(hidden(sidebar())).toBe(false);
    key({ key: 'b', ctrlKey: true });
    menu('toggle-sidebar');
    expect(hidden(sidebar())).toBe(true);
  });

  it('メニューが先、キーが後でも、1 回だけ', async () => {
    await start({ '/d/a.md': '# あ' });
    await openFolderByMenu();
    advance(1000);
    menu('toggle-sidebar');
    key({ key: 'b', ctrlKey: true });
    expect(hidden(sidebar())).toBe(true);
  });

  it('300 ms 経った後のメニューは、別の操作として動く', async () => {
    await start({ '/d/a.md': '# あ' });
    await openFolderByMenu();
    advance(1000);
    key({ key: 'b', ctrlKey: true });
    expect(hidden(sidebar())).toBe(true);
    advance(300);
    menu('toggle-sidebar');
    expect(hidden(sidebar())).toBe(false);
  });

  it('同じ道から続けて届いたものは、間が短くても、それぞれ動く（2 回押せば 2 回）', async () => {
    await start({ '/d/a.md': '# あ' });
    await openFolderByMenu();
    advance(1000);
    menu('toggle-sidebar');
    menu('toggle-sidebar');
    expect(hidden(sidebar())).toBe(false);
    key({ key: 'b', ctrlKey: true });
    key({ key: 'b', ctrlKey: true });
    expect(hidden(sidebar())).toBe(false);
  });

  it('Ctrl+E とメニューの toggle-mode が重なっても、1 回だけ切り替わる（編集モードのまま）', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    key({ key: 'e', ctrlKey: true });
    menu('toggle-mode');
    await until(editorShown, '編集モードになる');
    await settle();
    expect(pressed()).toBe('true');
    expect(hidden(editorPane())).toBe(false);
  });

  it('メニューの toggle-mode の後に Ctrl+E が届いても、1 回だけ', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    menu('toggle-mode');
    key({ key: 'e', ctrlKey: true });
    await until(editorShown, '編集モードになる');
    await settle();
    expect(pressed()).toBe('true');
  });

  it('Ctrl+Tab とメニューの next-tab が重なっても、1 つだけ移る', async () => {
    await threeTabs();
    advance(1000);
    key({ key: 'Tab', ctrlKey: true });
    menu('next-tab');
    await until(() => h1() === 'あ', '次へ');
    await settle();
    expect(activeLabel()).toBe('a.md');
  });

  it('Ctrl+Shift+Tab とメニューの previous-tab が重なっても、1 つだけ移る', async () => {
    await threeTabs();
    advance(1000);
    menu('previous-tab');
    key({ key: 'Tab', ctrlKey: true, shiftKey: true });
    await until(() => h1() === 'い', '前へ');
    await settle();
    expect(activeLabel()).toBe('b.md');
  });

  it('Ctrl+Shift+S とメニューの save-as が重なっても、保存先のダイアログは 1 回だけ', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    advance(1000);
    key({ key: 'S', ctrlKey: true, shiftKey: true });
    menu('save-as');
    await until(() => h.saveDialogs.length >= 1, 'ダイアログが出る');
    await settle();
    expect(h.saveDialogs).toHaveLength(1);
  });

  it('Ctrl+S とメニューの save が重なっても、1 回だけ（「無題」の保存先は 1 回だけ聞く）', async () => {
    await start();
    advance(1000);
    key({ key: 's', ctrlKey: true });
    menu('save');
    await until(() => h.saveDialogs.length >= 1, 'ダイアログが出る');
    await settle();
    expect(h.saveDialogs).toHaveLength(1);
  });

  it('Ctrl+O とメニューの open が重なっても、開くダイアログは 1 回だけ', async () => {
    await start();
    advance(1000);
    menu('open');
    key({ key: 'o', ctrlKey: true });
    await until(() => h.openDialogs >= 1, 'ダイアログが出る');
    await settle();
    expect(h.openDialogs).toBe(1);
  });

  it('Ctrl+N とメニューの new が重なっても、「無題」は 1 つだけ増える', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    advance(1000);
    key({ key: 'n', ctrlKey: true });
    menu('new');
    await until(() => labels().length === 2 && editorShown(), '無題が出る');
    await settle();
    expect(labels()).toEqual(['a.md', '無題']);
  });

  it('違う操作は、間が短くても両方動く（Ctrl+E の直後のメニューの save）', async () => {
    await start();
    advance(1000);
    key({ key: 'e', ctrlKey: true });
    menu('save');
    await until(() => h.saveDialogs.length === 1, '保存先を聞く');
    await until(editorShown, '編集モードになる');
  });

  it('キーで動かした後、300 ms より短い間のメニューは動かず、その後のメニューは動く（Ctrl+Tab）', async () => {
    await threeTabs();
    advance(1000);
    key({ key: 'Tab', ctrlKey: true });
    await until(() => h1() === 'あ', '次へ');
    advance(299);
    menu('next-tab');
    await settle();
    expect(activeLabel()).toBe('a.md');
    advance(1);
    menu('next-tab');
    await until(() => h1() === 'い', '300 ms の後は次へ');
  });

  it('ボタンは重なりの判定に入れない（「編集」ボタンの直後の Ctrl+E も動く）', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    $('#toggle-mode').click();
    await until(editorShown, '編集モードになる');
    key({ key: 'e', ctrlKey: true });
    await until(viewShown, '閲覧モードに戻る');
  });
});

// ================================================================ Tauri の呼び出しに失敗しても止まらない

describe('Tauri の呼び出しに失敗しても main.ts は止まらない（§6 T05）', () => {
  it('onMenuCommand が失敗しても、キー・ボタン・一覧は今までどおり動き、処理されない失敗も残らない', async () => {
    h.menuFails = true;
    await start({ '/d/a.md': '# あ', '/d/b.md': '# い' });
    await launch(['/d/a.md', '/d/b.md'], 'い');
    key({ key: 'Tab', ctrlKey: true });
    await until(() => h1() === 'あ', 'Ctrl+Tab で次へ');
    key({ key: 'e', ctrlKey: true });
    await until(editorShown, 'Ctrl+E で編集モードになる');
    h.choosePick = { id: 7, name: 'd' };
    $('#open-folder').click();
    await until(() => !hidden(sidebar()) && sidebarRows().length > 0, 'ボタンで一覧が出る');
    await settle();
    expect(unhandled).toEqual([]);
  });

  it('setFolderMenu が失敗しても、一覧は出て、Ctrl+B・メニューで出し入れでき、処理されない失敗も残らない', async () => {
    h.folderMenuFails = true;
    await start({ '/d/a.md': '# あ' });
    await openFolderByMenu();
    await until(() => h.folderMenu.includes(true), 'setFolderMenu(true) を呼ぶ');
    await settle();
    key({ key: 'b', ctrlKey: true });
    expect(hidden(sidebar())).toBe(true);
    await settle();
    // Ctrl+B の直後は同じ操作のメニューを断るので、時間をおかずに確かめられるのはボタンかキーだけ
    $('#toggle-sidebar').click();
    expect(hidden(sidebar())).toBe(false);
    expect(unhandled).toEqual([]);
    expect(document.querySelector('.status')?.textContent ?? '').not.toMatch(/フォルダを開けません/);
  });

  it('前のフォルダが戻ったときに setFolderMenu が失敗しても、一覧は出る', async () => {
    h.folderMenuFails = true;
    h.restored = { id: 3, name: 'd' };
    await start({ '/d/a.md': '# あ' });
    await until(() => h.folderMenu.includes(true), 'setFolderMenu(true) を呼ぶ');
    await settle();
    expect(hidden(sidebar())).toBe(false);
    expect(unhandled).toEqual([]);
  });
});
