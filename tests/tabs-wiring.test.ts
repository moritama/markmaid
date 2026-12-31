import { readFileSync } from 'node:fs';
import path from 'node:path';
import { EditorView } from 'codemirror';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// 編集画面に文字を入れた後の描き直しのタイマーが、画面の環境が片付いた後に動くと「処理されない誤り」
// （document is not defined など）になることがある。ファイルの最後に、本物の時計で 400 ms 待ってから終える
// （指示書 §6 T08「一緒に直すテスト」。設計メモ T08）。期待値は変えない。
const realSetTimeoutForEnd = globalThis.setTimeout;
afterAll(async () => {
  await new Promise<void>((resolve) => realSetTimeoutForEnd(resolve, 400));
});

// 指示書 §3.6（src/main.ts のつなぎ）と §6 T02 の受け入れ条件を、index.html と main.ts を本物のまま動かして確かめる。
// Tauri に頼る src/platform/ の部品だけを、src/ports/ と同じ形の偽物に差し替える（tests/app-version.test.ts と同じやり方）。
// エディタは本物の CodeMirror（読み込みの失敗だけ、差し替えた createEditor で起こす）。
// jsdom の navigator.platform は空なので、main.ts は macOS ではない（Ctrl）として動く。

type Answer = 'save' | 'discard' | 'cancel';

const h = vi.hoisted(() => ({
  files: new Map<string, string>(),
  stamps: new Map<string, string>(),
  titles: [] as string[],
  drop: null as null | ((paths: string[]) => void),
  canClose: null as null | (() => Promise<boolean>),
  openFiles: null as null | ((paths: string[]) => void),
  closeTab: null as null | (() => void),
  pickOpen: [] as (string | null)[],
  answers: [] as Answer[],
  asked: [] as (string | null)[],
  notified: [] as string[],
  reloadAsked: [] as string[],
  stampAsked: [] as string[],
  imagePath: null as null | (() => string | null),
  imageClears: 0,
  editorFails: false,
  editorAttempts: 0,
  intervals: [] as (() => void)[],
}));

vi.mock('../src/platform/tauri-window', () => ({
  createTauriWindow: () => ({
    setTitle: async (title: string) => {
      h.titles.push(title);
    },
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
    h.openFiles = handler;
  },
}));
// §3.5「画面側は src/platform/tauri-menu.ts の onCloseTab(handler: () => void): Promise<void> で受けて」
vi.mock('../src/platform/tauri-menu', () => ({
  onCloseTab: async (handler: () => void) => {
    h.closeTab = handler;
  },
}));
vi.mock('../src/platform/tauri-file-access', () => ({
  tauriFileAccess: {
    pickOpenPath: async () => h.pickOpen.shift() ?? null,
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
    confirmUnsaved: async (name: string | null) => {
      h.asked.push(name);
      return h.answers.shift() ?? 'cancel';
    },
    notify: async (message: string) => {
      h.notified.push(message);
    },
  },
}));
vi.mock('../src/platform/tauri-external-changes', () => ({
  tauriExternalChanges: {
    stamp: async (p: string) => {
      h.stampAsked.push(p);
      return h.stamps.get(p) ?? null;
    },
    confirmReload: async (name: string) => {
      h.reloadAsked.push(name);
      return true;
    },
  },
}));
vi.mock('../src/platform/tauri-file-key', () => ({ tauriFileKey: async (p: string) => p }));
vi.mock('../src/platform/tauri-images', () => ({
  createTauriImageLoader: (documentPath: () => string | null) => {
    h.imagePath = documentPath;
    return {
      load: async () => null,
      clear: () => {
        h.imageClears += 1;
      },
    };
  },
}));
vi.mock('../src/platform/tauri-app-info', () => ({ appVersion: async () => '1.2.3' }));
vi.mock('../src/platform/tauri-link-opener', () => ({ tauriLinkOpener: { open: async () => {} } }));
vi.mock('../src/ui/editor', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/ui/editor')>();
  const createEditor: typeof real.createEditor = (parent, text, onChange) => {
    h.editorAttempts += 1;
    if (h.editorFails) throw new Error('エディタを読み込めない');
    return real.createEditor(parent, text, onChange);
  };
  return { createEditor };
});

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

beforeEach(() => {
  vi.resetModules();
  // 外での変更を 2 秒ごとに調べる setInterval は、時間では動かさない（受け手を覚えておき、試験の中で呼ぶ）。
  // 偽のタイマーにすると、vi.waitFor が待つたびに時間を進めて、知らないうちに呼ばれてしまう
  h.intervals = [];
  vi.stubGlobal('setInterval', (handler: () => void) => {
    h.intervals.push(handler);
    return h.intervals.length;
  });
  vi.stubGlobal('clearInterval', () => {});
  h.files.clear();
  h.stamps.clear();
  h.titles = [];
  h.drop = null;
  h.canClose = null;
  h.openFiles = null;
  h.closeTab = null;
  h.pickOpen = [];
  h.answers = [];
  h.asked = [];
  h.notified = [];
  h.reloadAsked = [];
  h.stampAsked = [];
  h.imagePath = null;
  h.imageClears = 0;
  h.editorFails = false;
  h.editorAttempts = 0;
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
  document.body.replaceChildren();
});

// ---------------------------------------------------------------- 操作と観察
const $ = <T extends HTMLElement>(q: string): T => document.querySelector<T>(q)!;
const all = <T extends HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)];
/** HTMLElement.hidden の型は boolean | 'until-found' なので、boolean にそろえる */
const hidden = (el: HTMLElement): boolean => el.hidden === true;
const bar = (): HTMLElement => $('#tab-bar');
const labels = (): HTMLElement[] => all('#tab-bar .tab-label');
const closes = (): HTMLElement[] => all('#tab-bar .tab-close');
const labelOf = (name: string): HTMLElement => {
  const found = labels().find((l) => (l.textContent ?? '').includes(name));
  if (found === undefined) throw new Error(`${name} のタブが無い`);
  return found;
};
const h1 = (): string => document.querySelector('#preview h1')?.textContent ?? '';
const title = (): string => h.titles.at(-1) ?? '';
const status = (): string => $('.status').textContent ?? '';
const pressed = (): string | null => $('#toggle-mode').getAttribute('aria-pressed');
const editorPane = (): HTMLElement => $('#editor');
const scroller = (): HTMLElement => $('.preview-pane');

const key = (init: KeyboardEventInit): void => {
  window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
};
const nextTab = (): void => key({ key: 'Tab', ctrlKey: true });
const previousTab = (): void => key({ key: 'Tab', ctrlKey: true, shiftKey: true });

const view = (): EditorView => {
  const dom = editorPane().querySelector<HTMLElement>('.cm-editor');
  if (dom === null) throw new Error('.cm-editor が無い');
  const v = EditorView.findFromDOM(dom);
  if (v === null) throw new Error('EditorView が無い');
  return v;
};
const editorText = (): string => view().state.doc.toString();
const typeAtEnd = (s: string): void => {
  const v = view();
  v.dispatch({ changes: { from: v.state.doc.length, insert: s }, userEvent: 'input.type' });
};
const pressUndo = (): void => {
  view().contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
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

const start = async (files: Record<string, string>): Promise<void> => {
  for (const [p, text] of Object.entries(files)) {
    h.files.set(p, text);
    h.stamps.set(p, '1');
  }
  await import('../src/main');
  await until(() => h.openFiles !== null, 'onOpenFiles を登録する');
};
const launch = async (paths: string[], lastHeading: string): Promise<void> => {
  h.openFiles!(paths);
  await until(() => h1() === lastHeading, `${lastHeading} を出す`);
  await settle();
};
const toEditMode = async (): Promise<void> => {
  $('#toggle-mode').click();
  await until(() => pressed() === 'true' && !hidden(editorPane()) && editorPane().querySelector('.cm-editor') !== null, '編集モードにする');
};

const AB = { '/d/a.md': '# あ', '/d/b.md': '# い' };
const ABC = { ...AB, '/d/c.md': '# う' };

// ---------------------------------------------------------------- うまくいく場合
describe('タブの列（§6 T02「ファイルを 2 つ開くとタブの列が出る」）', () => {
  it('起動したときは「無題」だけで、タブの列は隠れている', async () => {
    await start(AB);
    await until(() => title() !== '', '題名を付ける');
    expect(hidden(bar())).toBe(true);
    expect(title()).toContain('無題');
    expect(pressed()).toBe('false');
  });

  it('1 つ開いても列は隠れたまま。2 つ目を開くと列が出て、2 つ目を見ている', async () => {
    await start(AB);
    await launch(['/d/a.md'], 'あ');
    expect(hidden(bar())).toBe(true);
    expect(title()).toContain('a.md');
    await launch(['/d/b.md'], 'い');
    expect(hidden(bar())).toBe(false);
    expect(labels()).toHaveLength(2);
    expect(labels()[0]!.textContent).toContain('a.md');
    expect(labels()[1]!.textContent).toContain('b.md');
    expect(labelOf('b.md').getAttribute('aria-pressed')).toBe('true');
    expect(labelOf('a.md').getAttribute('aria-pressed')).toBe('false');
    expect(title()).toContain('b.md');
  });

  it('起動で 2 つ受けると、2 つのタブになり、最後のものを見ている', async () => {
    await start(AB);
    await launch(['/d/a.md', '/d/b.md'], 'い');
    expect(labels()).toHaveLength(2);
    expect(title()).toContain('b.md');
  });
});

describe('切り替え（§6 T02「内容・モード・スクロールの位置・題名が、そのタブのものになる」）', () => {
  it('タブを押す・Ctrl+Tab・Ctrl+Shift+Tab で切り替わり、内容と題名と印がそのタブのものになる。端では反対の端へ', async () => {
    await start(ABC);
    await launch(['/d/a.md', '/d/b.md', '/d/c.md'], 'う');
    labelOf('a.md').click();
    await until(() => h1() === 'あ' && title().includes('a.md'), 'a を出す');
    expect(labelOf('a.md').getAttribute('aria-pressed')).toBe('true');
    nextTab();
    await until(() => h1() === 'い' && title().includes('b.md'), 'Ctrl+Tab で b');
    nextTab();
    await until(() => h1() === 'う', 'Ctrl+Tab で c');
    nextTab();
    await until(() => h1() === 'あ', '右の端から左の端へ');
    previousTab();
    await until(() => h1() === 'う' && title().includes('c.md'), 'Ctrl+Shift+Tab で左の端から右の端へ');
    expect(labelOf('c.md').getAttribute('aria-pressed')).toBe('true');
  });

  it('タブが 1 つのときの Ctrl+Tab は、何も変えない', async () => {
    await start(AB);
    await launch(['/d/a.md'], 'あ');
    nextTab();
    previousTab();
    await settle();
    expect(h1()).toBe('あ');
    expect(title()).toContain('a.md');
  });

  it('モードはタブごと。新しいタブは閲覧モード。「編集」ボタンの状態とエディタの表示が、見ているタブのものになる', async () => {
    await start(ABC);
    await launch(['/d/a.md', '/d/b.md'], 'い');
    await toEditMode();
    expect(editorText()).toBe('# い');
    labelOf('a.md').click();
    await until(() => h1() === 'あ' && pressed() === 'false' && hidden(editorPane()), 'a は閲覧モード');
    labelOf('b.md').click();
    await until(() => h1() === 'い' && pressed() === 'true' && !hidden(editorPane()), 'b は編集モードのまま');
    expect(editorText()).toBe('# い');
    // 新しく開いたタブは閲覧モード
    await launch(['/d/c.md'], 'う');
    expect(pressed()).toBe('false');
    expect(hidden(editorPane())).toBe(true);
  });

  it('プレビューのスクロールの位置をタブごとに覚え、初めて見るタブは先頭', async () => {
    await start(ABC);
    await launch(['/d/a.md', '/d/b.md'], 'い');
    labelOf('a.md').click();
    await until(() => h1() === 'あ', 'a を出す');
    await settle();
    scroller().scrollTop = 80;
    nextTab();
    await until(() => h1() === 'い' && scroller().scrollTop === 0, 'b は先頭');
    await settle();
    scroller().scrollTop = 40;
    previousTab();
    await until(() => h1() === 'あ' && scroller().scrollTop === 80, 'a の位置に戻る');
    await settle();
    nextTab();
    await until(() => h1() === 'い' && scroller().scrollTop === 40, 'b の位置に戻る');
    await settle();
    await launch(['/d/c.md'], 'う');
    await until(() => scroller().scrollTop === 0, '新しいタブは先頭');
  });

  it('切り替えると、覚えた画像を捨て、画像は見ているタブのフォルダから読む', async () => {
    await start(AB);
    await launch(['/d/a.md', '/d/b.md'], 'い');
    expect(h.imagePath?.()).toBe('/d/b.md');
    const before = h.imageClears;
    labelOf('a.md').click();
    await until(() => h1() === 'あ', 'a を出す');
    expect(h.imageClears).toBeGreaterThan(before);
    expect(h.imagePath?.()).toBe('/d/a.md');
  });
});

describe('取り消しはタブごと（§6 T02「Cmd+Z は、そのタブの編集だけを取り消す」）', () => {
  it('a を編集して b へ移り、戻って Mod+Z を押すと、a の編集だけが取り消される', async () => {
    await start(AB);
    await launch(['/d/a.md', '/d/b.md'], 'い');
    labelOf('a.md').click();
    await until(() => h1() === 'あ', 'a を出す');
    await toEditMode();
    typeAtEnd('!');
    await until(() => (labelOf('a.md').textContent ?? '').includes('●') && title().includes('●'), 'a が未保存になる');
    expect(labelOf('b.md').textContent).not.toContain('●');

    nextTab();
    await until(() => h1() === 'い' && hidden(editorPane()) && !title().includes('●'), 'b を出す');
    previousTab();
    await until(() => !hidden(editorPane()) && editorText() === '# あ!', 'a の編集の続きを出す');
    pressUndo();
    expect(editorText()).toBe('# あ');
    await until(() => !(labelOf('a.md').textContent ?? '').includes('●'), '取り消して未保存でなくなる');

    nextTab();
    await until(() => h1() === 'い', 'b を出す');
    expect(labelOf('b.md').textContent).not.toContain('●');
  });
});

describe('開く（§3.6「開く・ドロップ・.md からの起動は tabs.openWithDialog・tabs.openPaths」）', () => {
  it('同じファイルを開き直すとタブは増えずにそこへ移る。ドロップ・「開く」・Ctrl+O で開いたものはタブになる', async () => {
    await start({ ...ABC, '/d/d.md': '# え' });
    await launch(['/d/a.md', '/d/b.md'], 'い');
    await launch(['/d/a.md'], 'あ');
    expect(labels()).toHaveLength(2);

    h.drop!(['/d/c.md']);
    await until(() => h1() === 'う' && labels().length === 3, 'ドロップで c');

    h.pickOpen.push('/d/d.md');
    $('#open').click();
    await until(() => h1() === 'え' && labels().length === 4, '「開く」で d');

    h.pickOpen.push('/d/b.md');
    key({ key: 'o', ctrlKey: true });
    await until(() => h1() === 'い', 'Ctrl+O で、開いている b へ移る');
    expect(labels()).toHaveLength(4);
  });

  it('開くときに、未保存の確かめを出さない（前の文書はタブに残る）', async () => {
    await start(AB);
    await launch(['/d/a.md'], 'あ');
    await toEditMode();
    typeAtEnd('!');
    await until(() => title().includes('●'), 'a が未保存になる');
    await launch(['/d/b.md'], 'い');
    expect(h.asked).toEqual([]);
    expect(labelOf('a.md').textContent).toContain('●');
  });

  it('開けないファイルでは、タブも見ているものも変わらない', async () => {
    await start(AB);
    await launch(['/d/a.md', '/d/b.md'], 'い');
    h.openFiles!(['/d/none.md']);
    await until(() => h.notified.length > 0, '知らせる');
    await settle();
    expect(labels()).toHaveLength(2);
    expect(h1()).toBe('い');
    expect(title()).toContain('b.md');
  });
});

describe('閉じる（§3.3・§3.5、H10）', () => {
  it('× は押したタブを閉じ、見ているタブは変わらない。メニュー（close-tab）と Ctrl+W は見ているタブを閉じ、最後は「無題」になる', async () => {
    await start(ABC);
    await launch(['/d/a.md', '/d/b.md', '/d/c.md'], 'う');
    closes()[0]!.click();
    await until(() => labels().length === 2, '× で a を閉じる');
    expect(labels()[0]!.textContent).toContain('b.md');
    expect(h1()).toBe('う');

    h.closeTab!();
    await until(() => h1() === 'い' && hidden(bar()), 'メニューで c を閉じ、左隣の b を出す');
    expect(title()).toContain('b.md');

    key({ key: 'w', ctrlKey: true });
    await until(() => title().includes('無題') && h1() === '', 'Ctrl+W で最後の b を閉じ、「無題」になる');
    expect(hidden(bar())).toBe(true);
    expect($('#preview').textContent?.trim()).toBe('');
    // ウィンドウは閉じない（閉じる前の確かめも呼ばれない）
    expect(h.asked).toEqual([]);
  });

  it('中ボタンのクリックで、そのタブを閉じる', async () => {
    await start(AB);
    await launch(['/d/a.md', '/d/b.md'], 'い');
    labelOf('a.md').dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }));
    await until(() => hidden(bar()), 'a を閉じる');
    expect(h1()).toBe('い');
  });

  it('閉じたタブのスクロールの位置は残らない', async () => {
    await start(AB);
    await launch(['/d/a.md', '/d/b.md'], 'い');
    labelOf('a.md').click();
    await until(() => h1() === 'あ', 'a を出す');
    await settle();
    scroller().scrollTop = 90;
    key({ key: 'w', ctrlKey: true });
    await until(() => h1() === 'い' && hidden(bar()), 'a を閉じる');
    await launch(['/d/a.md'], 'あ');
    await until(() => scroller().scrollTop === 0, '開き直した a は先頭');
  });

  it('未保存のタブを閉じるときは確かめ、キャンセルなら閉じない。「保存しない」なら閉じる', async () => {
    await start(AB);
    await launch(['/d/a.md', '/d/b.md'], 'い');
    labelOf('a.md').click();
    await until(() => h1() === 'あ', 'a を出す');
    await toEditMode();
    typeAtEnd('!');
    await until(() => title().includes('●'), 'a が未保存になる');

    h.answers.push('cancel');
    key({ key: 'w', ctrlKey: true });
    await until(() => h.asked.length === 1, '確かめる');
    await settle();
    expect(h.asked).toEqual(['a.md']);
    expect(labels()).toHaveLength(2);
    expect(hidden(bar())).toBe(false);
    expect(labelOf('a.md').textContent).toContain('●');

    h.answers.push('discard');
    h.closeTab!();
    await until(() => hidden(bar()) && h1() === 'い', '閉じて b を出す');
    expect(h.asked).toEqual(['a.md', 'a.md']);
  });

  it('ウィンドウを閉じる前に、未保存のタブを左から順に確かめ、キャンセルで止める。タブは閉じない', async () => {
    await start(ABC);
    await launch(['/d/a.md', '/d/b.md', '/d/c.md'], 'う');
    labelOf('a.md').click();
    await until(() => h1() === 'あ', 'a を出す');
    await toEditMode();
    typeAtEnd('!');
    labelOf('c.md').click();
    await until(() => h1() === 'う', 'c を出す');
    await toEditMode();
    typeAtEnd('!');
    await until(() => (labelOf('c.md').textContent ?? '').includes('●'), 'c が未保存になる');
    expect(h.canClose).not.toBeNull();

    h.answers.push('cancel');
    await expect(h.canClose!()).resolves.toBe(false);
    expect(h.asked).toEqual(['a.md']);
    await until(() => labelOf('a.md').getAttribute('aria-pressed') === 'true', '確かめる間は a を見せる');

    h.answers.push('discard', 'discard');
    await expect(h.canClose!()).resolves.toBe(true);
    expect(h.asked).toEqual(['a.md', 'a.md', 'c.md']);
    expect(labels()).toHaveLength(3);
  });

  it('未保存のタブが無ければ、確かめずに閉じてよい', async () => {
    await start(AB);
    await launch(['/d/a.md', '/d/b.md'], 'い');
    await expect(h.canClose!()).resolves.toBe(true);
    expect(h.asked).toEqual([]);
  });
});

describe('外での変更（§3.6「見ていないタブの外での変更は、そのタブを見たときに調べる」）', () => {
  it('見ていないタブは focus で調べない。見たときに調べて、新しい内容を出す', async () => {
    await start(AB);
    await launch(['/d/a.md', '/d/b.md'], 'い');
    labelOf('a.md').click();
    await until(() => h1() === 'あ', 'a を出す');
    await settle();

    h.files.set('/d/b.md', '# 新しい');
    h.stamps.set('/d/b.md', '2');
    const from = h.stampAsked.length;
    window.dispatchEvent(new Event('focus'));
    await until(() => h.stampAsked.slice(from).includes('/d/a.md'), 'focus で a を調べる');
    await settle();
    // 2 秒ごとの確かめも、見ているタブだけ
    for (const tick of h.intervals) tick();
    await settle();
    expect(h.stampAsked.slice(from)).not.toContain('/d/b.md');
    expect(h1()).toBe('あ');

    nextTab();
    await until(() => h1() === '新しい', '見たときに b を読み直す');
    expect(labelOf('b.md').textContent).not.toContain('●');
  });
});

describe('検索欄（§3.6「編集モードのタブに切り替えたら検索欄を閉じる」）', () => {
  it('閲覧モードのタブで開いた検索欄は、編集モードのタブに移ると閉じる', async () => {
    await start(AB);
    await launch(['/d/a.md', '/d/b.md'], 'い');
    labelOf('a.md').click();
    await until(() => h1() === 'あ', 'a を出す');
    await toEditMode();
    nextTab();
    await until(() => h1() === 'い' && pressed() === 'false', 'b を出す');
    key({ key: 'f', ctrlKey: true });
    await until(() => !hidden($('#find-bar')), '検索欄を開く');
    previousTab();
    await until(() => pressed() === 'true' && hidden($('#find-bar')), 'a に移ると検索欄が閉じる');
  });

  it('閲覧モードのタブに移ると、検索欄は開いたまま、新しいタブの内容で探し直す', async () => {
    // §3.6「閲覧モードなら、検索欄は新しい内容で探し直す（今の onRender）」
    await start({ '/d/a.md': '# あ\n\nりんご と りんご', '/d/b.md': '# い\n\nりんご' });
    await launch(['/d/a.md', '/d/b.md'], 'い');
    key({ key: 'f', ctrlKey: true });
    await until(() => !hidden($('#find-bar')), '検索欄を開く');
    const input = $<HTMLInputElement>('#find-bar input');
    input.value = 'りんご';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const hits = (): number => all('#preview mark.find-hit').length;
    const count = (): string => $('#find-bar .find-count').textContent ?? '';
    await until(() => hits() === 1 && count() === '1 / 1', 'b で 1 件見つかる');

    labelOf('a.md').click();
    await until(() => h1() === 'あ' && hits() === 2 && count() === '1 / 2', 'a に移ると、a の内容で探し直す');
    expect(hidden($('#find-bar'))).toBe(false);
    expect(input.value).toBe('りんご');

    nextTab();
    await until(() => h1() === 'い' && hits() === 1 && count() === '1 / 1', 'b に戻ると、b の内容で探し直す');
    expect(hidden($('#find-bar'))).toBe(false);
  });
});

describe('保存（§6 T02「main.ts の session を tabs に置き換える」、§3.6）', () => {
  it('Ctrl+S（Mod+S）で、見ているタブだけを保存し、● が消える', async () => {
    await start(AB);
    await launch(['/d/a.md', '/d/b.md'], 'い');
    labelOf('a.md').click();
    await until(() => h1() === 'あ', 'a を出す');
    await toEditMode();
    typeAtEnd('!');
    await until(() => (labelOf('a.md').textContent ?? '').includes('●') && title().includes('●'), 'a が未保存になる');
    nextTab();
    await until(() => h1() === 'い', 'b を出す');
    await toEditMode();
    typeAtEnd('?');
    await until(() => (labelOf('b.md').textContent ?? '').includes('●'), 'b が未保存になる');

    key({ key: 's', ctrlKey: true });
    await until(() => h.files.get('/d/b.md') === '# い?', 'b を書く');
    await until(() => !(labelOf('b.md').textContent ?? '').includes('●') && !title().includes('●'), 'b の ● が消える');
    // 見ていない a は保存しない
    expect(h.files.get('/d/a.md')).toBe('# あ');
    expect(labelOf('a.md').textContent).toContain('●');
    expect(h.asked).toEqual([]);
  });
});

// ---------------------------------------------------------------- うまくいかない場合
describe('ファイル名の中の HTML が要素にならない（§6 T02、H3）', () => {
  it('タブの列には、名前が文字のまま出る', async () => {
    const evil = '/d/<img src=x onerror=alert(1)>.md';
    await start({ [evil]: '# 危', '/d/b.md': '# い' });
    await launch([evil, '/d/b.md'], 'い');
    expect(bar().querySelector('img')).toBeNull();
    expect(document.querySelector('img')).toBeNull();
    expect(labels()[0]!.textContent).toContain('<img src=x onerror=alert(1)>.md');
    expect(closes()[0]!.getAttribute('aria-label')).toContain('<img src=x onerror=alert(1)>.md');
  });
});

describe('エディタを読み込めないとき（§3.6、§6 T02「エディタを読み込めなければ閲覧モードに戻る」）', () => {
  it('閲覧モードに戻して知らせる。別のタブへ移ると、その知らせは消える。次は読み込み直せる', async () => {
    await start(AB);
    await launch(['/d/a.md', '/d/b.md'], 'い');
    h.editorFails = true;
    $('#toggle-mode').click();
    await until(() => status() !== '' && pressed() === 'false', '閲覧モードに戻して知らせる');
    expect(hidden(editorPane())).toBe(true);
    expect(h1()).toBe('い');

    previousTab();
    await until(() => h1() === 'あ' && status() === '', '切り替えるとエラーの文を消す');

    h.editorFails = false;
    await toEditMode();
    expect(editorText()).toBe('# あ');
    expect(status()).toBe('');
  });

  it('読み込みを待つ間に別のタブへ移っていたら、移った先のタブのモードを変えない', async () => {
    await start(AB);
    await launch(['/d/a.md', '/d/b.md'], 'い');
    labelOf('a.md').click();
    await until(() => h1() === 'あ', 'a を出す');
    await settle();
    // エディタのモジュールを先に読み込んでおき、main.ts の import() がすぐ終わるようにする。
    // 閲覧モードのタブへ移った後にエディタを作らない実装（H12）でも、作って失敗する実装でも、下の settle の間に決着する
    await import('../src/ui/editor');
    h.editorFails = true;
    // 「編集」を押した直後（読み込みの途中）に b へ移る
    $('#toggle-mode').click();
    nextTab();
    await until(() => h1() === 'い', 'b を出す');
    await settle();
    await settle();
    expect(pressed()).toBe('false');
    expect(hidden(editorPane())).toBe(true);
    expect(title()).toContain('b.md');

    // a に戻っても、エディタの無い編集モードのままにはならない
    const attempts = h.editorAttempts;
    previousTab();
    await until(() => h1() === 'あ', 'a を出す');
    await settle();
    await until(() => pressed() === 'false' && hidden(editorPane()), 'a は閲覧モードで出る');
    // a を出すときにもう一度読み込もうとして失敗したなら、知らせる
    if (h.editorAttempts > attempts) expect(status()).not.toBe('');

    // 読み込めるようになれば、a を編集モードにできる
    h.editorFails = false;
    await toEditMode();
    expect(editorText()).toBe('# あ');
    nextTab();
    await until(() => h1() === 'い' && pressed() === 'false', 'b は閲覧モードのまま');
  });
});
