import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FolderInfo, FolderListing } from '../src/ports/folders';
import type { MissingItem } from '../src/ports/recent';

// 指示書 §4.3（main.ts: onOpened で rememberFile、onFolder で openFrom、onMissing で知らせる、閉じるときに待つ）と
// §6 T03 の受け入れ条件のうち画面側を、index.html と main.ts を本物のまま動かして確かめる。
// Tauri に頼る src/platform/ の部品は、src/ports/ と同じ形の偽物に差し替える（tests/restore-wiring.test.ts と同じやり方）。
// 最近使ったもの（src/platform/tauri-recent.ts の tauriRecent）も偽物にし、答えと終わる時をテストが決める。
// 時間（閉じるときの 1 秒）にかかわるテストは、偽のタイマー（setTimeout・clearTimeout だけ）で進める。
// 偽のタイマーの間は vi.waitFor を使わない（待つたびに時間を進めてしまうため）。本当の setTimeout で少しずつ待つ。

const h = vi.hoisted(() => ({
  files: new Map<string, string>(),
  canClose: null as null | (() => Promise<boolean>),
  drop: null as null | ((paths: string[]) => void),
  launched: [] as string[],
  notified: [] as string[],
  restore: (() => Promise.resolve({ paths: [] as string[], active: null as string | null, missing: 0 })) as () => Promise<{
    paths: string[];
    active: string | null;
    missing: number;
  }>,
  pickOpen: null as string | null,
  pickSave: null as string | null,
  // フォルダ
  chooseFolder: (() => Promise.resolve(null)) as () => Promise<{ id: number; name: string } | null>,
  restoreFolder: (() => Promise.resolve(null)) as () => Promise<{ id: number; name: string } | null>,
  listed: [] as { id: number; relative: string }[],
  // 最近使ったもの
  rememberCalls: [] as string[],
  remember: (() => Promise.resolve()) as (path: string) => Promise<void>,
  takeCalls: [] as unknown[][],
  take: (() => Promise.resolve(null)) as () => Promise<{ id: number; name: string } | null>,
  onFolder: null as null | (() => void),
  onMissing: null as null | ((item: { kind: 'file' | 'folder'; name: string }) => void),
  // 前回のタブの記録（T02）
  rememberTabsCalls: 0,
  rememberTabs: (() => Promise.resolve()) as () => Promise<void>,
}));

vi.mock('../src/platform/tauri-recent', () => ({
  tauriRecent: {
    rememberFile: (p: string) => {
      h.rememberCalls.push(p);
      return h.remember(p);
    },
    takeFolder: (...args: unknown[]) => {
      h.takeCalls.push(args);
      return h.take();
    },
    onFolder: async (handler: () => void) => {
      h.onFolder = handler;
    },
    onMissing: async (handler: (item: { kind: 'file' | 'folder'; name: string }) => void) => {
      h.onMissing = handler;
    },
  },
}));
vi.mock('../src/platform/tauri-history', () => ({
  tauriHistory: {
    restoreTabs: () => h.restore(),
    rememberTabs: () => {
      h.rememberTabsCalls += 1;
      return h.rememberTabs();
    },
  },
}));
vi.mock('../src/platform/tauri-window', () => ({
  createTauriWindow: () => ({
    setTitle: async () => {},
    onDrop: async (handler: (paths: string[]) => void) => {
      h.drop = handler;
    },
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
    choose: () => h.chooseFolder(),
    restore: () => h.restoreFolder(),
    list: async (id: number, relative: string): Promise<FolderListing> => {
      h.listed.push({ id, relative });
      return {
        entries: [{ name: `f${id}.md`, relative: `f${id}.md`, path: `/f${id}/f${id}.md`, kind: 'file' }],
        truncated: false,
      };
    },
    allowFile: async (id: number, relative: string) => `/f${id}/${relative}`,
  },
}));
vi.mock('../src/platform/tauri-file-access', () => ({
  tauriFileAccess: {
    pickOpenPath: async () => h.pickOpen,
    pickSavePath: async () => h.pickSave,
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

let spies: { mockRestore(): void }[] = [];
const listened: [EventTarget, string, EventListenerOrEventListenerObject, boolean | EventListenerOptions | undefined][] = [];
const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown): void => {
  unhandled.push(reason);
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
};

const teardownApp = (): void => {
  for (const s of spies) s.mockRestore();
  spies = [];
  for (const [target, type, listener, options] of listened.splice(0)) target.removeEventListener(type, listener, options);
  document.body.replaceChildren();
  h.canClose = null;
  h.drop = null;
  h.onFolder = null;
  h.onMissing = null;
};

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('setInterval', () => 1);
  vi.stubGlobal('clearInterval', () => {});
  localStorage.clear();
  h.files.clear();
  h.launched = [];
  h.notified = [];
  h.restore = () => Promise.resolve({ paths: [], active: null, missing: 0 });
  h.pickOpen = null;
  h.pickSave = null;
  h.chooseFolder = () => Promise.resolve(null);
  h.restoreFolder = () => Promise.resolve(null);
  h.listed = [];
  h.rememberCalls = [];
  h.remember = () => Promise.resolve();
  h.takeCalls = [];
  h.take = () => Promise.resolve(null);
  h.rememberTabsCalls = 0;
  h.rememberTabs = () => Promise.resolve();
  unhandled.length = 0;
  process.on('unhandledRejection', onUnhandled);
  prepareDom();
});

afterEach(() => {
  vi.useRealTimers();
  teardownApp();
  process.off('unhandledRejection', onUnhandled);
  vi.unstubAllGlobals();
  localStorage.clear();
});

// ---------------------------------------------------------------- 操作と観察
const $ = <T extends HTMLElement>(q: string): T => document.querySelector<T>(q)!;
const labels = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#tab-bar .tab-label')];
const names = (): string[] => labels().map((l) => (l.textContent ?? '').replace('●', '').trim());
const pressedName = (): string | undefined =>
  labels()
    .find((l) => l.getAttribute('aria-pressed') === 'true')
    ?.textContent?.replace('●', '')
    .trim();
const h1 = (): string => document.querySelector('#preview h1')?.textContent ?? '';
const sidebar = (): HTMLElement => $('#sidebar');
// T08 で、フォルダの名前は一覧の中ではなく段の見出し（#folder-header）に出る。一覧は、左側全体（#side）と #sidebar の
// 両方が出ているときに見える（§5.6。設計メモ T08「期待値を変えた既存テスト」）
const sidebarText = (): string => `${$('#folder-header').textContent ?? ''}\n${sidebar().textContent ?? ''}`;
const listShown = (): boolean => $('#side').hidden !== true && sidebar().hidden !== true;
const ctrlB = (): void => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true, cancelable: true }));
};

const flush = async (): Promise<void> => {
  if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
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
const advance = async (ms: number): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
};

function deferred<T>() {
  let resolve: (v: T) => void = () => {};
  let reject: (e: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const track = <T>(p: Promise<T>): { done: () => boolean; value: () => T | undefined } => {
  let done = false;
  let value: T | undefined;
  void p.then((v) => {
    done = true;
    value = v;
  });
  return { done: () => done, value: () => value };
};

const A = '/docs/a.md';
const B = '/docs/b.md';
const C = '/docs/c.md';
const FILES = { [A]: '# あ', [B]: '# い', [C]: '# う' };
const ONE: FolderInfo = { id: 1, name: '前のフォルダ' };
const TWO: FolderInfo = { id: 2, name: '最近のフォルダ' };
const THREE: FolderInfo = { id: 3, name: '三つ目' };

const start = async (files: Record<string, string> = FILES): Promise<void> => {
  for (const [p, text] of Object.entries(files)) h.files.set(p, text);
  await import('../src/main');
  await until(() => h.canClose !== null && h.onFolder !== null && h.onMissing !== null, 'guardClose・onFolder・onMissing を登録する');
};
const missing = (item: MissingItem): void => h.onMissing!(item);

// ================================================================ 開いたファイルを覚える
describe('開いたファイルを rememberFile で覚える（§4.3、§6 T03 うまくいく場合）', () => {
  it('起動の引数で 2 つ開くと、開いた順に 1 つずつ覚える（前のが終わるまで次を呼ばない）', async () => {
    const first = deferred<void>();
    h.remember = (p) => (p === A ? first.promise : Promise.resolve());
    h.launched = [A, B];
    await start();
    await until(() => h.rememberCalls.length >= 1, 'a を覚え始める');
    await until(() => names().includes('b.md'), 'b も開く');
    await settle();
    // a の保存が終わっていないので、b はまだ呼ばない（最後に開いた b が先頭になるように）
    expect(h.rememberCalls).toEqual([A]);
    first.resolve();
    await until(() => h.rememberCalls.length === 2, 'b を覚える');
    expect(h.rememberCalls).toEqual([A, B]);
  });

  it('1 つだけ開いたときは 1 回だけ覚える', async () => {
    h.launched = [A];
    await start();
    await until(() => h1() === 'あ', 'a を見せる');
    await settle();
    expect(h.rememberCalls).toEqual([A]);
  });

  it('ダイアログで開いても、ファイルを落としても、すでに開いているファイルを開き直しても覚える', async () => {
    await start();
    h.pickOpen = B;
    $('#open').click();
    await until(() => h.rememberCalls.length === 1, 'ダイアログで開いたものを覚える');
    expect(h.rememberCalls).toEqual([B]);
    h.drop!([C]);
    await until(() => h.rememberCalls.length === 2, '落としたものを覚える');
    expect(h.rememberCalls).toEqual([B, C]);
    // 開いている b を、もう一度開く（タブへ移る。メニューの先頭に移すために覚える）
    h.drop!([B]);
    await until(() => h.rememberCalls.length === 3, '開き直したものを覚える');
    expect(h.rememberCalls).toEqual([B, C, B]);
    expect(names()).toEqual(['b.md', 'c.md']);
    expect(pressedName()).toBe('b.md');
  });

  it('名前を付けて保存で新しい場所に保存すると、その場所を覚える', async () => {
    h.launched = [A];
    await start();
    await until(() => h.rememberCalls.length === 1, 'a を覚える');
    h.pickSave = '/docs/copy.md';
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'S', ctrlKey: true, metaKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    // isMac の判定によらず届くよう、Ctrl と Cmd の片方ずつでも送る
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'S', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'S', metaKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    await until(() => h.rememberCalls.includes('/docs/copy.md'), '新しい場所を覚える');
    await settle();
    expect(h.rememberCalls).toEqual([A, '/docs/copy.md']);
  });

  it('前回のタブを戻しただけでは覚えない。その後に開いたものだけを覚える', async () => {
    h.restore = async () => ({ paths: [A, B], active: B, missing: 0 });
    h.launched = [C];
    await start();
    await until(() => names().length === 3 && h1() === 'う', '戻して c を開く');
    await settle();
    expect(h.rememberCalls).toEqual([C]);
  });

  it('開けなかったファイルは覚えない', async () => {
    h.launched = ['/docs/gone.md'];
    await start();
    await until(() => h.notified.length === 1, '開けないと知らせる');
    await settle();
    expect(h.rememberCalls).toEqual([]);
  });
});

describe('覚えるのに失敗しても続ける（§4.3「失敗しても続ける」、§2）', () => {
  it('rememberFile が失敗（Promise の失敗）しても、次に開いたものを覚える。知らせず、処理されない失敗を残さない', async () => {
    h.remember = (p) => (p === A ? Promise.reject(new Error('書けない')) : Promise.resolve());
    h.launched = [A, B];
    await start();
    await until(() => h.rememberCalls.length === 2, '失敗の後も b を覚える');
    await settle();
    expect(h.rememberCalls).toEqual([A, B]);
    expect(h.notified).toEqual([]);
    expect(unhandled).toEqual([]);
    expect(names()).toEqual(['a.md', 'b.md']);
  });

  it('rememberFile が同期の例外を投げても、次に開いたものを覚え、タブは開く', async () => {
    h.remember = (p) => {
      if (p === A) throw new Error('同期の例外');
      return Promise.resolve();
    };
    h.launched = [A, B];
    await start();
    await until(() => h.rememberCalls.length === 2, '例外の後も b を覚える');
    await settle();
    expect(names()).toEqual(['a.md', 'b.md']);
    expect(pressedName()).toBe('b.md');
    expect(unhandled).toEqual([]);
  });
});

// ================================================================ 最近使ったフォルダ
describe('最近使ったフォルダ: onFolder で一覧が替わり、タブは残る（§4.3、§6 T03 うまくいく場合）', () => {
  it('前のフォルダを開いていて一覧を隠していても、選んだフォルダに替わり一覧が出る。タブと見ているタブは変わらない', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":false,"width":240}');
    h.restoreFolder = async () => ONE;
    h.restore = async () => ({ paths: [A, B], active: A, missing: 0 });
    await start();
    await until(() => names().length === 2 && h1() === 'あ' && h.listed.some((l) => l.id === 1), 'タブとフォルダを戻す');
    expect(listShown()).toBe(false);
    h.take = async () => TWO;
    h.onFolder!();
    await until(() => listShown() && sidebarText().includes(TWO.name), '一覧が出て、選んだフォルダに替わる');
    expect(sidebarText()).not.toContain(ONE.name);
    expect(h.listed.at(-1)).toEqual({ id: 2, relative: '' });
    // 画面からパスを渡さない（引数の無いコマンド）
    expect(h.takeCalls).toEqual([[]]);
    expect(names()).toEqual(['a.md', 'b.md']);
    expect(pressedName()).toBe('a.md');
    expect(h1()).toBe('あ');
    expect(h.rememberCalls).toEqual([]);
    expect(unhandled).toEqual([]);
  });

  it('フォルダを開いていないときでも、選んだフォルダが一覧に出る', async () => {
    await start();
    h.take = async () => TWO;
    h.onFolder!();
    await until(() => listShown() && sidebarText().includes(TWO.name), '一覧が出る');
    // T08 で「「一覧」ボタンが出る」を、#folder-empty が隠れることに替えた（ボタンが無くなった）
    expect($('#folder-empty').hidden).toBe(true);
  });

  it('続けて 2 回届き、先の答えが後に来ても、後に届いたフォルダになる', async () => {
    await start();
    const slow = deferred<FolderInfo | null>();
    const answers = [slow.promise, Promise.resolve(THREE)];
    h.take = () => answers.shift() ?? Promise.resolve(null);
    h.onFolder!();
    h.onFolder!();
    await until(() => sidebarText().includes(THREE.name), '後のフォルダが出る');
    slow.resolve(TWO);
    await settle();
    expect(sidebarText()).toContain(THREE.name);
    expect(sidebarText()).not.toContain(TWO.name);
  });
});

describe('最近使ったフォルダ: 受け取れなければ変えない（§6 T03 うまくいかない場合「左の一覧は変わらない」）', () => {
  it('takeFolder が null なら、左の一覧（前のフォルダ・隠しているか）とタブは変わらない', async () => {
    localStorage.setItem('markmaid.sidebar', '{"visible":false,"width":240}');
    h.restoreFolder = async () => ONE;
    h.launched = [A];
    await start();
    await until(() => h1() === 'あ' && h.listed.some((l) => l.id === 1), 'a とフォルダを戻す');
    const listedBefore = h.listed.length;
    h.take = async () => null;
    h.onFolder!();
    await until(() => h.takeCalls.length === 1, '受け取りに行く');
    await settle();
    expect(listShown()).toBe(false);
    expect(h.listed.length).toBe(listedBefore);
    // T08 で、「一覧」ボタンの代わりに Ctrl+B で出す
    ctrlB();
    await until(() => listShown(), '一覧を出す');
    expect(sidebarText()).toContain(ONE.name);
    expect(names()).toEqual(['a.md']);
    expect(unhandled).toEqual([]);
  });

  it('takeFolder が失敗しても（Promise の失敗 / 同期の例外）、一覧とタブは変わらず、処理されない失敗を残さない', async () => {
    h.restoreFolder = async () => ONE;
    h.launched = [A];
    await start();
    await until(() => h1() === 'あ' && sidebarText().includes(ONE.name), 'a とフォルダを戻す');
    h.take = () => Promise.reject(new Error('受け取れない'));
    h.onFolder!();
    await until(() => h.takeCalls.length === 1, '受け取りに行く');
    h.take = () => {
      throw new Error('同期の例外');
    };
    h.onFolder!();
    await until(() => h.takeCalls.length === 2, 'もう一度受け取りに行く');
    await settle();
    expect(sidebarText()).toContain(ONE.name);
    expect(names()).toEqual(['a.md']);
    expect(unhandled).toEqual([]);
  });
});

// ================================================================ 無くなったもの
describe('無くなったものを選んだとき: 知らせる（§4.3、§6 T03 うまくいかない場合）', () => {
  it('ファイルなら、名前と「見つかりません」「最近使ったファイル」を 1 回知らせる。タブと左の一覧は変わらない', async () => {
    h.restoreFolder = async () => ONE;
    h.launched = [A];
    await start();
    await until(() => h1() === 'あ' && sidebarText().includes(ONE.name), 'a とフォルダを戻す');
    missing({ kind: 'file', name: 'gone.md' });
    await until(() => h.notified.length === 1, '知らせる');
    await settle();
    expect(h.notified).toHaveLength(1);
    expect(h.notified[0]).toContain('「gone.md」');
    expect(h.notified[0]).toContain('見つかりません');
    expect(h.notified[0]).toContain('最近使ったファイル');
    expect(names()).toEqual(['a.md']);
    expect(h1()).toBe('あ');
    expect(sidebarText()).toContain(ONE.name);
    expect(h.takeCalls).toEqual([]);
  });

  it('フォルダなら、名前と「見つかりません」「最近使ったフォルダ」を知らせる。一覧は前のフォルダのまま', async () => {
    h.restoreFolder = async () => ONE;
    await start();
    await until(() => sidebarText().includes(ONE.name), 'フォルダを戻す');
    missing({ kind: 'folder', name: '消えたフォルダ' });
    await until(() => h.notified.length === 1, '知らせる');
    expect(h.notified[0]).toContain('「消えたフォルダ」');
    expect(h.notified[0]).toContain('見つかりません');
    expect(h.notified[0]).toContain('最近使ったフォルダ');
    expect(h.notified[0]).not.toContain('最近使ったファイル');
    expect(sidebarText()).toContain(ONE.name);
  });

  it('& や日本語のある名前も、そのままの文字で知らせる。2 回届けば 2 回知らせる', async () => {
    await start();
    missing({ kind: 'file', name: 'R&D メモ <b>.md' });
    missing({ kind: 'file', name: 'b && c.md' });
    await until(() => h.notified.length === 2, '2 回知らせる');
    expect(h.notified[0]).toContain('「R&D メモ <b>.md」');
    expect(h.notified[1]).toContain('「b && c.md」');
  });
});

// ================================================================ 閉じるとき
describe('ウィンドウを閉じるとき、覚えている途中のものを最長 1 秒待つ（§4.3「これも §3.4 の 1 秒の中で待つ」。偽のタイマー）', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  it('rememberFile が 500 ms で終われば、そこで閉じる（それまでは閉じない）', async () => {
    const saving = deferred<void>();
    h.remember = () => saving.promise;
    h.launched = [A];
    await start();
    await until(() => h.rememberCalls.length === 1, '覚え始める');
    const closing = track(h.canClose!());
    // 500 ms < 1000 ms（上限）なので、終わるまで閉じない
    await advance(500);
    expect(closing.done()).toBe(false);
    saving.resolve();
    await until(() => closing.done(), '終わったら閉じる');
    expect(closing.value()).toBe(true);
  });

  it('rememberFile が終わらなくても、1 秒で諦めて閉じる', async () => {
    h.remember = () => new Promise<void>(() => {});
    h.launched = [A];
    await start();
    await until(() => h.rememberCalls.length === 1, '覚え始める');
    const closing = track(h.canClose!());
    // 900 ms < 1000 ms（上限）≦ 900 + 100 ms
    await advance(900);
    expect(closing.done()).toBe(false);
    await advance(100);
    await until(() => closing.done(), '1 秒で閉じる');
    expect(closing.value()).toBe(true);
  });

  it('待っている rememberFile が 2 つ目でも（1 つ目の後に並んでいても）、終わるまで待つ', async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    h.remember = (p) => (p === A ? first.promise : second.promise);
    h.launched = [A, B];
    await start();
    await until(() => h.rememberCalls.length === 1 && names().includes('b.md'), 'a を覚え始め、b も開く');
    const closing = track(h.canClose!());
    first.resolve();
    await until(() => h.rememberCalls.length === 2, 'b を覚え始める');
    await advance(300);
    expect(closing.done()).toBe(false);
    second.resolve();
    await until(() => closing.done(), '両方終わったら閉じる');
    expect(closing.value()).toBe(true);
  });

  it('rememberFile が失敗しても閉じられる。処理されない失敗を残さない', async () => {
    const saving = deferred<void>();
    h.remember = () => saving.promise;
    h.launched = [A];
    await start();
    await until(() => h.rememberCalls.length === 1, '覚え始める');
    const closing = track(h.canClose!());
    saving.reject(new Error('書けない'));
    await advance(1000);
    await until(() => closing.done(), '閉じてよいと答える');
    expect(closing.value()).toBe(true);
    expect(unhandled).toEqual([]);
  });

  it('前回のタブの記録（rememberTabs）と rememberFile の両方が終わらなくても、合わせて 1 秒で閉じる（1 秒ずつ続けて待たない）', async () => {
    h.rememberTabs = () => new Promise<void>(() => {});
    h.remember = () => new Promise<void>(() => {});
    h.launched = [A];
    await start();
    await until(() => h.rememberCalls.length === 1 && h.rememberTabsCalls >= 1 && names().includes('a.md'), 'タブの記録と覚える処理が始まる');
    const closing = track(h.canClose!());
    // 900 ms < 1000 ms（合わせた上限）≦ 900 + 100 ms。続けて待つと 2000 ms かかる
    await advance(900);
    expect(closing.done()).toBe(false);
    await advance(100);
    await until(() => closing.done(), '合わせて 1 秒で閉じる');
    expect(closing.value()).toBe(true);
  });

  it('前回のタブの記録が 600 ms で終わり、rememberFile が終わらないとき、閉じ始めから 1 秒で閉じる（1.6 秒ではない）', async () => {
    const tabsSaving = deferred<void>();
    h.rememberTabs = () => tabsSaving.promise;
    h.remember = () => new Promise<void>(() => {});
    h.launched = [A];
    await start();
    await until(() => h.rememberCalls.length === 1 && h.rememberTabsCalls >= 1 && names().includes('a.md'), 'タブの記録と覚える処理が始まる');
    const closing = track(h.canClose!());
    await advance(600);
    expect(closing.done()).toBe(false);
    // 600 ms でタブの記録が終わる（その後の記録も、終わった同じ Promise を返す）
    tabsSaving.resolve();
    await settle();
    // 600 + 300 = 900 ms < 1000 ms。rememberFile がまだなので閉じない
    await advance(300);
    expect(closing.done()).toBe(false);
    // 1000 ms（合わせた上限）。タブの記録の後から 1 秒を数え直すと 1600 ms になる
    await advance(100);
    await until(() => closing.done(), '閉じ始めから 1 秒で閉じる');
    expect(closing.value()).toBe(true);
  });

  it('rememberFile が 500 ms で終わっても、前回のタブの記録が終わるまでは閉じない（両方を待つ。上限 1 秒）', async () => {
    const tabsSaving = deferred<void>();
    const saving = deferred<void>();
    h.rememberTabs = () => tabsSaving.promise;
    h.remember = () => saving.promise;
    h.launched = [A];
    await start();
    await until(() => h.rememberCalls.length === 1 && h.rememberTabsCalls >= 1 && names().includes('a.md'), 'タブの記録と覚える処理が始まる');
    const closing = track(h.canClose!());
    await advance(500);
    saving.resolve();
    await settle();
    // 500 + 200 = 700 ms < 1000 ms。タブの記録がまだなので閉じない
    await advance(200);
    expect(closing.done()).toBe(false);
    tabsSaving.resolve();
    await until(() => closing.done(), '両方終わったら閉じる');
    expect(closing.value()).toBe(true);
  });
});
