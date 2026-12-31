import { readFileSync } from 'node:fs';
import path from 'node:path';
import { EditorView } from 'codemirror';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RestoredTabs } from '../src/ports/history';

// 編集画面に文字を入れた後の描き直しのタイマーが、画面の環境が片付いた後に動くと「処理されない誤り」
// （document is not defined など）になることがある。ファイルの最後に、本物の時計で 400 ms 待ってから終える
// （指示書 §6 T08「一緒に直すテスト」。設計メモ T08）。期待値は変えない。
const realSetTimeoutForEnd = globalThis.setTimeout;
afterAll(async () => {
  await new Promise<void>((resolve) => realSetTimeoutForEnd(resolve, 400));
});

// 指示書 §3.4（main.ts の起動の順番・覚える・閉じるとき）と §6 T02 の受け入れ条件を、
// index.html と main.ts を本物のまま動かして確かめる。
// Tauri に頼る src/platform/ の部品は、src/ports/ と同じ形の偽物に差し替える（tests/tabs-wiring.test.ts と同じやり方）。
// 前回のタブの記録（src/platform/tauri-history.ts の tauriHistory）も偽物にし、答えと終わる時をテストが決める。
// 時間（1.5 秒・1 秒）にかかわるテストは、偽のタイマー（setTimeout・clearTimeout だけ）で進める。
// 偽のタイマーの間は vi.waitFor を使わない（待つたびに時間を進めてしまうため）。本当の setTimeout で少しずつ待つ。

type Answer = 'save' | 'discard' | 'cancel';
interface Remembered {
  paths: string[];
  active: string | null;
}

const h = vi.hoisted(() => ({
  files: new Map<string, string>(),
  titles: [] as string[],
  canClose: null as null | (() => Promise<boolean>),
  openFiles: null as null | ((paths: string[]) => void),
  /** 起動の引数（onOpenFiles を始めたときに渡す） */
  launched: [] as string[],
  answers: [] as Answer[],
  notified: [] as string[],
  mermaidRuns: 0,
  restoreCalls: 0,
  /** restoreTabs の中身。テストごとに差し替える */
  restore: (() => Promise.resolve({ paths: [], active: null, missing: 0 })) as () => Promise<{
    paths: string[];
    active: string | null;
    missing: number;
  }>,
  remembered: [] as { paths: string[]; active: string | null }[],
  /** rememberTabs の中身。テストごとに差し替える */
  remember: (() => Promise.resolve()) as (paths: string[], active: string | null) => Promise<void>,
}));

vi.mock('../src/platform/tauri-history', () => ({
  tauriHistory: {
    restoreTabs: () => {
      h.restoreCalls += 1;
      return h.restore();
    },
    rememberTabs: (paths: string[], active: string | null) => {
      h.remembered.push({ paths: [...paths], active });
      return h.remember(paths, active);
    },
  },
}));
vi.mock('../src/platform/tauri-window', () => ({
  createTauriWindow: () => ({
    setTitle: async (title: string) => {
      h.titles.push(title);
    },
    onDrop: async () => {},
    guardClose: async (canClose: () => Promise<boolean>) => {
      h.canClose = canClose;
    },
  }),
}));
vi.mock('../src/platform/tauri-launch', () => ({
  // 本物と同じく、受け手を登録した後に、それまでに届いた起動の引数を渡す
  onOpenFiles: async (handler: (paths: string[]) => void) => {
    h.openFiles = handler;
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
    restore: async () => null,
    list: async () => ({ entries: [], truncated: false }),
    allowFile: async () => {
      throw new Error('使わない');
    },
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
  tauriPrompts: {
    confirmUnsaved: async () => h.answers.shift() ?? 'cancel',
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
vi.mock('mermaid', () => ({
  default: {
    initialize: () => {},
    run: async ({ nodes }: { nodes: HTMLElement[] }) => {
      h.mermaidRuns += 1;
      for (const node of nodes) node.innerHTML = '<svg data-drawn="1"></svg>';
    },
  },
}));

// jsdom の Range には getClientRects・getBoundingClientRect が無い（tests/tabs-wiring.test.ts と同じ補い。判定には使わない）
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
/** 偽のタイマーに替える前の、本当の setTimeout */
const realSetTimeout = globalThis.setTimeout;
const realSleep = (ms: number): Promise<void> => new Promise((r) => realSetTimeout(r, ms));

// main.ts を試験ごとに読み込み直すので、window・document に付けた受け手を、試験の後に外す
let spies: { mockRestore(): void }[] = [];
const listened: [EventTarget, string, EventListenerOrEventListenerObject, boolean | EventListenerOptions | undefined][] = [];
/** 処理されなかった Promise の失敗 */
const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown): void => {
  unhandled.push(reason);
};
/** #preview に出た h1 の文字（描かれたものをすべて） */
let shownHeadings: string[] = [];
let observer: MutationObserver | null = null;

/** 画面を index.html の中身にし、受け手の記録を始める */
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
  shownHeadings = [];
  observer = new MutationObserver(() => {
    for (const el of document.querySelectorAll('#preview h1')) shownHeadings.push(el.textContent ?? '');
  });
  observer.observe(document.querySelector('#preview')!, { childList: true, subtree: true, characterData: true });
};

/** 前の main.ts の受け手を外し、画面を空にする */
const teardownApp = (): void => {
  observer?.disconnect();
  observer = null;
  for (const s of spies) s.mockRestore();
  spies = [];
  for (const [target, type, listener, options] of listened.splice(0)) target.removeEventListener(type, listener, options);
  document.body.replaceChildren();
  h.canClose = null;
  h.openFiles = null;
  h.titles = [];
};

beforeEach(() => {
  vi.resetModules();
  // 外での変更を 2 秒ごとに調べる setInterval は、時間では動かさない
  vi.stubGlobal('setInterval', () => 1);
  vi.stubGlobal('clearInterval', () => {});
  h.files.clear();
  h.launched = [];
  h.answers = [];
  h.notified = [];
  h.mermaidRuns = 0;
  h.restoreCalls = 0;
  h.restore = () => Promise.resolve({ paths: [], active: null, missing: 0 });
  h.remembered = [];
  h.remember = () => Promise.resolve();
  unhandled.length = 0;
  process.on('unhandledRejection', onUnhandled);
  prepareDom();
});

afterEach(() => {
  vi.useRealTimers();
  teardownApp();
  process.off('unhandledRejection', onUnhandled);
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------- 操作と観察
const $ = <T extends HTMLElement>(q: string): T => document.querySelector<T>(q)!;
const all = <T extends HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)];
const labels = (): HTMLElement[] => all('#tab-bar .tab-label');
const names = (): string[] => labels().map((l) => (l.textContent ?? '').replace('●', '').trim());
const pressedName = (): string | undefined =>
  labels()
    .find((l) => l.getAttribute('aria-pressed') === 'true')
    ?.textContent?.replace('●', '')
    .trim();
const labelOf = (name: string): HTMLElement => {
  const found = labels().find((l) => (l.textContent ?? '').includes(name));
  if (found === undefined) throw new Error(`${name} のタブが無い`);
  return found;
};
const h1 = (): string => document.querySelector('#preview h1')?.textContent ?? '';
const title = (): string => h.titles.at(-1) ?? '';
const status = (): string => $('.status').textContent ?? '';
const modePressed = (): string | null => $('#toggle-mode').getAttribute('aria-pressed');
const lastRemembered = (): Remembered | undefined => h.remembered.at(-1);
const same = (a: Remembered | undefined, b: Remembered): boolean => JSON.stringify(a) === JSON.stringify(b);

/** 待っている処理を少し流す（偽のタイマーの間も、時間は進めない） */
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
/** 偽のタイマーの時間を進める */
const advance = async (ms: number): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
};

/** 手で終わらせる Promise */
function deferred<T>() {
  let resolve: (v: T) => void = () => {};
  let reject: (e: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const boot = async (): Promise<void> => {
  await import('../src/main');
  await until(() => h.canClose !== null, 'guardClose を登録する');
};
const start = async (files: Record<string, string>): Promise<void> => {
  for (const [p, text] of Object.entries(files)) h.files.set(p, text);
  await boot();
};
/** Promise が終わったかを、待たずに見る */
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
const N = '/docs/new.md';
const FILES = { [A]: '# あ', [B]: '# い', [C]: '# う', [N]: '# 新' };
const restored = (paths: string[], active: string | null, missing = 0): RestoredTabs => ({ paths, active, missing });

// ---------------------------------------------------------------- うまくいく場合
describe('並びと見ていたタブが戻る（§6 T02 うまくいく場合）', () => {
  it('前回の並びのとおりにタブが戻り、見ていたタブ（真ん中）を見せる。状態の欄は空で、知らせは出ない', async () => {
    h.restore = async () => restored([A, B, C], B);
    await start(FILES);
    await until(() => labels().length === 3 && h1() === 'い', '3 つ戻って b を見せる');
    await settle();
    expect(h.restoreCalls).toBe(1);
    expect(names()).toEqual(['a.md', 'b.md', 'c.md']);
    expect(pressedName()).toBe('b.md');
    expect(title()).toContain('b.md');
    expect(modePressed()).toBe('false');
    expect(status()).toBe('');
    expect(h.notified).toEqual([]);
    expect(unhandled).toEqual([]);
  });

  it('戻し終えてから、同じ並びと見ていたタブを覚える。途中の並びや空の並びで、前回の記録を上書きしない', async () => {
    h.restore = async () => restored([A, B, C], B);
    await start(FILES);
    await until(() => same(lastRemembered(), { paths: [A, B, C], active: B }), '戻した並びを覚える');
    await settle();
    for (const r of h.remembered) expect(r.paths).toEqual([A, B, C]);
  });

  it('タブを切り替えると、見ていたタブを覚え直す。モードを変えたり文字を打ったりしても、並びが同じなら保存し直さない', async () => {
    h.restore = async () => restored([A, B, C], B);
    await start(FILES);
    await until(() => same(lastRemembered(), { paths: [A, B, C], active: B }), '戻した並びを覚える');
    labelOf('c.md').click();
    await until(() => same(lastRemembered(), { paths: [A, B, C], active: C }), 'c を見ていたことを覚える');
    await settle();
    const count = h.remembered.length;
    $('#toggle-mode').click();
    await until(() => modePressed() === 'true' && $('#editor').querySelector('.cm-editor') !== null, '編集モードにする');
    const dom = $('#editor').querySelector<HTMLElement>('.cm-editor')!;
    const view = EditorView.findFromDOM(dom)!;
    view.dispatch({ changes: { from: view.state.doc.length, insert: '!' }, userEvent: 'input.type' });
    await until(() => (labelOf('c.md').textContent ?? '').includes('●'), 'c が未保存になる');
    await settle();
    expect(h.remembered.length).toBe(count);
  });

  it('ダブルクリックでの起動: 前回のタブを戻し、その右に渡されたファイルを開いて見せる。全部を覚える', async () => {
    h.restore = async () => restored([A, B], A);
    h.launched = [N];
    await start(FILES);
    await until(() => labels().length === 3 && h1() === '新', '前回のタブの右に new.md を見せる');
    await settle();
    expect(names()).toEqual(['a.md', 'b.md', 'new.md']);
    expect(pressedName()).toBe('new.md');
    expect(status()).toBe('');
    await until(() => same(lastRemembered(), { paths: [A, B, N], active: N }), '渡されたファイルも覚える');
    for (const r of h.remembered) expect(r.paths.slice(0, 2)).toEqual([A, B]);
  });

  it('起動の引数のファイルが前回のタブにもあれば、増やさずにそのタブを見せる', async () => {
    // 渡されたファイルを前回の並びの真ん中にして、復元の後に開くこと（並びが崩れないこと）もあわせて確かめる。
    // 記録の読み取りに少し（1.5 秒よりずっと短く）かかるようにし、待たずに開くと [a, c, b] になる形にする
    h.restore = async () => {
      await realSleep(30);
      return restored([A, B, C], A);
    };
    h.launched = [B];
    await start(FILES);
    await until(() => labels().length === 3 && h1() === 'い', 'b を見せる');
    await settle();
    expect(names()).toEqual(['a.md', 'b.md', 'c.md']);
    expect(pressedName()).toBe('b.md');
    await until(() => same(lastRemembered(), { paths: [A, B, C], active: B }), '並びを変えずに b を見ていたことを覚える');
  });

  it('次に起動しても、また同じように戻る（覚えたものを、次の起動で戻す）', async () => {
    // 記録の置き場所の代わり。rememberTabs が書き、restoreTabs が読む
    let store: Remembered = { paths: [A, B, C], active: C };
    h.restore = async () => restored([...store.paths], store.active);
    h.remember = async (paths, active) => {
      store = { paths: [...paths], active };
    };
    await start(FILES);
    await until(() => labels().length === 3 && h1() === 'う', '1 回目: 3 つ戻って c を見せる');
    labelOf('a.md').click();
    await until(() => same(store, { paths: [A, B, C], active: A }), '1 回目: a を見ていたことを覚える');
    await settle();

    // 2 回目の起動
    teardownApp();
    vi.resetModules();
    prepareDom();
    await boot();
    await until(() => labels().length === 3 && h1() === 'あ', '2 回目: 同じ並びで a を見せる');
    expect(names()).toEqual(['a.md', 'b.md', 'c.md']);
    expect(pressedName()).toBe('a.md');
    expect(h.restoreCalls).toBe(2);
  });

  it('見ていないタブの図は描かない。そのタブへ移ってから描く', async () => {
    const withFigure = '# あ\n\n```mermaid\ngraph TD\n  x --> y\n```\n';
    h.restore = async () => restored([A, B], B);
    await start({ ...FILES, [A]: withFigure });
    await until(() => labels().length === 2 && h1() === 'い', '2 つ戻って b を見せる');
    await settle();
    expect(h.mermaidRuns).toBe(0);
    // 戻している間も、見ていない a を表示画面に出していない
    expect(shownHeadings).not.toContain('あ');
    labelOf('a.md').click();
    await until(() => h1() === 'あ', 'a を出す');
    await until(() => h.mermaidRuns >= 1, 'a へ移ってから図を描く');
  });
});

// ---------------------------------------------------------------- うまくいかない場合
describe('開けなかった数を 1 行で出す（§6 T02 うまくいかない場合、§3.4 の 4、H10）', () => {
  it('Rust の missing と、restore で開けなかった数の和を、渡されたファイルを開いた後の状態の欄に出す。知らせは出ない', async () => {
    h.restore = async () => restored([A, '/docs/gone.md', B], A, 1);
    h.launched = [N];
    await start(FILES);
    await until(() => labels().length === 3 && h1() === '新', '残りを戻し、new.md を見せる');
    await until(() => /2\s*件/.test(status()), '状態の欄に 2 件');
    await settle();
    // 渡されたファイルへ切り替わった後も、消えずに残る
    expect(status()).toMatch(/2\s*件/);
    expect(status()).toContain('開けません');
    expect(status()).not.toContain('\n');
    expect(names()).toEqual(['a.md', 'b.md', 'new.md']);
    expect(h.notified).toEqual([]);
    expect(unhandled).toEqual([]);
  });

  it('渡されたファイルが無くても、Rust の missing だけでも出す', async () => {
    h.restore = async () => restored([A, B], B, 1);
    await start(FILES);
    await until(() => labels().length === 2 && h1() === 'い', '2 つ戻す');
    await until(() => /1\s*件/.test(status()), '状態の欄に 1 件');
    expect(status()).toContain('開けません');
    expect(h.notified).toEqual([]);
  });

  it('全部開けなければ、空の無題のまま、数を出す', async () => {
    h.restore = async () => restored(['/docs/gone.md'], '/docs/gone.md', 2);
    await start(FILES);
    await until(() => /3\s*件/.test(status()), '状態の欄に 3 件');
    await settle();
    expect(title()).toContain('無題');
    expect(labels().length).toBeLessThanOrEqual(1);
    expect(h.notified).toEqual([]);
  });

  it.each([
    ['Promise の失敗', () => Promise.reject(new Error('記録を読めない'))],
    [
      '同期の例外',
      () => {
        throw new Error('記録を読めない');
      },
    ],
  ])('restoreTabs が失敗しても（%s）止まらず、渡されたファイルを開き、覚え始める。知らせも状態の文も出ない', async (_name, fail) => {
    h.restore = fail as () => Promise<RestoredTabs>;
    h.launched = [N];
    await start(FILES);
    await until(() => h1() === '新' && title().includes('new.md'), 'new.md を見せる');
    await until(() => same(lastRemembered(), { paths: [N], active: N }), '覚え始める');
    await settle();
    expect(status()).toBe('');
    expect(h.notified).toEqual([]);
    expect(unhandled).toEqual([]);
  });

  it('rememberTabs が失敗し続けても止まらず、処理されない失敗を残さない', async () => {
    h.restore = async () => restored([A, B], A);
    h.remember = () => Promise.reject(new Error('書けない'));
    await start(FILES);
    await until(() => h.remembered.length >= 1, '覚えようとする');
    labelOf('b.md').click();
    await until(() => h1() === 'い', 'b を出す');
    await settle();
    expect(h.notified).toEqual([]);
    expect(unhandled).toEqual([]);
  });

  it('戻している間に新規作成をしても、見ているタブ（無題）を奪わない', async () => {
    const answer = deferred<RestoredTabs>();
    h.restore = () => answer.promise;
    await start(FILES);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true, cancelable: true }));
    await until(() => modePressed() === 'true', '新規作成で編集モードになる');
    answer.resolve(restored([A, B], A));
    await until(() => labels().length === 3, '前回のタブが入る');
    await settle();
    expect(names()).toEqual(['a.md', 'b.md', '無題']);
    expect(pressedName()).toBe('無題');
    expect(modePressed()).toBe('true');
    expect(title()).toContain('無題');
  });
});

describe('時間がかかるとき（§3.4 の 3、閉じるとき。偽のタイマー）', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  it('記録の読み取りが終わらなくても、1.5 秒たてば渡されたファイルを開く。後から戻ったタブは左に入り、見ているタブは変えない', async () => {
    const answer = deferred<RestoredTabs>();
    h.restore = () => answer.promise;
    h.launched = [N];
    await start(FILES);
    await settle();
    // 1500 ms = 指示書 §3.4 の 3 の「1.5 秒」。1499 ms ではまだ開かない（復元を待っている）
    await advance(1499);
    expect(names()).not.toContain('new.md');
    expect(h1()).not.toBe('新');
    await advance(1);
    await until(() => h1() === '新' && title().includes('new.md'), '1.5 秒で new.md を見せる');
    // 戻し終えるまでは覚えない（前回の記録を消さない）
    expect(h.remembered).toEqual([]);

    answer.resolve(restored([A], A, 1));
    await until(() => labels().length === 2, '前回のタブが左に入る');
    await settle();
    expect(names()).toEqual(['a.md', 'new.md']);
    expect(pressedName()).toBe('new.md');
    expect(h1()).toBe('新');
    await until(() => /1\s*件/.test(status()), '状態の欄に 1 件');
    await until(() => same(lastRemembered(), { paths: [A, N], active: N }), '両方を覚える');
    expect(h.notified).toEqual([]);
  });

  it('戻し終える前にウィンドウを閉じても、前回の記録を消さない（覚えない）。閉じてよい', async () => {
    const answer = deferred<RestoredTabs>();
    h.restore = () => answer.promise;
    h.launched = [N];
    await start(FILES);
    await advance(1500);
    await until(() => h1() === '新', 'new.md を見せる');
    const closing = track(h.canClose!());
    // 1000 ms = 閉じるときに待つ上限（§3.4）
    await advance(1000);
    await until(() => closing.done(), '閉じてよいと答える');
    expect(closing.value()).toBe(true);
    expect(h.remembered).toEqual([]);
    // （窓が閉じずに）その後で戻し終えたら、そこから覚え始める
    answer.resolve(restored([A], A));
    await until(() => same(lastRemembered(), { paths: [A, N], active: N }), '戻し終えてから覚える');
  });

  it('閉じるとき、覚えている途中の保存が終わるのを待ってから閉じる', async () => {
    const saving = deferred<void>();
    h.restore = async () => restored([A, B], A);
    h.remember = () => saving.promise;
    await start(FILES);
    await until(() => h.remembered.length === 1, '保存が始まる');
    const closing = track(h.canClose!());
    // 500 ms < 1000 ms（上限）なので、保存が終わるまでは閉じない
    await advance(500);
    expect(closing.done()).toBe(false);
    saving.resolve();
    await until(() => closing.done(), '保存が終わったら閉じる');
    expect(closing.value()).toBe(true);
  });

  it('保存が終わらなくても、1 秒で諦めて閉じる', async () => {
    h.restore = async () => restored([A, B], A);
    h.remember = () => new Promise<void>(() => {});
    await start(FILES);
    await until(() => h.remembered.length === 1, '保存が始まる');
    const closing = track(h.canClose!());
    // 900 ms < 1000 ms（上限）≦ 900 + 100 ms
    await advance(900);
    expect(closing.done()).toBe(false);
    await advance(100);
    await until(() => closing.done(), '1 秒で閉じる');
    expect(closing.value()).toBe(true);
  });

  it('保存が失敗しても、閉じられる。処理されない失敗を残さない', async () => {
    const saving = deferred<void>();
    h.restore = async () => restored([A, B], A);
    h.remember = () => saving.promise;
    await start(FILES);
    await until(() => h.remembered.length === 1, '保存が始まる');
    const closing = track(h.canClose!());
    saving.reject(new Error('書けない'));
    await advance(1000);
    await until(() => closing.done(), '閉じてよいと答える');
    expect(closing.value()).toBe(true);
    expect(unhandled).toEqual([]);
  });
});

describe('閉じる前の確かめ（今までどおり）', () => {
  it('未保存のタブを確かめて取り消したら、閉じない', async () => {
    h.restore = async () => restored([A], A);
    await start(FILES);
    await until(() => h1() === 'あ', 'a を見せる');
    $('#toggle-mode').click();
    await until(() => $('#editor').querySelector('.cm-editor') !== null, '編集モードにする');
    const view = EditorView.findFromDOM($('#editor').querySelector<HTMLElement>('.cm-editor')!)!;
    view.dispatch({ changes: { from: view.state.doc.length, insert: '!' }, userEvent: 'input.type' });
    await until(() => title().includes('●'), '未保存になる');
    h.answers.push('cancel');
    await expect(h.canClose!()).resolves.toBe(false);
  });
});
