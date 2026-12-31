import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// 指示書 §5.2 の main.ts のつなぎと、§6 T04 の受け入れ条件のうち画面全体で確かめられるものを、
// index.html と main.ts を本物のまま動かして確かめる。
// - 「目次」のボタンで出し入れし、aria-pressed を合わせ、localStorage の markmaid.outline に覚える。次の起動でも同じ
// - localStorage が使えなくても、出し入れはできる
// - タブを移ると、そのタブの目次に替わる。見出しが無ければ「見出しがありません」
// - 見出しを押すと、その見出しが表示画面（.preview-pane）の上端に来る。末尾に近い見出しは、動ける所まで
// - 重ねるかどうか（data-overlay）を、ウィンドウの幅・一覧の出し入れ・モードが変わるたびに決め直す
// Tauri に頼る src/platform/ の部品は、src/ports/ と同じ形の偽物に差し替える（tests/recent-wiring.test.ts と同じやり方）。
// エディタ（CodeMirror）は、モードの切り替えだけを確かめるための小さな偽物に差し替える。
// jsdom には大きさが無いので、.preview-pane の scrollTop と、見出しの getBoundingClientRect を偽物にする。
// 見出しの文字の「位置 N」の N を、スクロールする中身の上端からの px とみなす。

const h = vi.hoisted(() => ({
  files: new Map<string, string>(),
  canClose: null as null | (() => Promise<boolean>),
  launched: [] as string[],
  restoreFolder: (() => Promise.resolve(null)) as () => Promise<{ id: number; name: string } | null>,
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
  onMenuCommand: async () => {},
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

// jsdom の Range には getClientRects・getBoundingClientRect が無い（tests/tabs-wiring.test.ts と同じ補い）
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

/** 表示画面の上端（ウィンドウの上から） */
const PANE_TOP = 40;
/** 表示画面の中身の高さと見える高さ。scrollTop は 0〜1500 */
const CONTENT_HEIGHT = 2000;
const VIEW_HEIGHT = 500;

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
  // 表示画面の大きさとスクロール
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
  window.addEventListener('error', onError);
};

const teardownApp = (): void => {
  for (const s of spies) s.mockRestore();
  spies = [];
  for (const [target, type, listener, options] of listened.splice(0)) target.removeEventListener(type, listener, options);
  window.removeEventListener('error', onError);
  document.body.replaceChildren();
  h.canClose = null;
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
const nav = (): HTMLElement => $('#outline');
const button = (): HTMLButtonElement => $<HTMLButtonElement>('#toggle-outline');
const rows = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('#outline button.outline-row')];
const rowTexts = (): string[] => rows().map((r) => r.textContent ?? '');
const pane = (): HTMLElement => $('.preview-pane');
const labels = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#tab-bar .tab-label')];
const names = (): string[] => labels().map((l) => (l.textContent ?? '').replace('●', '').trim());
const tab = (name: string): HTMLElement => labels().find((l) => (l.textContent ?? '').includes(name))!;
const stored = (): unknown => {
  const raw = localStorage.getItem('markmaid.outline');
  return raw === null ? null : (JSON.parse(raw) as unknown);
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

const A = '/docs/a.md';
const B = '/docs/b.md';
const C = '/docs/c.md';
const FILES: Record<string, string> = {
  [A]: '# 位置 0 あ\n\n本文\n\n## 位置 800 い\n\n本文\n\n### 位置 1900 う\n',
  [B]: '# 位置 0 か\n\n## 位置 300 き\n',
  [C]: '本文だけで、見出しはありません。\n',
};

const start = async (launched: string[] = [], files: Record<string, string> = FILES): Promise<void> => {
  for (const [p, text] of Object.entries(files)) h.files.set(p, text);
  h.launched = [...launched];
  await import('../src/main');
  await until(() => h.canClose !== null, 'guardClose を登録する');
  if (launched.length > 0) {
    const last = launched[launched.length - 1]!.split('/').pop()!;
    await until(() => names().includes(last), `${last} を開く`);
  }
  await settle();
};

const restart = async (launched: string[] = []): Promise<void> => {
  teardownApp();
  vi.resetModules();
  prepareDom();
  await start(launched);
};

// ================================================================ 出し入れと覚えること
describe('「目次」のボタンで出し入れし、覚える（§5.2、H13、§6 T04 うまくいく場合）', () => {
  it('初めは隠れていて、ボタンは押されていない（覚えた値が無いとき）', async () => {
    await start([A]);
    expect(nav().hidden).toBe(true);
    expect(button().getAttribute('aria-pressed')).toBe('false');
    expect(problems).toEqual([]);
  });

  it('押すと出て、今のタブの見出しが並び、aria-pressed が true、{"visible":true} を覚える。もう一度押すと隠れ、false を覚える', async () => {
    await start([A]);
    button().click();
    await settle();
    expect(nav().hidden).toBe(false);
    expect(button().getAttribute('aria-pressed')).toBe('true');
    expect(rowTexts()).toEqual(['位置 0 あ', '位置 800 い', '位置 1900 う']);
    expect(rows().map((r) => r.dataset['level'])).toEqual(['1', '2', '3']);
    expect(stored()).toEqual({ visible: true });

    button().click();
    await settle();
    expect(nav().hidden).toBe(true);
    expect(button().getAttribute('aria-pressed')).toBe('false');
    expect(stored()).toEqual({ visible: false });
    expect(problems).toEqual([]);
  });

  it('出したまま終えると、次の起動では初めから出ている。隠して終えると、次は隠れている', async () => {
    await start([A]);
    button().click();
    await settle();
    await restart([B]);
    expect(nav().hidden).toBe(false);
    expect(button().getAttribute('aria-pressed')).toBe('true');
    expect(rowTexts()).toEqual(['位置 0 か', '位置 300 き']);

    button().click();
    await settle();
    await restart([B]);
    expect(nav().hidden).toBe(true);
    expect(button().getAttribute('aria-pressed')).toBe('false');
    expect(problems).toEqual([]);
  });

  it('覚えた値が {"visible":true} なら、ファイルを開いていない起動（空の「無題」）でも出ていて「見出しがありません」', async () => {
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await start();
    expect(nav().hidden).toBe(false);
    expect(button().getAttribute('aria-pressed')).toBe('true');
    expect(rows()).toEqual([]);
    expect(nav().textContent).toBe('見出しがありません');
  });

  it.each([['{'], ['{"visible":"true"}'], ['[true]'], ['null']])('覚えた値が壊れている（%s）なら、隠れて始まり、押せば出る', async (raw) => {
    localStorage.setItem('markmaid.outline', raw);
    await start([A]);
    expect(nav().hidden).toBe(true);
    expect(button().getAttribute('aria-pressed')).toBe('false');
    button().click();
    await settle();
    expect(nav().hidden).toBe(false);
    expect(stored()).toEqual({ visible: true });
    expect(problems).toEqual([]);
  });

  it('localStorage が使えなくても（読み書きで例外）、隠れて始まり、ボタンで出し入れでき、aria-pressed も合う', async () => {
    const deny = (): never => {
      throw new DOMException('使えません', 'SecurityError');
    };
    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(deny);
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(deny);
    try {
      await start([A]);
      expect(nav().hidden).toBe(true);
      button().click();
      await settle();
      expect(nav().hidden).toBe(false);
      expect(button().getAttribute('aria-pressed')).toBe('true');
      expect(rowTexts()).toEqual(['位置 0 あ', '位置 800 い', '位置 1900 う']);
      button().click();
      await settle();
      expect(nav().hidden).toBe(true);
      expect(button().getAttribute('aria-pressed')).toBe('false');
      expect(problems).toEqual([]);
    } finally {
      getSpy.mockRestore();
      setSpy.mockRestore();
    }
  });

  it('一度も出していないときは、見出しのある文書を開いても目次の行を作らない（§5.2「出すときに作る」）', async () => {
    await start([A, B]);
    tab('a.md').click();
    await settle();
    expect(nav().hidden).toBe(true);
    expect(rows()).toEqual([]);
  });

  it('フォルダの一覧と目次を、両方出せる', async () => {
    h.restoreFolder = () => Promise.resolve({ id: 1, name: 'フォルダ' });
    await start([A]);
    await until(() => !$('#sidebar').hidden, '一覧が出る');
    button().click();
    await settle();
    expect($('#sidebar').hidden).toBe(false);
    expect(nav().hidden).toBe(false);
    expect(rowTexts()).toEqual(['位置 0 あ', '位置 800 い', '位置 1900 う']);
  });
});

// ================================================================ タブの切り替え
describe('タブを移ると、そのタブの目次に替わる（§5.2「refresh は…onRender」、§6 T04 うまくいく場合）', () => {
  it('a → b → c → a の順に移ると、そのたびにそのタブの見出しになり、見出しが無い c では「見出しがありません」', async () => {
    await start([A, B, C]);
    button().click();
    await settle();
    // 最後に開いた c を見ている
    expect(nav().textContent).toBe('見出しがありません');
    expect(rows()).toEqual([]);

    tab('a.md').click();
    await until(() => rowTexts().join('|') === '位置 0 あ|位置 800 い|位置 1900 う', 'a の目次');
    tab('b.md').click();
    await until(() => rowTexts().join('|') === '位置 0 か|位置 300 き', 'b の目次');
    tab('c.md').click();
    await until(() => rows().length === 0, 'c の目次');
    expect(nav().textContent).toBe('見出しがありません');
    tab('a.md').click();
    await until(() => rowTexts().join('|') === '位置 0 あ|位置 800 い|位置 1900 う', 'もう一度 a の目次');
    expect(nav().querySelector('.outline-note')).toBeNull();
    expect(problems).toEqual([]);
  });

  it('隠している間にタブを移っても、出したときに今のタブの見出しが並ぶ', async () => {
    await start([A, B]);
    button().click();
    await settle();
    expect(rowTexts()).toEqual(['位置 0 か', '位置 300 き']);
    button().click();
    await settle();
    tab('a.md').click();
    await settle();
    button().click();
    await settle();
    expect(rowTexts()).toEqual(['位置 0 あ', '位置 800 い', '位置 1900 う']);
  });

  it('見出しの中の強調やコードは、目次では文字だけになる', async () => {
    await start(['/docs/d.md'], { '/docs/d.md': '## 位置 0 *強調* と `code` と [リンク](https://example.com/)\n' });
    button().click();
    await settle();
    expect(rowTexts()).toEqual(['位置 0 強調 と code と リンク']);
    expect(nav().querySelector('em, code, a, img')).toBeNull();
  });
});

// ================================================================ 押したとき
describe('見出しを押すと、その見出しが表示画面の上端に来る（§5.2「押したとき」、§6 T04 うまくいく場合）', () => {
  it('押した見出しの位置へ、表示画面（.preview-pane）の scrollTop が動く。前へも後ろへも', async () => {
    await start([A]);
    button().click();
    await settle();
    rows()[1]!.click();
    await settle();
    expect(pane().scrollTop).toBe(800);
    rows()[0]!.click();
    await settle();
    expect(pane().scrollTop).toBe(0);
    rows()[1]!.click();
    await settle();
    expect(pane().scrollTop).toBe(800);
    expect(problems).toEqual([]);
  });

  it('末尾に近い見出しは、動ける所まで（scrollTop の最大 1500）', async () => {
    await start([A]);
    button().click();
    await settle();
    rows()[2]!.click();
    await settle();
    expect(pane().scrollTop).toBe(CONTENT_HEIGHT - VIEW_HEIGHT);
  });

  it('タブを移った後に押すと、そのタブの見出しの位置へ動く', async () => {
    await start([A, B]);
    button().click();
    await settle();
    rows()[1]!.click();
    await settle();
    expect(pane().scrollTop).toBe(300);
    tab('a.md').click();
    await until(() => rows().length === 3, 'a の目次');
    rows()[1]!.click();
    await settle();
    expect(pane().scrollTop).toBe(800);
  });
});

// ================================================================ 重ねる
describe('狭いウィンドウでは、本文の上に重ねる（§5.2 data-overlay、§5.1 outlineOverlays、§6 T04 うまくいかない場合）', () => {
  it('広いと data-overlay="false"、狭くすると "true"、広げると "false" に戻る（resize のたびに決め直す）', async () => {
    setWidth(1200);
    await start([A]);
    button().click();
    await settle();
    expect(nav().dataset['overlay']).toBe('false');
    setWidth(500);
    window.dispatchEvent(new Event('resize'));
    await until(() => nav().dataset['overlay'] === 'true', '狭くすると重ねる');
    setWidth(1200);
    window.dispatchEvent(new Event('resize'));
    await until(() => nav().dataset['overlay'] === 'false', '広げると重ねない');
  });

  it('隠している間にウィンドウを狭くしてから出しても、出したときに "true"', async () => {
    await start([A]);
    setWidth(500);
    window.dispatchEvent(new Event('resize'));
    await settle();
    button().click();
    await settle();
    expect(nav().dataset['overlay']).toBe('true');
  });

  it('狭いウィンドウ（500）で、出した状態で起動すると、初めから "true"', async () => {
    setWidth(500);
    localStorage.setItem('markmaid.outline', '{"visible":true}');
    await start([A]);
    expect(nav().hidden).toBe(false);
    expect(nav().dataset['overlay']).toBe('true');
  });

  it('幅 700 で一覧（240）を出していると重ね（700 − 240 − 220 = 240）、一覧を隠すと重ねない（700 − 0 − 220 = 480）', async () => {
    setWidth(700);
    h.restoreFolder = () => Promise.resolve({ id: 1, name: 'フォルダ' });
    await start([A]);
    await until(() => !$('#sidebar').hidden, '一覧が出る');
    button().click();
    await settle();
    expect(nav().dataset['overlay']).toBe('true');
    $('#toggle-sidebar').click();
    await until(() => $('#sidebar').hidden === true, '一覧が隠れる');
    await until(() => nav().dataset['overlay'] === 'false', '一覧を隠すと重ねない');
    $('#toggle-sidebar').click();
    await until(() => nav().dataset['overlay'] === 'true', '一覧を出すと重ねる');
  });

  it('一覧の幅を引いて変えると決め直す。幅 800: 240 なら重ねず（800 − 240 − 220 = 340）、300 で重ね（280）、250 で重ねない（330）', async () => {
    setWidth(800);
    h.restoreFolder = () => Promise.resolve({ id: 1, name: 'フォルダ' });
    await start([A]);
    await until(() => !$('#sidebar').hidden, '一覧が出る');
    button().click();
    await settle();
    expect($('#sidebar').style.width).toBe('240px');
    expect(nav().dataset['overlay']).toBe('false');

    const resizer = $('#sidebar-resizer');
    const pointer = (type: 'pointerdown' | 'pointermove' | 'pointerup', clientX: number): void => {
      resizer.dispatchEvent(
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
    // 引いている途中（pointermove）で決め直す。離すのを待たない
    pointer('pointerdown', 240);
    pointer('pointermove', 300);
    expect($('#sidebar').style.width).toBe('300px');
    await until(() => nav().dataset['overlay'] === 'true', '一覧を広げると重ねる');
    pointer('pointermove', 250);
    expect($('#sidebar').style.width).toBe('250px');
    await until(() => nav().dataset['overlay'] === 'false', '一覧を狭めると重ねない');
    pointer('pointerup', 250);
    await settle();
    expect(nav().dataset['overlay']).toBe('false');
    expect(problems).toEqual([]);
  });

  it('タブを移ると決め直す。幅 600 で、編集モードのタブ b では重ね、閲覧モードのタブ a では重ねない', async () => {
    setWidth(600);
    await start([A, B]);
    button().click();
    await settle();
    // b（閲覧）を見ている
    expect(nav().dataset['overlay']).toBe('false');
    $('#toggle-mode').click();
    await until(() => $('#toggle-mode').getAttribute('aria-pressed') === 'true', 'b が編集モードになる');
    await until(() => nav().dataset['overlay'] === 'true', 'b の編集モードで重ねる');

    // モードのボタンを押さずに、タブを移るだけで決め直す
    tab('a.md').click();
    await until(() => $('#toggle-mode').getAttribute('aria-pressed') === 'false', 'a は閲覧モード');
    await until(() => nav().dataset['overlay'] === 'false', '閲覧モードの a では重ねない');
    tab('b.md').click();
    await until(() => $('#toggle-mode').getAttribute('aria-pressed') === 'true', 'b は編集モードのまま');
    await until(() => nav().dataset['overlay'] === 'true', '編集モードの b では重ねる');
    expect(problems).toEqual([]);
  });

  it('幅 600 では、閲覧モードで重ねず（380 ≥ 320）、編集モードで重ねる（380 < 480）。閲覧へ戻すと重ねない', async () => {
    setWidth(600);
    await start([A]);
    button().click();
    await settle();
    expect(nav().dataset['overlay']).toBe('false');
    $('#toggle-mode').click();
    await until(() => $('#toggle-mode').getAttribute('aria-pressed') === 'true', '編集モードになる');
    await until(() => nav().dataset['overlay'] === 'true', '編集モードで重ねる');
    $('#toggle-mode').click();
    await until(() => $('#toggle-mode').getAttribute('aria-pressed') === 'false', '閲覧モードに戻る');
    await until(() => nav().dataset['overlay'] === 'false', '閲覧モードで重ねない');
    expect(problems).toEqual([]);
  });
});
