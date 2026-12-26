import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FolderEntry, FolderInfo, FolderListing } from '../src/ports/folders';

// 指示書 §4.5（画面とつなぎ）・H11・H12 と §6 T04 の受け入れ条件を、index.html と main.ts を本物のまま動かして確かめる。
// Tauri に頼る src/platform/ の部品だけを、src/ports/ と同じ形の偽物に差し替える（tests/tabs-wiring.test.ts と同じやり方）。
// jsdom の navigator.platform は空なので、main.ts は macOS ではない（Ctrl）として動く。window.innerWidth は 1024。
// 設計メモ T04「実装の方針」の main.ts の節（幅は #sidebar の style.width に px で入れる、幅の変更は Pointer Events）。

const h = vi.hoisted(() => ({
  files: new Map<string, string>(),
  titles: [] as string[],
  openFiles: null as null | ((paths: string[]) => void),
  notified: [] as string[],
  intervals: [] as (() => void)[],
  // フォルダ（§4.3 の Folders の偽物）
  restore: (async () => null) as () => Promise<FolderInfo | null>,
  /** restore が呼ばれたときに、題名を何回付けていたか（最初の表示の後に呼ぶことを確かめる） */
  restoreAt: [] as number[],
  chooseAnswers: [] as (FolderInfo | null | Error)[],
  chooseCalls: 0,
  /** relative → 中身。文字列なら、その理由で失敗する */
  tree: {} as Record<string, FolderEntry[] | string>,
  listed: [] as [number, string][],
  allowed: [] as [number, string][],
  allowFails: new Set<string>(),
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
    pickOpenPath: async () => null,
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
  tauriPrompts: {
    confirmUnsaved: async () => 'cancel',
    notify: async (message: string) => {
      h.notified.push(message);
    },
  },
}));
vi.mock('../src/platform/tauri-external-changes', () => ({
  tauriExternalChanges: { stamp: async () => '1', confirmReload: async () => true },
}));
vi.mock('../src/platform/tauri-file-key', () => ({ tauriFileKey: async (p: string) => p }));
vi.mock('../src/platform/tauri-images', () => ({
  createTauriImageLoader: () => ({ load: async () => null, clear: () => {} }),
}));
vi.mock('../src/platform/tauri-app-info', () => ({ appVersion: async () => '1.2.3' }));
vi.mock('../src/platform/tauri-link-opener', () => ({ tauriLinkOpener: { open: async () => {} } }));
// §4.3「src/platform/tauri-folders.ts の tauriFolders」
vi.mock('../src/platform/tauri-folders', () => ({
  tauriFolders: {
    choose: async (): Promise<FolderInfo | null> => {
      h.chooseCalls += 1;
      const answer = h.chooseAnswers.shift() ?? null;
      if (answer instanceof Error) throw answer;
      return answer;
    },
    restore: (): Promise<FolderInfo | null> => {
      h.restoreAt.push(h.titles.length);
      return h.restore();
    },
    list: async (id: number, relative: string): Promise<FolderListing> => {
      h.listed.push([id, relative]);
      const content = h.tree[relative];
      if (content === undefined) throw `${relative} はありません`;
      if (typeof content === 'string') throw content;
      return { entries: content, truncated: false };
    },
    allowFile: async (id: number, relative: string): Promise<string> => {
      h.allowed.push([id, relative]);
      if (h.allowFails.has(relative)) throw 'このファイルは開けません';
      return `/d/${relative}`;
    },
  },
}));

const html = readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');

const ent = (relative: string, kind: 'folder' | 'file' = 'file'): FolderEntry => ({
  name: relative.split('/').pop() ?? relative,
  relative,
  path: `/d/${relative}`,
  kind,
});
const TREE = (): Record<string, FolderEntry[] | string> => ({
  '': [ent('a.md'), ent('s', 'folder'), ent('c.md')],
  s: [ent('s/b.md')],
});
const FILES = { '/d/a.md': '# あ', '/d/s/b.md': '# い', '/d/c.md': '# う' };

// main.ts を試験ごとに読み込み直すので、window・document に付けた受け手を、試験の後に外す
let spies: { mockRestore(): void }[] = [];
const listened: [EventTarget, string, EventListenerOrEventListenerObject, boolean | EventListenerOptions | undefined][] = [];

beforeEach(() => {
  vi.resetModules();
  // 外での変更を 2 秒ごとに調べる setInterval は、時間では動かさない（tests/tabs-wiring.test.ts と同じ）
  h.intervals = [];
  vi.stubGlobal('setInterval', (handler: () => void) => {
    h.intervals.push(handler);
    return h.intervals.length;
  });
  vi.stubGlobal('clearInterval', () => {});
  h.files.clear();
  h.titles = [];
  h.openFiles = null;
  h.notified = [];
  h.restore = async () => null;
  h.restoreAt = [];
  h.chooseAnswers = [];
  h.chooseCalls = 0;
  h.tree = TREE();
  h.listed = [];
  h.allowed = [];
  h.allowFails = new Set();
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
/** HTMLElement.hidden の型は boolean | 'until-found' なので、boolean にそろえる */
const hidden = (el: HTMLElement): boolean => el.hidden === true;
const sidebar = (): HTMLElement => $('#sidebar');
const resizer = (): HTMLElement => $('#sidebar-resizer');
const toggleButton = (): HTMLElement => $('#toggle-sidebar');
const openFolderButton = (): HTMLElement => $('#open-folder');
const rowButton = (name: string): HTMLElement | undefined => all('#sidebar button').find((b) => b.textContent === name);
const row = (name: string): HTMLElement => {
  const found = rowButton(name);
  if (found === undefined) throw new Error(`${name} の行が無い`);
  return found;
};
const labels = (): HTMLElement[] => all('#tab-bar .tab-label');
const h1 = (): string => document.querySelector('#preview h1')?.textContent ?? '';
const status = (): string => $('.status').textContent ?? '';
const stored = (): unknown => {
  const raw = localStorage.getItem('markmaid.sidebar');
  return raw === null ? null : (JSON.parse(raw) as unknown);
};
const key = (init: KeyboardEventInit): void => {
  window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
};
const pointer = (type: 'pointerdown' | 'pointermove' | 'pointerup', clientX: number): void => {
  resizer().dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX,
      clientY: 100,
      button: 0,
      buttons: type === 'pointerup' ? 0 : 1,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
    }),
  );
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

const start = async (files: Record<string, string> = FILES): Promise<void> => {
  for (const [p, text] of Object.entries(files)) h.files.set(p, text);
  await import('../src/main');
  await until(() => h.openFiles !== null, 'onOpenFiles を登録する');
};
/** 前のフォルダ（id 4、名前 d）を開いて起動し、一覧が出るのを待つ */
const startWithFolder = async (): Promise<void> => {
  h.restore = async () => ({ id: 4, name: 'd' });
  await start();
  await until(() => rowButton('a.md') !== undefined, '一覧に a.md が出る');
};
const setWindowWidth = (width: number): void => {
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(width);
};

// ---------------------------------------------------------------- うまくいく場合

describe('起動（§4.5「最初の表示の後に restore」、H11・H12）', () => {
  it('フォルダを開く前は、「フォルダを開く」だけがあり、「一覧」・一覧・境目は隠れている', async () => {
    await start();
    await settle();
    expect(hidden(openFolderButton())).toBe(false);
    expect(hidden(toggleButton())).toBe(true);
    expect(hidden(sidebar())).toBe(true);
    expect(hidden(resizer())).toBe(true);
  });

  it('restore は、最初の表示（題名を付ける）の後に、1 回だけ呼ぶ', async () => {
    await start();
    await until(() => h.restoreAt.length > 0, 'restore を呼ぶ');
    await settle();
    expect(h.restoreAt).toHaveLength(1);
    expect(h.restoreAt[0]).toBeGreaterThan(0);
  });

  it('restore の結果を待っている間も、ファイルを開ける（起動を待たせない）', async () => {
    h.restore = () => new Promise<FolderInfo | null>(() => {});
    await start();
    h.openFiles!(['/d/a.md']);
    await until(() => h1() === 'あ', 'a を出す');
    expect(hidden(sidebar())).toBe(true);
  });

  it('前のフォルダがあれば、一覧に一番上の段が出て、「一覧」ボタンが押された状態で出る', async () => {
    await startWithFolder();
    expect(hidden(sidebar())).toBe(false);
    expect(hidden(resizer())).toBe(false);
    expect(hidden(toggleButton())).toBe(false);
    expect(toggleButton().getAttribute('aria-pressed')).toBe('true');
    expect((sidebar().textContent ?? '').trimStart().startsWith('d')).toBe(true);
    expect(all('#sidebar button').map((b) => b.textContent).filter((t) => t !== 'd')).toEqual(['s', 'a.md', 'c.md']);
    expect(h.listed).toEqual([[4, '']]);
  });
});

describe('フォルダを開く（§4.5、§6 T04「フォルダを開く」で左側に一覧が出る）', () => {
  it('「フォルダを開く」で選ぶと、一覧・境目・「一覧」ボタンが出る。中身は選んだフォルダのもの', async () => {
    await start();
    await settle();
    h.chooseAnswers = [{ id: 9, name: '選んだ' }];
    openFolderButton().click();
    await until(() => rowButton('a.md') !== undefined, '一覧に a.md が出る');
    expect(h.chooseCalls).toBe(1);
    expect(hidden(sidebar())).toBe(false);
    expect(hidden(resizer())).toBe(false);
    expect(hidden(toggleButton())).toBe(false);
    expect(toggleButton().getAttribute('aria-pressed')).toBe('true');
    expect(sidebar().textContent).toContain('選んだ');
    expect(h.listed).toEqual([[9, '']]);
  });

  it('隠していても、フォルダを開いたら出し、出したことを覚える', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":false,"width":300}');
    h.restore = async () => ({ id: 4, name: 'd' });
    await start();
    // 隠している間に一覧の行を描いておくかどうかは仕様に無いので、「一覧」ボタンが出るのを待つ（テストレビューの指摘 2）
    await until(() => !hidden(toggleButton()), '「一覧」ボタンが出る');
    await settle();
    expect(hidden(sidebar())).toBe(true);
    h.chooseAnswers = [{ id: 9, name: '選んだ' }];
    h.tree = { '': [ent('x.md')] };
    openFolderButton().click();
    await until(() => rowButton('x.md') !== undefined, '一覧に x.md が出る');
    expect(hidden(sidebar())).toBe(false);
    expect(toggleButton().getAttribute('aria-pressed')).toBe('true');
    expect(stored()).toMatchObject({ visible: true, width: 300 });
  });

  it('フォルダを押すと広げ、もう一度押すと閉じる', async () => {
    await startWithFolder();
    row('s').click();
    await until(() => rowButton('b.md') !== undefined, 's を広げる');
    expect(row('s').getAttribute('aria-expanded')).toBe('true');
    expect(h.listed.at(-1)).toEqual([4, 's']);
    row('s').click();
    await until(() => rowButton('b.md') === undefined, 's を閉じる');
    expect(row('s').getAttribute('aria-expanded')).toBe('false');
  });
});

describe('ファイルを押す（§4.5「allowFile → tabs.openPaths」、§6 T04 の朝の確認 (1)）', () => {
  it('押したファイルが、許可を得てからタブで開き、一覧の行に印が付く', async () => {
    await startWithFolder();
    row('a.md').click();
    await until(() => h1() === 'あ', 'a を出す');
    expect(h.allowed).toEqual([[4, 'a.md']]);
    expect(row('a.md').getAttribute('aria-current')).toBe('true');
    expect(h.titles.at(-1)).toContain('a.md');
  });

  it('2 つ目を押すとタブが増え、もう一度押しても増えない', async () => {
    await startWithFolder();
    row('a.md').click();
    await until(() => h1() === 'あ', 'a を出す');
    row('s').click();
    await until(() => rowButton('b.md') !== undefined, 's を広げる');
    row('b.md').click();
    await until(() => h1() === 'い' && labels().length === 2, 'b をタブで開く');
    expect(h.allowed).toEqual([
      [4, 'a.md'],
      [4, 's/b.md'],
    ]);
    row('a.md').click();
    await until(() => h1() === 'あ', 'a のタブへ戻る');
    await settle();
    expect(labels()).toHaveLength(2);
  });

  it('タブを切り替えると、一覧の印も、見ているファイルに移る', async () => {
    await startWithFolder();
    row('a.md').click();
    await until(() => h1() === 'あ', 'a を出す');
    row('c.md').click();
    await until(() => h1() === 'う' && row('c.md').getAttribute('aria-current') === 'true', 'c を開く');
    expect(row('a.md').getAttribute('aria-current')).not.toBe('true');
    const tabA = labels().find((l) => (l.textContent ?? '').includes('a.md'))!;
    tabA.click();
    await until(() => h1() === 'あ' && row('a.md').getAttribute('aria-current') === 'true', 'a のタブへ');
    expect(row('c.md').getAttribute('aria-current')).not.toBe('true');
  });
});

describe('出す・隠す（§4.5「一覧」ボタンと isSidebarKey、§6 T04 の朝の確認 (2)）', () => {
  it('「一覧」ボタンで隠し、もう一度押すと出す。aria-pressed と境目も合わせて変わり、覚える', async () => {
    await startWithFolder();
    toggleButton().click();
    expect(hidden(sidebar())).toBe(true);
    expect(hidden(resizer())).toBe(true);
    expect(hidden(toggleButton())).toBe(false);
    expect(toggleButton().getAttribute('aria-pressed')).toBe('false');
    expect(stored()).toEqual({ visible: false, width: 240 });
    toggleButton().click();
    expect(hidden(sidebar())).toBe(false);
    expect(hidden(resizer())).toBe(false);
    expect(toggleButton().getAttribute('aria-pressed')).toBe('true');
    expect(stored()).toEqual({ visible: true, width: 240 });
  });

  it('Ctrl+B（macOS でないとき）で隠し、もう一度で出す', async () => {
    await startWithFolder();
    key({ key: 'b', ctrlKey: true });
    expect(hidden(sidebar())).toBe(true);
    expect(stored()).toMatchObject({ visible: false });
    key({ key: 'b', ctrlKey: true });
    expect(hidden(sidebar())).toBe(false);
    expect(stored()).toMatchObject({ visible: true });
  });

  it('Ctrl+Shift+B・Ctrl+Alt+B・変換中の Ctrl+B では変わらない', async () => {
    await startWithFolder();
    key({ key: 'B', ctrlKey: true, shiftKey: true });
    key({ key: 'b', ctrlKey: true, altKey: true });
    key({ key: 'b', ctrlKey: true, isComposing: true });
    expect(hidden(sidebar())).toBe(false);
  });

  it('フォルダを開いていなければ、Ctrl+B でも一覧・「一覧」ボタンを出さない', async () => {
    await start();
    await settle();
    key({ key: 'b', ctrlKey: true });
    await settle();
    expect(hidden(sidebar())).toBe(true);
    expect(hidden(toggleButton())).toBe(true);
    expect(hidden(resizer())).toBe(true);
  });

  it('フォルダを開いていなければ、「一覧」ボタン・Ctrl+B は何もせず、visible も変えない（後で開いたとき出る）', async () => {
    // 設計メモ T04「解釈したこと」8。restore を待たせておき、フォルダが無い間に押す
    let finish: (info: FolderInfo | null) => void = () => {};
    h.restore = () =>
      new Promise<FolderInfo | null>((resolve) => {
        finish = resolve;
      });
    await start();
    await until(() => h.restoreAt.length > 0, 'restore を呼ぶ');
    toggleButton().click();
    key({ key: 'b', ctrlKey: true });
    toggleButton().click();
    key({ key: 'b', ctrlKey: true });
    key({ key: 'b', ctrlKey: true });
    await settle();
    expect(hidden(sidebar())).toBe(true);
    expect(hidden(toggleButton())).toBe(true);
    expect(hidden(resizer())).toBe(true);
    expect(stored()).toBeNull();
    // 押した回数は奇数（5 回）なので、visible を反転していれば、前のフォルダは隠れて出る
    finish({ id: 4, name: 'd' });
    await until(() => rowButton('a.md') !== undefined, '一覧に a.md が出る');
    expect(hidden(sidebar())).toBe(false);
    expect(toggleButton().getAttribute('aria-pressed')).toBe('true');
  });
});

describe('幅（§4.5「#sidebar-resizer を引いて変える」、§6 T04 の朝の確認 (2)）', () => {
  it('既定の幅は 240px', async () => {
    await startWithFolder();
    expect(sidebar().style.width).toBe('240px');
  });

  it('境目を右へ 90 引くと 330px になり、離すと覚える。離した後に動かしても変わらない', async () => {
    await startWithFolder();
    pointer('pointerdown', 240);
    pointer('pointermove', 300);
    pointer('pointermove', 330);
    expect(sidebar().style.width).toBe('330px');
    pointer('pointerup', 330);
    expect(stored()).toEqual({ visible: true, width: 330 });
    pointer('pointermove', 400);
    expect(sidebar().style.width).toBe('330px');
  });

  it('引いた幅は範囲に収める（ウィンドウ 1024: 最小 160、最大 480）', async () => {
    await startWithFolder();
    pointer('pointerdown', 240);
    pointer('pointermove', -500);
    expect(sidebar().style.width).toBe('160px');
    pointer('pointermove', 5000);
    expect(sidebar().style.width).toBe('480px');
    pointer('pointerup', 5000);
    expect(stored()).toEqual({ visible: true, width: 480 });
  });

  it('境目を押していないときの pointermove では変わらない', async () => {
    await startWithFolder();
    pointer('pointermove', 400);
    expect(sidebar().style.width).toBe('240px');
  });
});

describe('次に起動したとき（§4.5「localStorage の markmaid.sidebar」、§6 T04「隠した状態と幅…を覚えている」）', () => {
  it('隠していたら、隠したまま起動する（「一覧」ボタンは出て、押されていない）。押せば出る', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":false,"width":300}');
    h.restore = async () => ({ id: 4, name: 'd' });
    await start();
    await until(() => !hidden(toggleButton()), '「一覧」ボタンが出る');
    await settle();
    expect(hidden(sidebar())).toBe(true);
    expect(hidden(resizer())).toBe(true);
    expect(toggleButton().getAttribute('aria-pressed')).toBe('false');
    toggleButton().click();
    expect(hidden(sidebar())).toBe(false);
    await until(() => rowButton('a.md') !== undefined, '一覧に a.md が出る');
    expect(sidebar().style.width).toBe('300px');
  });

  it('覚えた幅で起動する', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":300}');
    await startWithFolder();
    expect(sidebar().style.width).toBe('300px');
  });

  it('覚えた幅がウィンドウに対して広すぎれば、収めて出す（ウィンドウ 600: 最大 340）', async () => {
    setWindowWidth(600);
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":400}');
    await startWithFolder();
    expect(sidebar().style.width).toBe('340px');
  });

  it('一覧を出した後にウィンドウを狭くすると（resize）、一覧の幅を新しい最大に収め直す（600: 340、420: 160）', async () => {
    // §4.5 の最大（ウィンドウの幅 − 260）、§6 T04「ウィンドウを最小にしてもはみ出さない」（テストレビューの指摘 3）
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":400}');
    await startWithFolder();
    expect(sidebar().style.width).toBe('400px');
    setWindowWidth(600);
    window.dispatchEvent(new Event('resize'));
    await until(() => sidebar().style.width === '340px', 'ウィンドウ 600 で 340px');
    setWindowWidth(420);
    window.dispatchEvent(new Event('resize'));
    await until(() => sidebar().style.width === '160px', 'ウィンドウ 420 で 160px');
  });
});

describe('ウィンドウに戻ったとき（§4.5「focus で refresh」、§6 T04 の朝の確認 (4)）', () => {
  it('足されたファイルが一覧に出る', async () => {
    await startWithFolder();
    h.tree = { ...TREE(), '': [ent('a.md'), ent('s', 'folder'), ent('c.md'), ent('new.md')] };
    window.dispatchEvent(new Event('focus'));
    await until(() => rowButton('new.md') !== undefined, 'new.md が出る');
  });

  it('フォルダを開いていなければ、読みに行かない', async () => {
    await start();
    await settle();
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(h.listed).toEqual([]);
  });
});

// ---------------------------------------------------------------- うまくいかない場合

describe('前のフォルダが無いとき（§6 T04「一覧を出さずに起動する」）', () => {
  it('restore が null なら、一覧も「一覧」ボタンも出さず、知らせない。ファイルは開ける', async () => {
    await start();
    await until(() => h.restoreAt.length > 0, 'restore を呼ぶ');
    await settle();
    expect(hidden(sidebar())).toBe(true);
    expect(hidden(toggleButton())).toBe(true);
    expect(hidden(resizer())).toBe(true);
    expect(h.listed).toEqual([]);
    expect(h.notified).toEqual([]);
    h.openFiles!(['/d/a.md']);
    await until(() => h1() === 'あ', 'a を出す');
  });

  it('restore が失敗しても、一覧を出さずに起動し、ほかは使える', async () => {
    h.restore = async () => {
      throw new Error('呼べません');
    };
    await start();
    await until(() => h.restoreAt.length > 0, 'restore を呼ぶ');
    await settle();
    expect(hidden(sidebar())).toBe(true);
    expect(hidden(toggleButton())).toBe(true);
    h.openFiles!(['/d/a.md']);
    await until(() => h1() === 'あ', 'a を出す');
    h.chooseAnswers = [{ id: 9, name: '選んだ' }];
    openFolderButton().click();
    await until(() => rowButton('a.md') !== undefined, 'フォルダを開ける');
  });
});

describe('選ぶのを取り消したとき・選べなかったとき（§4.2・§4.4）', () => {
  it('開いていないときに取り消すと、何も出さない', async () => {
    await start();
    await settle();
    h.chooseAnswers = [null];
    openFolderButton().click();
    await until(() => h.chooseCalls === 1, 'choose を呼ぶ');
    await settle();
    expect(hidden(sidebar())).toBe(true);
    expect(hidden(toggleButton())).toBe(true);
  });

  it('開いているときに取り消すと、今の一覧のまま', async () => {
    await startWithFolder();
    row('s').click();
    await until(() => rowButton('b.md') !== undefined, 's を広げる');
    h.chooseAnswers = [null];
    openFolderButton().click();
    await until(() => h.chooseCalls === 1, 'choose を呼ぶ');
    await settle();
    expect(hidden(sidebar())).toBe(false);
    expect(rowButton('b.md')).toBeDefined();
    expect(sidebar().textContent).toContain('d');
  });

  it('選べなかった（失敗）ときは知らせ、今の一覧のまま', async () => {
    await startWithFolder();
    h.chooseAnswers = [new Error('このフォルダは開けません')];
    openFolderButton().click();
    await until(() => h.chooseCalls === 1, 'choose を呼ぶ');
    await until(() => status() !== '' || h.notified.length > 0, '知らせる');
    expect(rowButton('a.md')).toBeDefined();
    expect(hidden(sidebar())).toBe(false);
  });
});

describe('読めないフォルダ（§4.4、§6 T04「読めないフォルダがあっても、ほかは使える」）', () => {
  it('広げたフォルダが読めないと、一覧の中に理由が出る（ボタンではない）。ほかのファイルは開ける', async () => {
    h.tree = { ...TREE(), s: '権限がありません' };
    await startWithFolder();
    row('s').click();
    await until(() => (sidebar().textContent ?? '').includes('権限がありません'), '理由を出す');
    expect(all('#sidebar button').some((b) => (b.textContent ?? '').includes('権限がありません'))).toBe(false);
    row('c.md').click();
    await until(() => h1() === 'う', 'c を出す');
  });
});

describe('ファイルを開けないとき（§4.5「失敗したら知らせて、読み直す」）', () => {
  it('許可が得られなければ知らせ、一覧を読み直す。タブは増えない', async () => {
    await startWithFolder();
    h.allowFails.add('a.md');
    const listedBefore = h.listed.length;
    row('a.md').click();
    await until(() => status() !== '' || h.notified.length > 0, '知らせる');
    await until(() => h.listed.length > listedBefore && h.listed.at(-1)?.[1] === '', '読み直す');
    await settle();
    expect(h1()).toBe('');
    expect(labels()).toHaveLength(1);
  });

  it('消えたファイルを押したら、読み直した一覧から消える', async () => {
    await startWithFolder();
    h.allowFails.add('c.md');
    h.tree = { ...TREE(), '': [ent('a.md'), ent('s', 'folder')] };
    row('c.md').click();
    await until(() => rowButton('c.md') === undefined, 'c.md が消える');
    expect(rowButton('a.md')).toBeDefined();
  });
});

describe('覚えた値が壊れている・覚えられないとき（§4.5、§6 T04「既定の値で動く」）', () => {
  it('壊れた値なら、既定の値（出す・240px）で動く', async () => {
    localStorage.setItem('markmaid.sidebar', '{');
    await startWithFolder();
    expect(hidden(sidebar())).toBe(false);
    expect(sidebar().style.width).toBe('240px');
    toggleButton().click();
    expect(stored()).toEqual({ visible: false, width: 240 });
  });

  it('形が違う項目だけ既定の値にする', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":"no","width":300}');
    await startWithFolder();
    expect(hidden(sidebar())).toBe(false);
    expect(sidebar().style.width).toBe('300px');
  });

  it('localStorage を読めなくても、既定の値で動く', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('使えません');
    });
    await startWithFolder();
    expect(hidden(sidebar())).toBe(false);
    expect(sidebar().style.width).toBe('240px');
  });

  it('localStorage に書けなくても、出し入れと幅の変更はできる', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('いっぱいです');
    });
    await startWithFolder();
    toggleButton().click();
    expect(hidden(sidebar())).toBe(true);
    key({ key: 'b', ctrlKey: true });
    expect(hidden(sidebar())).toBe(false);
    pointer('pointerdown', 240);
    pointer('pointermove', 300);
    pointer('pointerup', 300);
    expect(sidebar().style.width).toBe('300px');
  });
});

describe('名前の中の HTML（H3、§6 T04「フォルダ名・ファイル名は textContent」）', () => {
  it('フォルダの名前・ファイルの名前の HTML は、要素にならない', async () => {
    h.restore = async () => ({ id: 4, name: '<img src=x>' });
    // 名前に / を含むので ent() を使わない（relative は名前と別にする）
    h.tree = { '': [{ name: '<b>太</b>.md', relative: 'x.md', path: '/d/x.md', kind: 'file' }] };
    await start();
    await until(() => rowButton('<b>太</b>.md') !== undefined, '一覧に出る');
    expect(sidebar().querySelector('img, b')).toBeNull();
    expect(sidebar().textContent).toContain('<img src=x>');
  });
});
