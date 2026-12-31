import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Command } from '../src/core/commands';
import type { FolderInfo } from '../src/ports/folders';

// 指示書 §5.6（左側の段）と §6 T08 の受け入れ条件を、index.html と main.ts を本物のまま動かして確かめる。
// Tauri に頼る src/platform/ の部品は、src/ports/ と同じ形の偽物に差し替える（tests/side-wiring.test.ts と同じやり方）。
// メニューから届く操作は、main.ts が onMenuCommand に渡した関数を直に呼ぶ。jsdom では main.ts は Ctrl を使う側として動く。
// jsdom には大きさが無いので、境目のテストは #side と #side-divider の getBoundingClientRect を差し替えて書く（§6 T08「注意」）。
// 高さの割合は、開いている段（section）の style.flex の伸びる割合（flexGrow）から求める:
//   割合 = フォルダの段の flexGrow ÷ (フォルダの段 + 目次の段)
// 境目の期待値（設計メモ T08「仕様の解釈」の式）: #side の上端 100・高さ 1000 として
//   割合 = clampSplit((clientY − つかんだ所のずれ − 100) ÷ 1000, 1000)、収める範囲は 80 / 1000 = 0.08 〜 0.92
//   つかんだ所のずれ = pointerdown の clientY − 境目の上端（100 + 割合 × 1000）

const h = vi.hoisted(() => ({
  files: new Map<string, string>(),
  canClose: null as null | (() => Promise<boolean>),
  launched: [] as string[],
  restoreFolder: (() => Promise.resolve(null)) as () => Promise<FolderInfo | null>,
  chooseAnswers: [] as (FolderInfo | null)[],
  chooseCalls: 0,
  take: (async () => null) as () => Promise<FolderInfo | null>,
  onFolder: null as null | (() => void),
  menu: null as null | ((command: Command) => void),
}));

vi.mock('../src/platform/tauri-recent', () => ({
  tauriRecent: {
    rememberFile: async () => {},
    takeFolder: () => h.take(),
    onFolder: async (handler: () => void) => {
      h.onFolder = handler;
    },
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
  onMenuCommand: async (handler: (command: Command) => void) => {
    h.menu = handler;
  },
}));
vi.mock('../src/platform/tauri-folders', () => ({
  tauriFolders: {
    choose: async () => {
      h.chooseCalls += 1;
      return h.chooseAnswers.shift() ?? null;
    },
    restore: () => h.restoreFolder(),
    list: async (id: number) => ({
      entries: [{ name: `f${id}.md`, relative: `f${id}.md`, path: `/f/f${id}.md`, kind: 'file' }],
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

// jsdom の Range には getClientRects・getBoundingClientRect が無い（tests/side-wiring.test.ts と同じ補い）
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

let spies: { mockRestore(): void }[] = [];
const listened: [EventTarget, string, EventListenerOrEventListenerObject, boolean | EventListenerOptions | undefined][] = [];
const problems: unknown[] = [];
const onUnhandled = (reason: unknown): void => {
  problems.push(reason);
};
const onError = (e: Event): void => {
  problems.push((e as ErrorEvent).error ?? e);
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
  h.onFolder = null;
};

const originalWidth = window.innerWidth;
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('setInterval', () => 1);
  vi.stubGlobal('clearInterval', () => {});
  localStorage.clear();
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1200 });
  h.files.clear();
  h.launched = [];
  h.restoreFolder = () => Promise.resolve(null);
  h.chooseAnswers = [];
  h.chooseCalls = 0;
  h.take = async () => null;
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
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: originalWidth });
});

// ---------------------------------------------------------------- 操作と観察
const $ = <T extends HTMLElement>(q: string): T => document.querySelector<T>(q)!;
const el = (id: string): HTMLElement => $(`#${id}`);
const isShown = (e: HTMLElement): boolean => e.hidden !== true;
/** 出ている（hidden の付いていない）ものの名前。左側の中のものは、#side が隠れていても属性のまま見る */
const shown = (): string[] => ['side', 'sidebar', 'folder-empty', 'side-divider', 'outline'].filter((id) => isShown(el(id)));
/** [フォルダの段, 目次の段] の aria-expanded */
const expanded = (): (string | null)[] => ['folder-header', 'outline-header'].map((id) => el(id).getAttribute('aria-expanded'));
/** [フォルダの段, 目次の段] の伸びる割合（style.flex の 1 つ目） */
const grow = (): number[] => ['folder-section', 'outline-section'].map((id) => Number(el(id).style.flexGrow));
/** フォルダの段が占める割合（両方開いているとき） */
const split = (): number => {
  const [a, b] = grow() as [number, number];
  return a / (a + b);
};
const saved = (key: 'side' | 'sidebar' | 'outline'): Record<string, unknown> | null => {
  const raw = localStorage.getItem(`markmaid.${key}`);
  return raw === null ? null : (JSON.parse(raw) as Record<string, unknown>);
};
const rows = (): string[] => [...document.querySelectorAll('#outline button.outline-row')].map((e) => e.textContent ?? '');
const labels = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#tab-bar .tab-label')];

const key = (init: KeyboardEventInit): KeyboardEvent => {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  window.dispatchEvent(e);
  return e;
};
const ctrlB = (): KeyboardEvent => key({ key: 'b', ctrlKey: true });
const outlineKey = (): KeyboardEvent => key({ key: 'O', ctrlKey: true, shiftKey: true });
const menu = (command: Command): void => {
  if (h.menu === null) throw new Error('main.ts が onMenuCommand に関数を渡していない');
  h.menu(command);
};
const clickFolder = (): void => el('folder-header').click();
const clickOutline = (): void => el('outline-header').click();

/** キーとメニューの重なりの判定（createCommandGate）に使う時計を、手で進める時計にする（tests/menu-wiring.test.ts と同じ） */
let clock = 0;
const freezeClock = (): void => {
  clock = 1_000_000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
};
const advance = (ms: number): void => {
  clock += ms;
};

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
const frame = async (): Promise<void> => {
  for (let i = 0; i < 3; i += 1) await new Promise((r) => requestAnimationFrame(() => r(undefined)));
};

/** #side の上端 100・高さ height。境目の上端は、そのときの割合の位置（どちらの求め方の実装でも同じ値になるように） */
const placeSide = (height = 1000): void => {
  el('side').getBoundingClientRect = () => new DOMRect(0, 100, 240, height);
  el('side-divider').getBoundingClientRect = () => new DOMRect(0, 100 + split() * height, 240, 0);
};
const pointer = (on: EventTarget, type: string, clientY: number, button = 0): void => {
  on.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientY, clientX: 10, button, buttons: button === 0 ? 1 : 2, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
};
const down = (clientY: number, button = 0): void => pointer(el('side-divider'), 'pointerdown', clientY, button);
const move = (clientY: number): void => pointer(window, 'pointermove', clientY);
const up = (clientY: number): void => pointer(window, 'pointerup', clientY);

const A = '/docs/a.md';
const B = '/docs/b.md';
const FILES: Record<string, string> = { [A]: '# あ\n\n## い\n', [B]: '# か\n\n## き\n' };
const ONE: FolderInfo = { id: 1, name: 'フォルダ' };
const TWO: FolderInfo = { id: 2, name: '別のフォルダ' };

const start = async (launched: string[] = [A]): Promise<void> => {
  for (const [p, text] of Object.entries(FILES)) h.files.set(p, text);
  h.launched = [...launched];
  await import('../src/main');
  await until(() => h.canClose !== null && h.menu !== null, 'main.ts が動き出す');
  if (launched.length > 0) await until(() => labels().length === launched.length && document.querySelector('#preview h1') !== null, 'ファイルを出す');
  await settle();
};
const startWithFolder = async (launched: string[] = [A]): Promise<void> => {
  h.restoreFolder = () => Promise.resolve(ONE);
  await start(launched);
  await until(() => el('folder-header').textContent === ONE.name && document.querySelector('#sidebar button') !== null, '前のフォルダが出る');
  await settle();
};
const restart = async (launched: string[] = [A]): Promise<void> => {
  teardownApp();
  vi.resetModules();
  prepareDom();
  await start(launched);
};

// ================================================================ うまくいく場合
describe('段の見出しを押すと、その段だけが開く・畳まれる（§5.6、§6 T08 うまくいく場合）', () => {
  it('初め（覚えた値が無い）: 左側が出て、フォルダの段は開き、目次の段は畳まれている。フォルダの段が縦いっぱい', async () => {
    await startWithFolder();
    expect(shown()).toEqual(['side', 'sidebar']);
    expect(expanded()).toEqual(['true', 'false']);
    expect(grow()).toEqual([1, 0]);
    expect(el('folder-section').style.flexBasis).toBe('0px');
    expect([el('outline-section').style.flexGrow, el('outline-section').style.flexShrink, el('outline-section').style.flexBasis]).toEqual(['0', '0', 'auto']);
    expect(problems).toEqual([]);
  });

  it('目次の見出しを押すと目次の段だけが開き、両方開くと境目が出て半分ずつ。もう一度で目次だけ畳まれ、フォルダの段が広がる', async () => {
    await startWithFolder();
    clickOutline();
    expect(shown()).toEqual(['side', 'sidebar', 'side-divider', 'outline']);
    expect(expanded()).toEqual(['true', 'true']);
    expect(grow()).toEqual([0.5, 0.5]);
    expect(rows()).toEqual(['あ', 'い']);
    expect(saved('outline')).toEqual({ visible: true });
    clickOutline();
    expect(shown()).toEqual(['side', 'sidebar']);
    expect(expanded()).toEqual(['true', 'false']);
    expect(grow()).toEqual([1, 0]);
    expect(saved('outline')).toEqual({ visible: false });
    expect(problems).toEqual([]);
  });

  it('フォルダの見出しを押すとフォルダの段だけが畳まれ、目次の段が縦いっぱいに広がる。すぐ覚える（markmaid.side）', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(grow()).toEqual([0.5, 0.5]);
    clickFolder();
    expect(shown()).toEqual(['side', 'outline']);
    expect(expanded()).toEqual(['false', 'true']);
    expect(grow()).toEqual([0, 1]);
    expect(el('outline-section').style.flexBasis).toBe('0px');
    expect(saved('side')).toEqual({ folderOpen: false, split: 0.5 });
    clickFolder();
    expect(shown()).toEqual(['side', 'sidebar', 'side-divider', 'outline']);
    expect(saved('side')).toEqual({ folderOpen: true, split: 0.5 });
    expect(problems).toEqual([]);
  });

  it('段の見出しの開け閉めは、左側全体の出し入れ（markmaid.sidebar）を変えない', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":300}');
    await startWithFolder();
    clickFolder();
    clickOutline();
    clickFolder();
    expect(isShown(el('side'))).toBe(true);
    expect(el('side').style.width).toBe('300px');
    expect(localStorage.getItem('markmaid.sidebar')).toBe('{"visible":true,"width":300}');
  });
});

describe('両方開いているとき、境目を上下に引くと高さが変わる（§5.6「境目を引く」、§6 T08 うまくいく場合）', () => {
  it('引いている間は割合だけが変わり、覚えない。離したときに 1 回だけ覚える。離した後の動きでは変わらない', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    placeSide();
    const writes = vi.spyOn(Storage.prototype, 'setItem');
    const sideWrites = (): number => writes.mock.calls.filter(([k]) => k === 'markmaid.side').length;
    down(600);
    move(400);
    expect(split()).toBeCloseTo(0.3, 5);
    move(500);
    expect(split()).toBeCloseTo(0.4, 5);
    expect(sideWrites()).toBe(0);
    expect(saved('side')).toBeNull();
    move(800);
    up(800);
    expect(split()).toBeCloseTo(0.7, 5);
    expect(sideWrites()).toBe(1);
    expect(saved('side')?.['folderOpen']).toBe(true);
    expect(saved('side')?.['split']).toBeCloseTo(0.7, 5);
    move(300);
    expect(split()).toBeCloseTo(0.7, 5);
    expect(sideWrites()).toBe(1);
    expect(problems).toEqual([]);
  });

  it('つかんだ所と境目のずれを保つ（境目の 10 px 下をつかんで 200 px 上へ引くと、割合は 0.5 → 0.3）', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    placeSide();
    down(610);
    move(610);
    expect(split()).toBeCloseTo(0.5, 5);
    move(410);
    expect(split()).toBeCloseTo(0.3, 5);
    up(410);
    expect(saved('side')?.['split']).toBeCloseTo(0.3, 5);
  });

  it('pointercancel でも引くのを終え、そこで覚える。その後の動きでは変わらない', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    placeSide();
    down(600);
    move(350);
    pointer(window, 'pointercancel', 350);
    expect(split()).toBeCloseTo(0.25, 5);
    expect(saved('side')?.['split']).toBeCloseTo(0.25, 5);
    move(900);
    expect(split()).toBeCloseTo(0.25, 5);
  });

  it('左以外のボタン（右クリック）では引き始めない', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    placeSide();
    down(600, 2);
    move(300);
    up(300);
    expect(split()).toBeCloseTo(0.5, 5);
    expect(saved('side')).toBeNull();
  });

  it('境目を押していないときの pointermove では変わらない', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    placeSide();
    move(300);
    expect(split()).toBeCloseTo(0.5, 5);
  });
});

describe('開閉・高さ・幅・出し入れは、次の起動でも同じ（§5.6「覚えるもの」、§6 T08 うまくいく場合）', () => {
  it('引いた高さ（0.7）・開閉・幅が、起動し直しても同じ', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":true,"width":320}');
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    placeSide();
    down(600);
    move(800);
    up(800);
    expect(split()).toBeCloseTo(0.7, 5);

    h.restoreFolder = () => Promise.resolve(ONE);
    await restart();
    await until(() => el('folder-header').textContent === ONE.name, '前のフォルダが出る');
    await settle();
    expect(shown()).toEqual(['side', 'sidebar', 'side-divider', 'outline']);
    expect(expanded()).toEqual(['true', 'true']);
    expect(split()).toBeCloseTo(0.7, 5);
    expect(el('side').style.width).toBe('320px');
    expect(problems).toEqual([]);
  });

  it('フォルダの段を畳み、目次の段を開いて終えると、次の起動でも同じ', async () => {
    await startWithFolder();
    clickFolder();
    clickOutline();
    h.restoreFolder = () => Promise.resolve(ONE);
    await restart();
    await until(() => el('folder-header').textContent === ONE.name, '前のフォルダが出る');
    await settle();
    expect(shown()).toEqual(['side', 'outline']);
    expect(expanded()).toEqual(['false', 'true']);
    expect(grow()).toEqual([0, 1]);
  });

  it('左側全体を隠して終えると、次の起動でも隠れている（段の開閉は覚えたまま）', async () => {
    await startWithFolder();
    clickOutline();
    ctrlB();
    h.restoreFolder = () => Promise.resolve(ONE);
    await restart();
    await until(() => el('folder-header').textContent === ONE.name, '前のフォルダが出る');
    await settle();
    expect(isShown(el('side'))).toBe(false);
    expect(isShown(el('sidebar-resizer'))).toBe(false);
    expect(expanded()).toEqual(['true', 'true']);
  });
});

describe('Cmd+B（Ctrl+B）で左側全体が、Cmd+Shift+O（Ctrl+Shift+O）で目次が出し入れできる（§5.6、§6 T08 うまくいく場合）', () => {
  it('Ctrl+B で左側全体（#side と境目）が隠れ、もう一度で出る。段の開閉は変わらない。キーの既定の動きは止める', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(ctrlB().defaultPrevented).toBe(true);
    expect([isShown(el('side')), isShown(el('sidebar-resizer'))]).toEqual([false, false]);
    expect(saved('sidebar')).toEqual({ visible: false, width: 240 });
    ctrlB();
    expect([isShown(el('side')), isShown(el('sidebar-resizer'))]).toEqual([true, true]);
    expect(shown()).toEqual(['side', 'sidebar', 'side-divider', 'outline']);
    expect(expanded()).toEqual(['true', 'true']);
    expect(saved('sidebar')).toEqual({ visible: true, width: 240 });
  });

  it('目次が見えているとき: Ctrl+Shift+O で目次の段が畳まれる（左側は出たまま）。もう一度で開く', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(outlineKey().defaultPrevented).toBe(true);
    expect(shown()).toEqual(['side', 'sidebar']);
    expect(expanded()).toEqual(['true', 'false']);
    expect(saved('outline')).toEqual({ visible: false });
    outlineKey();
    expect(shown()).toEqual(['side', 'sidebar', 'side-divider', 'outline']);
    expect(saved('outline')).toEqual({ visible: true });
  });

  it('左側を隠していて目次の段が開いているとき: Ctrl+Shift+O で左側が出て、目次が見える', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":false,"width":240}');
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(isShown(el('side'))).toBe(false);
    outlineKey();
    expect(shown()).toEqual(['side', 'sidebar', 'side-divider', 'outline']);
    expect(rows()).toEqual(['あ', 'い']);
    expect(saved('sidebar')).toEqual({ visible: true, width: 240 });
    expect(saved('outline')).toEqual({ visible: true });
  });

  it('左側を隠していて目次の段も畳んでいるとき: メニューの toggle-outline で左側が出て、目次の段が開く', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":false,"width":240}');
    await start();
    expect(isShown(el('side'))).toBe(false);
    menu('toggle-outline');
    expect(shown()).toEqual(['side', 'folder-empty', 'side-divider', 'outline']);
    expect(expanded()).toEqual(['true', 'true']);
    expect(rows()).toEqual(['あ', 'い']);
    expect(saved('sidebar')).toEqual({ visible: true, width: 240 });
    expect(saved('outline')).toEqual({ visible: true });
  });

  it('1 回のキー操作で 1 回だけ: Ctrl+Shift+O の直後に同じメニューが届いても、目次は開いたまま（300 ms 後のメニューは動く）', async () => {
    freezeClock();
    localStorage.setItem('markmaid.sidebar', '{"visible":false,"width":240}');
    await start();
    advance(1000);
    outlineKey();
    menu('toggle-outline');
    expect(shown()).toEqual(['side', 'folder-empty', 'side-divider', 'outline']);
    advance(300);
    menu('toggle-outline');
    expect(shown()).toEqual(['side', 'folder-empty']);
    expect(isShown(el('side'))).toBe(true);
  });
});

// ================================================================ うまくいかない場合
describe('フォルダを開いていなくても、左側と目次が使え、「フォルダを開く」から開ける（§5.6、§6 T08 うまくいかない場合）', () => {
  it('フォルダの段の見出しは「フォルダが開かれていません」（title も同じ）。中身は #folder-empty で、一覧は隠れている', async () => {
    await start();
    expect(shown()).toEqual(['side', 'folder-empty']);
    expect(expanded()).toEqual(['true', 'false']);
    expect(el('folder-header').textContent).toBe('フォルダが開かれていません');
    expect(el('folder-header').title).toBe('フォルダが開かれていません');
    expect(isShown(el('sidebar-resizer'))).toBe(true);
  });

  it('フォルダの段を畳むと #folder-empty も隠れる。目次の段は開ける', async () => {
    await start();
    clickFolder();
    expect(shown()).toEqual(['side']);
    expect(expanded()).toEqual(['false', 'false']);
    clickOutline();
    expect(shown()).toEqual(['side', 'outline']);
    expect(expanded()).toEqual(['false', 'true']);
    expect(rows()).toEqual(['あ', 'い']);
    clickFolder();
    expect(shown()).toEqual(['side', 'folder-empty', 'side-divider', 'outline']);
    expect(expanded()).toEqual(['true', 'true']);
  });

  it('左側の「フォルダを開く」（#open-folder-side）で選ぶと、一覧が出て、見出しにフォルダの名前が出る', async () => {
    await start();
    h.chooseAnswers = [TWO];
    el('open-folder-side').click();
    await until(() => el('folder-header').textContent === TWO.name && document.querySelector('#sidebar button') !== null, '一覧が出る');
    expect(h.chooseCalls).toBe(1);
    expect(shown()).toEqual(['side', 'sidebar']);
    expect(el('folder-header').title).toBe(TWO.name);
    expect(document.querySelector('#sidebar .folder-name')).toBeNull();
  });

  it('左側の「フォルダを開く」で選ぶのを取り消すと、何も変わらない', async () => {
    await start();
    h.chooseAnswers = [null];
    el('open-folder-side').click();
    await until(() => h.chooseCalls === 1, 'ダイアログが出る');
    await settle();
    expect(shown()).toEqual(['side', 'folder-empty']);
    expect(expanded()).toEqual(['true', 'false']);
    expect(el('folder-header').textContent).toBe('フォルダが開かれていません');
  });
});

describe('フォルダを開けたら、左側を出してフォルダの段を開く。起動のときの復元では変えない（§5.6）', () => {
  const hiddenAndFolded = (): void => {
    localStorage.setItem('markmaid.sidebar', '{"visible":false,"width":240}');
    localStorage.setItem('markmaid.side', '{"folderOpen":false,"split":0.5}');
  };

  it.each([
    ['ツールバーの「フォルダを開く」', (): void => el('open-folder').click()],
    ['メニューの open-folder', (): void => menu('open-folder')],
  ])('左側を隠しフォルダの段を畳んでいても、%s で開けたら、左側が出てフォルダの段が開き、覚える', async (_name, open) => {
    hiddenAndFolded();
    await start();
    expect(isShown(el('side'))).toBe(false);
    h.chooseAnswers = [TWO];
    open();
    await until(() => isShown(el('side')) && isShown(el('sidebar')) && el('folder-header').textContent === TWO.name, '一覧が出る');
    expect(expanded()[0]).toBe('true');
    expect(saved('sidebar')?.['visible']).toBe(true);
    expect(saved('side')?.['folderOpen']).toBe(true);
  });

  it.each([
    ['ツールバーの「フォルダを開く」', (): void => el('open-folder').click()],
    ['メニューの open-folder', (): void => menu('open-folder')],
  ])('左側を隠しフォルダの段を畳んでいるとき、%s で選ぶのを取り消すと、左側もフォルダの段も覚えた値も変わらない', async (_name, open) => {
    hiddenAndFolded();
    await start();
    expect(isShown(el('side'))).toBe(false);
    const before = { side: localStorage.getItem('markmaid.side'), sidebar: localStorage.getItem('markmaid.sidebar') };
    h.chooseAnswers = [null];
    open();
    await until(() => h.chooseCalls === 1, 'ダイアログが出る');
    await settle();
    expect(isShown(el('side'))).toBe(false);
    expect(isShown(el('sidebar-resizer'))).toBe(false);
    expect(expanded()[0]).toBe('false');
    expect(isShown(el('folder-empty'))).toBe(false);
    expect(el('folder-header').textContent).toBe('フォルダが開かれていません');
    expect(localStorage.getItem('markmaid.side')).toBe(before.side);
    expect(localStorage.getItem('markmaid.sidebar')).toBe(before.sidebar);
  });

  it('最近使ったフォルダで開けたときも、左側が出てフォルダの段が開く', async () => {
    hiddenAndFolded();
    await start();
    h.take = async () => TWO;
    h.onFolder!();
    await until(() => isShown(el('side')) && isShown(el('sidebar')) && el('folder-header').textContent === TWO.name, '一覧が出る');
    expect(saved('side')?.['folderOpen']).toBe(true);
  });

  it('最近使ったフォルダを受け取れなかったら（null）、左側もフォルダの段も変わらない', async () => {
    hiddenAndFolded();
    await start();
    h.take = async () => null;
    h.onFolder!();
    await settle();
    expect(isShown(el('side'))).toBe(false);
    expect(expanded()[0]).toBe('false');
  });

  it('起動のときに前のフォルダが戻っても、隠した左側と畳んだ段はそのまま', async () => {
    hiddenAndFolded();
    await startWithFolder();
    expect(isShown(el('side'))).toBe(false);
    expect(expanded()[0]).toBe('false');
    expect(isShown(el('sidebar'))).toBe(false);
    expect(saved('side')).toEqual({ folderOpen: false, split: 0.5 });
    expect(saved('sidebar')).toEqual({ visible: false, width: 240 });
  });
});

describe('両方畳むと、見出しの 2 行だけが残る（§5.6、§6 T08 うまくいかない場合）', () => {
  it.each([
    ['フォルダ → 目次', ['folder', 'outline']],
    ['目次 → フォルダ', ['outline', 'folder']],
  ] as const)('%s の順に畳むと、左側は出たまま、中身と境目は隠れ、どちらの段も伸びない', async (_name, order) => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    for (const which of order) (which === 'folder' ? clickFolder : clickOutline)();
    expect(shown()).toEqual(['side']);
    expect(isShown(el('sidebar-resizer'))).toBe(true);
    expect(isShown(el('folder-header')) && isShown(el('outline-header'))).toBe(true);
    expect(expanded()).toEqual(['false', 'false']);
    expect(grow()).toEqual([0, 0]);
    // 開き直すと、開いた段が縦いっぱい
    clickOutline();
    expect(grow()).toEqual([0, 1]);
  });
});

describe('境目を上や下の端まで引いても、どちらの段も消えない（§5.6「clampSplit に通す」、§6 T08 うまくいかない場合）', () => {
  it('上の端より上（clientY 0）まで引くと 80 / 1000 = 0.08、下の端より下（5000）まで引くと 0.92。どちらの段も出たまま', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    placeSide();
    down(600);
    move(0);
    expect(split()).toBeCloseTo(0.08, 5);
    move(-500);
    expect(split()).toBeCloseTo(0.08, 5);
    move(5000);
    expect(split()).toBeCloseTo(0.92, 5);
    up(5000);
    expect(saved('side')?.['split']).toBeCloseTo(0.92, 5);
    expect(shown()).toEqual(['side', 'sidebar', 'side-divider', 'outline']);
    expect(grow().every((g) => g > 0)).toBe(true);
  });

  it('左側の高さが最小の 2 倍（160）以下なら、どこへ引いても半分ずつ', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    placeSide(150);
    down(175);
    move(110);
    expect(split()).toBeCloseTo(0.5, 5);
    move(240);
    up(240);
    expect(split()).toBeCloseTo(0.5, 5);
  });
});

describe('markmaid.side が壊れていても始まる（§5.6「parseSidePrefs」、§6 T08 うまくいかない場合）', () => {
  it.each([['{'], ['null'], ['[1]'], ['"x"']])('%s なら、既定（フォルダの段は開く・半分ずつ）で始まる', async (raw) => {
    localStorage.setItem('markmaid.side', raw);
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(shown()).toEqual(['side', 'sidebar', 'side-divider', 'outline']);
    expect(grow()).toEqual([0.5, 0.5]);
    expect(problems).toEqual([]);
  });

  it('項目ごとに読む: {"folderOpen":false,"split":9} なら、畳んだまま始まり、開くと半分ずつ', async () => {
    localStorage.setItem('markmaid.side', '{"folderOpen":false,"split":9}');
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(expanded()).toEqual(['false', 'true']);
    clickFolder();
    expect(grow()).toEqual([0.5, 0.5]);
  });

  it('覚えた割合（0.3）で始まる', async () => {
    localStorage.setItem('markmaid.side', '{"folderOpen":true,"split":0.3}');
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await startWithFolder();
    expect(split()).toBeCloseTo(0.3, 5);
  });

  it('localStorage を読めなくても書けなくても、既定で始まり、見出しの開け閉めと境目は使える', async () => {
    const deny = (): never => {
      throw new DOMException('使えません', 'SecurityError');
    };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(deny);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(deny);
    await startWithFolder();
    expect(shown()).toEqual(['side', 'sidebar']);
    clickOutline();
    expect(shown()).toEqual(['side', 'sidebar', 'side-divider', 'outline']);
    placeSide();
    down(600);
    move(400);
    up(400);
    expect(split()).toBeCloseTo(0.3, 5);
    clickFolder();
    expect(shown()).toEqual(['side', 'outline']);
    ctrlB();
    expect(isShown(el('side'))).toBe(false);
    expect(problems).toEqual([]);
  });
});

describe('畳んだ目次や隠した左側で、見出しを調べない（§5.6、§5.2、§6 T08 うまくいかない場合）', () => {
  /** 表示画面の見出しの大きさを測った回数 */
  let measured = 0;
  beforeEach(() => {
    measured = 0;
    const original = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element): DOMRect {
      if (/^H[1-6]$/.test(this.tagName) && this.closest('#preview') !== null) measured += 1;
      return original.call(this);
    });
  });

  const tab = (name: string): HTMLElement => labels().find((l) => (l.textContent ?? '').includes(name))!;

  it.each([
    ['目次の段を畳んでいる', (): void => clickOutline()],
    ['左側全体を隠している', (): void => void ctrlB()],
  ])('%s間は、タブを移っても目次を作り直さず、スクロールでも見出しを測らない。開く・出すと、今のタブの見出しになる', async (_name, close) => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await start([A, B]);
    expect(rows()).toEqual(['か', 'き']);
    close();
    tab('a.md').click();
    await until(() => document.querySelector('#preview h1')?.textContent === 'あ', 'a.md を出す');
    await settle();
    expect(rows()).not.toContain('あ');
    measured = 0;
    $('.preview-pane').dispatchEvent(new Event('scroll'));
    await frame();
    expect(measured).toBe(0);
    // 開く・出す
    if (isShown(el('side'))) clickOutline();
    else ctrlB();
    expect(isShown(el('outline'))).toBe(true);
    expect(rows()).toEqual(['あ', 'い']);
    // 出ていれば測る（数え方そのものの確かめ）
    measured = 0;
    $('.preview-pane').dispatchEvent(new Event('scroll'));
    await frame();
    expect(measured).toBeGreaterThan(0);
  });
});
