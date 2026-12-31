import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// 指示書 §5.5（置き場所：左側の二段）と §6 T07 の受け入れ条件のうち、画面全体で確かめられるものを、
// index.html と main.ts を本物のまま動かして確かめる。
// - 一覧（#sidebar）と目次（#outline）は左側の #side の中で、ボタンで別々に出し入れする
// - 幅は両方の style.width に同じ clampSidebarWidth(覚えた幅, window.innerWidth) の px。覚える場所は markmaid.sidebar
// - 境目（#sidebar-resizer）は、どちらかが出ていれば出し、両方隠れていれば隠す
// - フォルダを開いていなくても、目次だけを出し、境目で幅を変え、ウィンドウの幅に合わせられる
// - 目次は本文に重ねない（data-overlay も位置の指定も付けない）
// 二段の高さ・それぞれの中だけのスクロールは、jsdom に大きさが無いので tests/side-static.test.ts で CSS の文字を見て、
// 見た目は目視（設計メモ T07「目視確認」）。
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
  setFolderMenu: async () => {},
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
/** [一覧, 目次, 境目] が出ているか */
const shown = (): boolean[] => [sidebar(), outline(), resizer()].map(isShown);
/** [一覧, 目次] の style.width */
const widths = (): string[] => [sidebar().style.width, outline().style.width];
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
const clickOutline = (): void => $('#toggle-outline').click();
const clickSidebar = (): void => $('#toggle-sidebar').click();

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
  await until(() => !$('#toggle-sidebar').hidden, '「一覧」のボタンが出る');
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
  it('両方出すと、どちらも #side の中に出て、境目も出る。幅は両方とも覚えた幅（300px）', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":300}');
    await startWithFolder();
    expect(shown()).toEqual([true, false, true]);
    clickOutline();
    await settle();
    expect(shown()).toEqual([true, true, true]);
    expect(sidebar().parentElement).toBe(side());
    expect(outline().parentElement).toBe(side());
    expect(widths()).toEqual(['300px', '300px']);
    // 「目次」の文字は CSS の ::before。#outline の中は T04 の行（button.outline-row）だけで、ほかの要素を足さない
    expect([...outline().children].map((e) => `${e.tagName}.${e.className}`)).toEqual(['BUTTON.outline-row', 'BUTTON.outline-row']);
    expect(outline().textContent).not.toContain('目次');
    expect(problems).toEqual([]);
  });

  it('両方出ているときにウィンドウの幅を変えると、一覧と目次の幅が一緒に収め直される（覚えた幅 400: 600 → 340、420 → 160、1200 → 400）', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":400}');
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(shown()).toEqual([true, true, true]);
    expect(widths()).toEqual(['400px', '400px']);
    resize(600);
    await until(() => widths().join() === '340px,340px', 'ウィンドウ 600 で両方 340px');
    resize(420);
    await until(() => widths().join() === '160px,160px', 'ウィンドウ 420 で両方 160px');
    resize(1200);
    await until(() => widths().join() === '400px,400px', 'ウィンドウ 1200 で両方 400px に戻る');
    expect(problems).toEqual([]);
  });

  it('片方だけにできる: 目次を隠すと一覧だけ、目次を出して一覧を隠すと目次だけ。どちらも境目は出たまま', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":300}');
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(shown()).toEqual([true, true, true]);
    clickOutline();
    await settle();
    expect(shown()).toEqual([true, false, true]);
    clickOutline();
    await settle();
    clickSidebar();
    await settle();
    expect(shown()).toEqual([false, true, true]);
    expect(outline().style.width).toBe('300px');
    expect(problems).toEqual([]);
  });

  it('境目を引くと、引いている途中で両方の幅が一緒に変わる。離すと覚え、次の起動でも両方その幅', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(widths()).toEqual(['240px', '240px']);
    pointer('pointerdown', 240);
    pointer('pointermove', 300);
    // 離すのを待たない
    expect(widths()).toEqual(['300px', '300px']);
    pointer('pointermove', 330);
    expect(widths()).toEqual(['330px', '330px']);
    pointer('pointerup', 330);
    expect(storedSidebar()).toEqual({ visible: true, width: 330 });

    h.restoreFolder = () => Promise.resolve(FOLDER);
    await restart();
    await until(() => isShown(sidebar()), '次の起動で一覧が出る');
    await settle();
    expect(shown()).toEqual([true, true, true]);
    expect(widths()).toEqual(['330px', '330px']);
    expect(problems).toEqual([]);
  });

  it('引いた幅は範囲に収める（ウィンドウ 1200: 最小 160、最大 480）。両方同じ値になる', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    pointer('pointerdown', 240);
    pointer('pointermove', -500);
    expect(widths()).toEqual(['160px', '160px']);
    pointer('pointermove', 5000);
    expect(widths()).toEqual(['480px', '480px']);
    pointer('pointerup', 5000);
    expect(storedSidebar()).toEqual({ visible: true, width: 480 });
  });

  it('順番を入れ替えても同じ: 目次が先に出ていて、前のフォルダの復元が後で終わっても、一覧は目次と同じ幅で出る', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":300}');
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    let finish: (folder: { id: number; name: string }) => void = () => {};
    h.restoreFolder = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    await start();
    // まだフォルダが無い: 目次だけ
    expect(shown()).toEqual([false, true, true]);
    expect(outline().style.width).toBe('300px');
    finish(FOLDER);
    await until(() => isShown(sidebar()), '一覧が出る');
    await settle();
    expect(shown()).toEqual([true, true, true]);
    expect(widths()).toEqual(['300px', '300px']);
    expect(problems).toEqual([]);
  });
});

// ================================================================ うまくいかない場合
describe('フォルダを開いていないとき（§5.5「フォルダを開いていなくても」、§6 T07 うまくいかない場合）', () => {
  it('目次だけを出せる。一覧と「一覧」のボタンは隠れたまま、境目は出て、幅は覚えた幅', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":300}');
    await start();
    expect(shown()).toEqual([false, false, false]);
    clickOutline();
    await settle();
    expect(shown()).toEqual([false, true, true]);
    expect($('#toggle-sidebar').hidden).toBe(true);
    expect(outline().style.width).toBe('300px');
    expect(problems).toEqual([]);
  });

  it('境目を引いて目次の幅を変えられる。覚えるのは markmaid.sidebar の幅だけ（一覧を出すかどうかは変えない）。次の起動でもその幅', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":false,"width":240}');
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await start();
    expect(shown()).toEqual([false, true, true]);
    expect(outline().style.width).toBe('240px');
    pointer('pointerdown', 240);
    pointer('pointermove', 320);
    expect(outline().style.width).toBe('320px');
    pointer('pointerup', 320);
    expect(storedSidebar()).toEqual({ visible: false, width: 320 });

    await restart();
    expect(shown()).toEqual([false, true, true]);
    expect(outline().style.width).toBe('320px');
    expect(problems).toEqual([]);
  });

  it('ウィンドウの幅に合わせて目次の幅を収め直す（覚えた幅 400: 1200 → 400、600 → 340、420 → 160、1200 → 400）', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":400}');
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await start();
    expect(outline().style.width).toBe('400px');
    resize(600);
    await until(() => outline().style.width === '340px', 'ウィンドウ 600 で 340px');
    resize(420);
    await until(() => outline().style.width === '160px', 'ウィンドウ 420 で 160px');
    resize(1200);
    await until(() => outline().style.width === '400px', 'ウィンドウ 1200 で 400px に戻る');
    expect(problems).toEqual([]);
  });

  it('目次を隠している間にウィンドウを狭くしてから出しても、出したときのウィンドウの幅に合う（600 → 340px）', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":400}');
    await start();
    resize(600);
    await settle();
    clickOutline();
    await settle();
    expect(isShown(outline())).toBe(true);
    expect(outline().style.width).toBe('340px');
  });

  it('狭いウィンドウ（420）で出した状態で起動しても、目次の幅は 160px', async () => {
    setWidth(420);
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await start();
    expect(shown()).toEqual([false, true, true]);
    expect(outline().style.width).toBe('160px');
  });
});

describe('両方隠すと、境目も左側の余白も残らない（§5.5、§6 T07 うまくいかない場合）', () => {
  it('目次 → 一覧の順に隠すと、境目も隠れ、#side には hidden も幅も付かない', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(shown()).toEqual([true, true, true]);
    clickOutline();
    await settle();
    expect(shown()).toEqual([true, false, true]);
    clickSidebar();
    await settle();
    expect(shown()).toEqual([false, false, false]);
    expect(side().hidden).toBe(false);
    expect(side().style.width).toBe('');
    expect(problems).toEqual([]);
  });

  it('一覧 → 目次の順に隠しても、同じ', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    clickSidebar();
    await settle();
    expect(shown()).toEqual([false, true, true]);
    clickOutline();
    await settle();
    expect(shown()).toEqual([false, false, false]);
    expect(side().hidden).toBe(false);
    expect(side().style.width).toBe('');
  });

  it('フォルダを開いていないとき、目次を隠すと境目も隠れる。もう一度出すと境目も出る', async () => {
    await start();
    clickOutline();
    await settle();
    expect(shown()).toEqual([false, true, true]);
    clickOutline();
    await settle();
    expect(shown()).toEqual([false, false, false]);
    expect(side().hidden).toBe(false);
    expect(side().style.width).toBe('');
    clickOutline();
    await settle();
    expect(shown()).toEqual([false, true, true]);
  });

  it('一覧も目次も隠したと覚えていれば、前のフォルダを開いて起動しても、境目は出ない', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":false,"width":300}');
    localStorage.setItem('markmaid.outline', '{"visible":false}');
    await startWithFolder();
    expect(shown()).toEqual([false, false, false]);
  });
});

describe('目次だけを出しているときに「一覧」を隠しても、境目は消えない（§5.5「#sidebar-resizer は…どちらかが出ていれば出し」）', () => {
  it('「一覧」のボタン・Ctrl+B のどちらで一覧を隠しても、目次が出ていれば境目は出たまま', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(shown()).toEqual([true, true, true]);

    clickSidebar();
    await settle();
    expect(shown()).toEqual([false, true, true]);
    clickSidebar();
    await settle();
    expect(shown()).toEqual([true, true, true]);

    ctrlB();
    await settle();
    expect(shown()).toEqual([false, true, true]);
    ctrlB();
    await settle();
    expect(shown()).toEqual([true, true, true]);
    expect(problems).toEqual([]);
  });

  // キーの直後（300 ms 以内）のメニューは、同じ操作の二重として捨てられる（createCommandGate）。そのため別のケースにする
  it('メニューの「一覧を出す・隠す」で一覧を隠しても、目次が出ていれば境目は出たまま', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(shown()).toEqual([true, true, true]);
    expect(h.menu).not.toBeNull();
    h.menu!('toggle-sidebar');
    await settle();
    expect(shown()).toEqual([false, true, true]);
    expect(problems).toEqual([]);
  });

  it('一覧を隠すと覚えていて、前のフォルダの復元が後で終わっても、目次が出ていれば境目は出たまま', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":false,"width":300}');
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    let finish: (folder: { id: number; name: string }) => void = () => {};
    h.restoreFolder = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    await start();
    expect(shown()).toEqual([false, true, true]);
    finish(FOLDER);
    await until(() => !$('#toggle-sidebar').hidden, '「一覧」のボタンが出る');
    await settle();
    expect(shown()).toEqual([false, true, true]);
    expect(outline().style.width).toBe('300px');
    // 一覧を出すと、目次と同じ幅で出る
    clickSidebar();
    await settle();
    expect(shown()).toEqual([true, true, true]);
    expect(widths()).toEqual(['300px', '300px']);
  });
});

describe('狭いウィンドウ（420 px）でも、目次が本文に重ならない（§5.5、H13、§6 T07 うまくいかない場合）', () => {
  it('目次は #side の中（本文 .content の外）にあり、重ねる印（data-overlay）も位置の指定も付かない。編集モードでも同じ', async () => {
    setWidth(420);
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(shown()).toEqual([true, true, true]);
    expect(widths()).toEqual(['160px', '160px']);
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
    // 両方出ているので、ウィンドウを広げると両方とも覚えた幅（既定 240）に戻る
    await until(() => widths().join() === '240px,240px', 'ウィンドウ 1200 で両方 240px');
    expect(problems).toEqual([]);
  });
});
