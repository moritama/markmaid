import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// 指示書 §5.5（置き場所：左側の二段）と §6 T07 の受け入れ条件のうち、画面全体で確かめられるものを、
// index.html と main.ts を本物のまま動かして確かめる。
// T08 で書き換えた（設計メモ T08「期待値を変えた既存テスト」）。§5.6 が T07 の形より優先する（§1）:
// - ツールバーの「一覧」「目次」のボタンは無い。段の見出し（#folder-header・#outline-header）で段を開閉し、
//   左側全体（#side）は Ctrl+B・メニューで出し入れする
// - 幅は #side の style.width だけに入れる（#sidebar・#outline の style.width は使わない）。値の計算・覚える場所は今のまま
// - 境目（#sidebar-resizer）は #side と同じに出る・隠れる
// 残した T07 の動き: 二段が #side の中に並ぶ、片方だけにできる、幅がウィンドウに合う、境目を引いて幅が変わり次の起動でも同じ、
// フォルダを開いていなくても目次を出して幅を変えられる、狭いウィンドウでも本文に重ならない。
// T08 で足した段の動き（見出し・高さの境目・覚え方）は tests/side-sections-wiring.test.ts。
// Tauri に頼る src/platform/ の部品は、src/ports/ と同じ形の偽物に差し替える（tests/outline-wiring.test.ts と同じやり方）。
// 幅の期待値は clampSidebarWidth の式: min(max(160, min(480, ウィンドウ − 260)), max(160, 覚えた幅))。
//   1200 → 上限 480、600 → 340、420 → max(160, 160) = 160

const h = vi.hoisted(() => ({
  files: new Map<string, string>(),
  canClose: null as null | (() => Promise<boolean>),
  launched: [] as string[],
  restoreFolder: (() => Promise.resolve(null)) as () => Promise<{ id: number; name: string } | null>,
  menu: null as null | ((command: string) => void),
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
    guardClose: async (canClose: () => Promise<boolean>) => {
      h.canClose = canClose;
    },
  }),
}));
vi.mock('../src/platform/tauri-launch', () => ({
  onOpenFiles: async (handler: (paths: string[]) => void) => {
    const paths = h.launched.splice(0);
    if (paths.length > 0) handler(paths);
  },
}));
vi.mock('../src/platform/tauri-menu', () => ({ onCloseTab: async () => {} }));
vi.mock('../src/platform/tauri-commands', () => ({
  onMenuCommand: async (handler: (command: string) => void) => {
    h.menu = handler;
  },
}));
vi.mock('../src/platform/tauri-folders', () => ({
  tauriFolders: {
    choose: async () => null,
    restore: () => h.restoreFolder(),
    list: async () => ({
      entries: [{ name: 'f.md', relative: 'f.md', path: '/f/f.md', kind: 'file' }],
      truncated: false,
    }),
    allowFile: async (_id: number, relative: string) => `/f/${relative}`,
  },
}));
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
  tauriPrompts: { confirmUnsaved: async () => 'cancel', notify: async () => {} },
}));
vi.mock('../src/platform/tauri-external-changes', () => ({
  tauriExternalChanges: {
    stamp: async (p: string) => (h.files.has(p) ? '1' : null),
    confirmReload: async () => true,
  },
}));
vi.mock('../src/platform/tauri-file-key', () => ({ tauriFileKey: async (p: string) => p }));
vi.mock('../src/platform/tauri-images', () => ({
  createTauriImageLoader: () => ({ load: async () => null, clear: () => {} }),
}));
vi.mock('../src/platform/tauri-app-info', () => ({ appVersion: async () => '1.2.3' }));
vi.mock('../src/platform/tauri-link-opener', () => ({ tauriLinkOpener: { open: async () => {} } }));
vi.mock('mermaid', () => ({ default: { initialize: () => {}, run: async () => {} } }));
vi.mock('../src/ui/editor', () => ({
  createEditor: () => ({ setText: () => {}, focus: () => {}, show: () => {}, forget: () => {} }),
}));

// jsdom の Range には getClientRects・getBoundingClientRect が無い（tests/outline-wiring.test.ts と同じ補い）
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
const realSetTimeout = globalThis.setTimeout;
const realSleep = (ms: number): Promise<void> => new Promise((r) => realSetTimeout(r, ms));
const originalWidth = window.innerWidth;

let spies: { mockRestore(): void }[] = [];
const listened: [EventTarget, string, EventListenerOrEventListenerObject, boolean | EventListenerOptions | undefined][] = [];
const problems: unknown[] = [];
const onUnhandled = (reason: unknown): void => {
  problems.push(reason);
};
const onError = (e: Event): void => {
  problems.push((e as ErrorEvent).error ?? e);
};

const setWidth = (w: number): void => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: w });
};

const prepareDom = (): void => {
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
  window.addEventListener('error', onError);
};

const teardownApp = (): void => {
  for (const s of spies) s.mockRestore();
  spies = [];
  for (const [target, type, listener, options] of listened.splice(0)) target.removeEventListener(type, listener, options);
  window.removeEventListener('error', onError);
  document.body.replaceChildren();
  h.canClose = null;
  h.menu = null;
};

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('setInterval', () => 1);
  vi.stubGlobal('clearInterval', () => {});
  localStorage.clear();
  setWidth(1200);
  h.files.clear();
  h.launched = [];
  h.restoreFolder = () => Promise.resolve(null);
  problems.length = 0;
  process.on('unhandledRejection', onUnhandled);
  prepareDom();
});

afterEach(() => {
  teardownApp();
  process.off('unhandledRejection', onUnhandled);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  setWidth(originalWidth);
});

// ---------------------------------------------------------------- 操作と観察
const $ = <T extends HTMLElement>(q: string): T => document.querySelector<T>(q)!;
const sidebar = (): HTMLElement => $('#sidebar');
const outline = (): HTMLElement => $('#outline');
const resizer = (): HTMLElement => $('#sidebar-resizer');
const side = (): HTMLElement => $('#side');
/** HTMLElement.hidden の型は boolean | 'until-found' なので、boolean にそろえる */
const isShown = (el: HTMLElement): boolean => el.hidden !== true;
/** 左側が出ていて、その中の el も出ている */
const visible = (el: HTMLElement): boolean => isShown(side()) && isShown(el);
/** [一覧, 目次, 境目] が見えているか */
const shown = (): boolean[] => [visible(sidebar()), visible(outline()), isShown(resizer())];
/** 左側の幅（#side の style.width）。#sidebar・#outline には幅を入れない（§5.6）ことも確かめる */
const width = (): string => {
  expect([sidebar().style.width, outline().style.width], '#sidebar・#outline の style.width').toEqual(['', '']);
  return side().style.width;
};
const storedSidebar = (): unknown => {
  const raw = localStorage.getItem('markmaid.sidebar');
  return raw === null ? null : (JSON.parse(raw) as unknown);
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
const resize = (w: number): void => {
  setWidth(w);
  window.dispatchEvent(new Event('resize'));
};
const ctrlB = (): void => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true, cancelable: true }));
};
/** 前の「目次」ボタンの代わりに、目次の段の見出しを押す（左側が出ていれば、同じく目次が出る・隠れる） */
const clickOutline = (): void => $('#outline-header').click();
/** 前の「一覧」ボタンの代わりに、フォルダの段の見出しを押す（一覧の段が畳まれる・開く） */
const clickFolder = (): void => $('#folder-header').click();

const flush = async (): Promise<void> => {
  await realSleep(1);
};
const until = async (f: () => boolean, what: string): Promise<void> => {
  for (let i = 0; i < 600; i += 1) {
    if (f()) return;
    await flush();
  }
  throw new Error(`待っても成り立たない: ${what}`);
};
const settle = async (): Promise<void> => {
  for (let i = 0; i < 15; i += 1) await flush();
};

const A = '/docs/a.md';
const FILES: Record<string, string> = { [A]: '# あ\n\n## い\n' };
const FOLDER = { id: 1, name: 'フォルダ' };

const start = async (): Promise<void> => {
  for (const [p, text] of Object.entries(FILES)) h.files.set(p, text);
  h.launched = [A];
  await import('../src/main');
  await until(() => h.canClose !== null, 'guardClose を登録する');
  await until(() => document.querySelector('#preview h1') !== null, 'a.md を出す');
  await settle();
};
const startWithFolder = async (): Promise<void> => {
  h.restoreFolder = () => Promise.resolve(FOLDER);
  await start();
  await until(() => $('#folder-header').textContent === FOLDER.name, 'フォルダの段の見出しに名前が出る');
  await settle();
};
const restart = async (): Promise<void> => {
  teardownApp();
  vi.resetModules();
  prepareDom();
  await start();
};

// ================================================================ うまくいく場合
describe('一覧と目次を両方出すと、左側に上下の二段で並ぶ（§5.5、§6 T07 うまくいく場合）', () => {
  it('両方開くと、どちらも #side の中に出て、境目も出る。幅は #side に覚えた幅（300px）', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":300}');
    await startWithFolder();
    expect(shown()).toEqual([true, false, true]);
    clickOutline();
    await settle();
    expect(shown()).toEqual([true, true, true]);
    expect(side().contains(sidebar())).toBe(true);
    expect(side().contains(outline())).toBe(true);
    expect(width()).toBe('300px');
    // 「目次」の文字は段の見出し（#outline-header）。#outline の中は T04 の行（button.outline-row）だけで、ほかの要素を足さない
    expect([...outline().children].map((e) => `${e.tagName}.${e.className}`)).toEqual(['BUTTON.outline-row', 'BUTTON.outline-row']);
    expect(outline().textContent).not.toContain('目次');
    expect(problems).toEqual([]);
  });

  it('両方出ているときにウィンドウの幅を変えると、左側の幅が収め直される（覚えた幅 400: 600 → 340、420 → 160、1200 → 400）', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":400}');
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(shown()).toEqual([true, true, true]);
    expect(width()).toBe('400px');
    resize(600);
    await until(() => side().style.width === '340px', 'ウィンドウ 600 で 340px');
    resize(420);
    await until(() => side().style.width === '160px', 'ウィンドウ 420 で 160px');
    resize(1200);
    await until(() => side().style.width === '400px', 'ウィンドウ 1200 で 400px に戻る');
    expect(width()).toBe('400px');
    expect(problems).toEqual([]);
  });

  it('片方だけにできる: 目次の段を畳むと一覧だけ、目次を開いて一覧の段を畳むと目次だけ。どちらも境目は出たまま', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":300}');
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(shown()).toEqual([true, true, true]);
    clickOutline();
    await settle();
    expect(shown()).toEqual([true, false, true]);
    clickOutline();
    await settle();
    clickFolder();
    await settle();
    expect(shown()).toEqual([false, true, true]);
    expect(width()).toBe('300px');
    expect(problems).toEqual([]);
  });

  it('境目を引くと、引いている途中で左側の幅が変わる。離すと覚え、次の起動でも同じ幅', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(width()).toBe('240px');
    pointer('pointerdown', 240);
    pointer('pointermove', 300);
    // 離すのを待たない
    expect(width()).toBe('300px');
    pointer('pointermove', 330);
    expect(width()).toBe('330px');
    pointer('pointerup', 330);
    expect(storedSidebar()).toEqual({ visible: true, width: 330 });

    h.restoreFolder = () => Promise.resolve(FOLDER);
    await restart();
    await until(() => visible(sidebar()), '次の起動で一覧が出る');
    await settle();
    expect(shown()).toEqual([true, true, true]);
    expect(width()).toBe('330px');
    expect(problems).toEqual([]);
  });

  it('引いた幅は範囲に収める（ウィンドウ 1200: 最小 160、最大 480）', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    pointer('pointerdown', 240);
    pointer('pointermove', -500);
    expect(width()).toBe('160px');
    pointer('pointermove', 5000);
    expect(width()).toBe('480px');
    pointer('pointerup', 5000);
    expect(storedSidebar()).toEqual({ visible: true, width: 480 });
  });

  it('順番を入れ替えても同じ: 目次が先に出ていて、前のフォルダの復元が後で終わっても、一覧は同じ幅の左側に出る', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":300}');
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    let finish: (folder: { id: number; name: string }) => void = () => {};
    h.restoreFolder = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    await start();
    // まだフォルダが無い: 一覧は出ず、目次は出る
    expect(shown()).toEqual([false, true, true]);
    expect(width()).toBe('300px');
    finish(FOLDER);
    await until(() => visible(sidebar()), '一覧が出る');
    await settle();
    expect(shown()).toEqual([true, true, true]);
    expect(width()).toBe('300px');
    expect(problems).toEqual([]);
  });
});

// ================================================================ うまくいかない場合
describe('フォルダを開いていないとき（§5.5・§5.6「フォルダを開いていなくても」、§6 T07・T08 うまくいかない場合）', () => {
  it('目次を出せる。一覧は隠れたまま、境目は出て、幅は覚えた幅', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":300}');
    await start();
    expect(shown()).toEqual([false, false, true]);
    clickOutline();
    await settle();
    expect(shown()).toEqual([false, true, true]);
    expect(document.querySelector('#toggle-sidebar, #toggle-outline')).toBeNull();
    expect(width()).toBe('300px');
    expect(problems).toEqual([]);
  });

  it('境目を引いて幅を変えられる。覚えるのは markmaid.sidebar の幅（出し入れは変えない）。次の起動でもその幅', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":240}');
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await start();
    expect(shown()).toEqual([false, true, true]);
    expect(width()).toBe('240px');
    pointer('pointerdown', 240);
    pointer('pointermove', 320);
    expect(width()).toBe('320px');
    pointer('pointerup', 320);
    expect(storedSidebar()).toEqual({ visible: true, width: 320 });

    await restart();
    expect(shown()).toEqual([false, true, true]);
    expect(width()).toBe('320px');
    expect(problems).toEqual([]);
  });

  it('ウィンドウの幅に合わせて左側の幅を収め直す（覚えた幅 400: 1200 → 400、600 → 340、420 → 160、1200 → 400）', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":400}');
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await start();
    expect(width()).toBe('400px');
    resize(600);
    await until(() => side().style.width === '340px', 'ウィンドウ 600 で 340px');
    resize(420);
    await until(() => side().style.width === '160px', 'ウィンドウ 420 で 160px');
    resize(1200);
    await until(() => side().style.width === '400px', 'ウィンドウ 1200 で 400px に戻る');
    expect(problems).toEqual([]);
  });

  // T08 で書き換えた。前は「目次を隠している間に狭くしてから出す」。今は左側全体を Ctrl+B で隠している間に狭くする
  it('左側を隠している間にウィンドウを狭くしてから出しても、出したときのウィンドウの幅に合う（600 → 340px）', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":400}');
    await start();
    ctrlB();
    await settle();
    expect(isShown(side())).toBe(false);
    resize(600);
    await settle();
    ctrlB();
    await settle();
    expect(isShown(side())).toBe(true);
    expect(width()).toBe('340px');
  });

  it('狭いウィンドウ（420）で目次を開いた状態で起動しても、左側の幅は 160px', async () => {
    setWidth(420);
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await start();
    expect(shown()).toEqual([false, true, true]);
    expect(width()).toBe('160px');
  });
});

// T08 で書き換えた。前は「一覧も目次も隠すと、境目も左側の余白も残らない」（ボタンで両方を隠す）。
// 今は段を両方畳むと見出しの 2 行が残り（tests/side-sections-wiring.test.ts）、左側全体を消すのは Ctrl+B・メニュー（§5.6）
describe('左側全体を隠すと、境目も左側も残らない（§5.6「#sidebar-resizer.hidden は #side.hidden と同じ」）', () => {
  it('両方の段が開いているときに Ctrl+B で隠すと、#side と境目が隠れる。もう一度で、同じ段の形で出る', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(shown()).toEqual([true, true, true]);
    ctrlB();
    await settle();
    expect([isShown(side()), isShown(resizer())]).toEqual([false, false]);
    expect(shown()).toEqual([false, false, false]);
    ctrlB();
    await settle();
    expect(shown()).toEqual([true, true, true]);
    expect(problems).toEqual([]);
  });

  it('フォルダを開いていないときも、Ctrl+B で隠すと境目も隠れる。もう一度出すと境目も出る', async () => {
    await start();
    clickOutline();
    await settle();
    expect(shown()).toEqual([false, true, true]);
    ctrlB();
    await settle();
    expect([isShown(side()), isShown(resizer())]).toEqual([false, false]);
    ctrlB();
    await settle();
    expect(shown()).toEqual([false, true, true]);
  });

  it('左側を隠したと覚えていれば、前のフォルダを開いて起動しても、左側も境目も出ない', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":false,"width":300}');
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect([isShown(side()), isShown(resizer())]).toEqual([false, false]);
  });
});

// T08 で書き換えた。前は「「一覧」のボタン・Ctrl+B・メニューで一覧を隠しても、目次が出ていれば境目は消えない」。
// 今は一覧を畳むのはフォルダの段の見出しで、Ctrl+B・メニューは左側全体を隠す（§5.6）
describe('目次だけを出しているときに一覧の段を畳んでも、境目は消えない（§5.6）', () => {
  it('フォルダの段の見出しで一覧を畳んでも、目次が出ていれば境目は出たまま。もう一度で一覧が出る', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(shown()).toEqual([true, true, true]);
    clickFolder();
    await settle();
    expect(shown()).toEqual([false, true, true]);
    clickFolder();
    await settle();
    expect(shown()).toEqual([true, true, true]);
    expect(problems).toEqual([]);
  });

  it('メニューの「サイドバーを出す・隠す」は、左側全体を隠す（境目も隠れる）', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(shown()).toEqual([true, true, true]);
    expect(h.menu).not.toBeNull();
    h.menu!('toggle-sidebar');
    await settle();
    expect([isShown(side()), isShown(resizer())]).toEqual([false, false]);
    expect(problems).toEqual([]);
  });

  it('一覧の段を畳んだと覚えていて、前のフォルダの復元が後で終わっても、畳んだまま。目次と境目は出たまま', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":300}');
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    localStorage.setItem('markmaid.side', '{"folderOpen":false,"split":0.5}');
    let finish: (folder: { id: number; name: string }) => void = () => {};
    h.restoreFolder = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    await start();
    expect(shown()).toEqual([false, true, true]);
    finish(FOLDER);
    await until(() => $('#folder-header').textContent === FOLDER.name, 'フォルダの段の見出しに名前が出る');
    await settle();
    expect(shown()).toEqual([false, true, true]);
    expect(width()).toBe('300px');
    // 一覧の段を開くと、同じ幅で出る
    clickFolder();
    await settle();
    expect(shown()).toEqual([true, true, true]);
    expect(width()).toBe('300px');
  });
});

describe('狭いウィンドウ（420 px）でも、目次が本文に重ならない（§5.5、H13、§6 T07 うまくいかない場合）', () => {
  it('目次は #side の中（本文 .content の外）にあり、重ねる印（data-overlay）も位置の指定も付かない。編集モードでも同じ', async () => {
    setWidth(420);
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(shown()).toEqual([true, true, true]);
    expect(width()).toBe('160px');
    expect($('.content').contains(outline())).toBe(false);
    const check = (): void => {
      expect(outline().hasAttribute('data-overlay')).toBe(false);
      expect(outline().style.position).toBe('');
      expect(outline().style.top).toBe('');
      expect(outline().style.right).toBe('');
    };
    check();
    $('#toggle-mode').click();
    await until(() => $('#toggle-mode').getAttribute('aria-pressed') === 'true', '編集モードになる');
    await settle();
    check();
    resize(1200);
    await settle();
    check();
    // ウィンドウを広げると、覚えた幅（既定 240）に戻る
    await until(() => side().style.width === '240px', 'ウィンドウ 1200 で 240px');
    expect(problems).toEqual([]);
  });
});
