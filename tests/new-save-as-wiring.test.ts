import { readFileSync } from 'node:fs';
import path from 'node:path';
import { EditorView } from 'codemirror';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FolderEntry, FolderInfo, FolderListing } from '../src/ports/folders';

// 文字を入れた 100 ms 後に CodeMirror が補完を調べる。その前に画面の環境が片付くと、
// 「this.win.requestAnimationFrame is not a function」の処理されない誤りになることがある（設計メモ T07）。
// ファイルの最後に、本物の時計で待ってから終える。期待値は変えない。
// T08 で、描き直しのタイマーも待つように 200 ms から 400 ms にした（指示書 §6 T08「一緒に直すテスト」。設計メモ T08）。
const realSetTimeoutForEnd = globalThis.setTimeout;
afterAll(async () => {
  await new Promise<void>((resolve) => realSetTimeoutForEnd(resolve, 400));
});

// 指示書 §5.1 の main.ts の節と、§6 T04 の受け入れ条件を、index.html と main.ts を本物のまま動かして確かめる。
// Tauri に頼る src/platform/ の部品だけを、src/ports/ と同じ形の偽物に差し替える（tests/tabs-wiring.test.ts と同じやり方）。
// エディタは本物の CodeMirror。jsdom の navigator.platform は空なので、main.ts は macOS ではない（Ctrl）として動く。

const h = vi.hoisted(() => ({
  files: new Map<string, string>(),
  written: [] as string[],
  /** 書くと失敗するパス */
  failWrite: new Set<string>(),
  titles: [] as string[],
  openFiles: null as null | ((paths: string[]) => void),
  /** 保存先のダイアログに渡された、すすめるパス */
  suggested: [] as string[],
  /** 保存先のダイアログで選ぶもの（null は取り消し。空なら取り消し） */
  savePicks: [] as (string | null)[],
  notified: [] as string[],
  /** 前のフォルダとして /d を戻すか */
  folder: false,
  listCalls: 0,
  imagePath: null as null | (() => string | null),
  imageClears: 0,
  /** 画像を読んだときの、文書のパス */
  imageLoads: [] as (string | null)[],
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
    pickSavePath: async (suggestedName: string) => {
      h.suggested.push(suggestedName);
      return h.savePicks.shift() ?? null;
    },
    read: async (p: string) => {
      const text = h.files.get(p);
      if (text === undefined) throw new Error('ファイルがありません');
      return new TextEncoder().encode(text);
    },
    write: async (p: string, bytes: Uint8Array) => {
      if (h.failWrite.has(p)) throw new Error('書けません');
      h.files.set(p, new TextDecoder().decode(bytes));
      h.written.push(p);
    },
  },
}));
vi.mock('../src/platform/tauri-prompts', () => ({
  tauriPrompts: {
    confirmUnsaved: async () => 'cancel' as const,
    notify: async (message: string) => {
      h.notified.push(message);
    },
  },
}));
vi.mock('../src/platform/tauri-external-changes', () => ({
  tauriExternalChanges: { stamp: async () => '1', confirmReload: async () => false },
}));
vi.mock('../src/platform/tauri-file-key', () => ({ tauriFileKey: async (p: string) => p }));
vi.mock('../src/platform/tauri-images', () => ({
  createTauriImageLoader: (documentPath: () => string | null) => {
    h.imagePath = documentPath;
    return {
      load: async () => {
        h.imageLoads.push(documentPath());
        return null;
      },
      clear: () => {
        h.imageClears += 1;
      },
    };
  },
}));
vi.mock('../src/platform/tauri-app-info', () => ({ appVersion: async () => '1.2.3' }));
vi.mock('../src/platform/tauri-link-opener', () => ({ tauriLinkOpener: { open: async () => {} } }));
vi.mock('../src/platform/tauri-folders', () => ({
  tauriFolders: {
    choose: async (): Promise<FolderInfo | null> => null,
    restore: async (): Promise<FolderInfo | null> => (h.folder ? { id: 4, name: 'd' } : null),
    // 一覧は、そのときの /d/ 直下のファイル（読み直すと、新しく書いたファイルも出る）
    list: async (_id: number, relative: string): Promise<FolderListing> => {
      h.listCalls += 1;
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

beforeEach(() => {
  vi.resetModules();
  // 外での変更を 2 秒ごとに調べる setInterval は、時間では動かさない
  vi.stubGlobal('setInterval', () => 1);
  vi.stubGlobal('clearInterval', () => {});
  h.files.clear();
  h.written = [];
  h.failWrite.clear();
  h.titles = [];
  h.openFiles = null;
  h.suggested = [];
  h.savePicks = [];
  h.notified = [];
  h.folder = false;
  h.listCalls = 0;
  h.imagePath = null;
  h.imageClears = 0;
  h.imageLoads = [];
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
  localStorage.clear();
  document.body.replaceChildren();
});

// ---------------------------------------------------------------- 操作と観察
const $ = <T extends HTMLElement>(q: string): T => document.querySelector<T>(q)!;
const all = <T extends HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)];
/** HTMLElement.hidden の型は boolean | 'until-found' なので、boolean にそろえる */
const hidden = (el: HTMLElement): boolean => el.hidden === true;
/** タブの名前（未保存の「● 」は除く）。タブが 1 つで列が隠れていても数える */
const nameOf = (l: HTMLElement): string => (l.textContent ?? '').replace(/^●\s*/, '').trim();
const labels = (): string[] => all('#tab-bar .tab-label').map(nameOf);
/** 未保存の印が付いたタブの名前 */
const dirtyLabels = (): string[] =>
  all('#tab-bar .tab-label').filter((l) => (l.textContent ?? '').trim().startsWith('●')).map(nameOf);
const activeLabel = (): string => {
  const l = all('#tab-bar .tab-label').find((x) => x.getAttribute('aria-pressed') === 'true');
  return l === undefined ? '' : nameOf(l);
};
const labelOf = (name: string): HTMLElement => {
  const found = all('#tab-bar .tab-label').find((l) => (l.textContent ?? '').includes(name));
  if (found === undefined) throw new Error(`${name} のタブが無い`);
  return found;
};
const h1 = (): string => document.querySelector('#preview h1')?.textContent ?? '';
const title = (): string => h.titles.at(-1) ?? '';
const pressed = (): string | null => $('#toggle-mode').getAttribute('aria-pressed');
const editorPane = (): HTMLElement => $('#editor');
const rowButton = (name: string): HTMLElement | undefined => all('#sidebar button').find((b) => b.textContent === name);
const row = (name: string): HTMLElement => {
  const found = rowButton(name);
  if (found === undefined) throw new Error(`${name} の行が無い`);
  return found;
};

/** キーを押す。既定の動き（新しい窓など）を止めたら false */
const key = (init: KeyboardEventInit): boolean =>
  window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
const newFile = (): boolean => key({ key: 'n', ctrlKey: true });
const saveAs = (): boolean => key({ key: 'S', ctrlKey: true, shiftKey: true });

const view = (): EditorView => {
  const dom = editorPane().querySelector<HTMLElement>('.cm-editor');
  if (dom === null) throw new Error('.cm-editor が無い');
  const v = EditorView.findFromDOM(dom);
  if (v === null) throw new Error('EditorView が無い');
  return v;
};
const editorShown = (): boolean =>
  pressed() === 'true' && !hidden(editorPane()) && editorPane().querySelector('.cm-editor') !== null;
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

const start = async (files: Record<string, string> = {}): Promise<void> => {
  for (const [p, text] of Object.entries(files)) h.files.set(p, text);
  await import('../src/main');
  await until(() => h.openFiles !== null, 'onOpenFiles を登録する');
  if (h.folder) await until(() => all('#sidebar button').length > 0, '一覧が出る');
  await settle();
};
const launch = async (paths: string[], lastHeading: string): Promise<void> => {
  h.openFiles!(paths);
  await until(() => h1() === lastHeading, `${lastHeading} を出す`);
  await settle();
};
const toEditMode = async (): Promise<void> => {
  key({ key: 'e', ctrlKey: true });
  await until(editorShown, '編集モードにする');
};

// ================================================================ 新規作成

describe('Ctrl+N（§6 T04「空の無題が編集モードで開き、すぐに打てる」）', () => {
  it('起動したままの「無題」は、増やさずに編集モードになる。「編集」ボタンとエディタがそろい、エディタにフォーカスがある', async () => {
    await start();
    expect(hidden(editorPane())).toBe(true);
    expect(newFile()).toBe(false);
    await until(editorShown, 'エディタが出る');
    await until(focusInEditor, 'エディタにフォーカスが来る');
    expect(hidden($('#tab-bar'))).toBe(true);
    expect(view().state.doc.toString()).toBe('');
    typeAtEnd('# 新');
    await until(() => title().startsWith('●') && title().includes('無題'), '題名に未保存の印が付く');
  });

  it('新規作成で編集モードにした「無題」を Ctrl+E で戻すと、ボタンとエディタがそろって閲覧モードになる', async () => {
    await start();
    newFile();
    await until(editorShown, 'エディタが出る');
    key({ key: 'e', ctrlKey: true });
    await until(() => pressed() === 'false' && hidden(editorPane()), '閲覧モードに戻る');
  });

  it('ファイルを見ているときは、右端に「無題」のタブが足され、編集モードで、エディタにフォーカスがある', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    newFile();
    await until(() => labels().length === 2 && editorShown(), '無題のタブが編集モードで出る');
    expect(labels()).toEqual(['a.md', '無題']);
    expect(activeLabel()).toBe('無題');
    expect(view().state.doc.toString()).toBe('');
    await until(focusInEditor, 'エディタにフォーカスが来る');
    await until(() => title().includes('無題'), '題名が無題になる');
    expect(h1()).toBe('');
  });

  it('続けて押しても、手つかずの「無題」は増えない。別のタブから押すと、その「無題」へ移る', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    newFile();
    await until(() => labels().length === 2 && editorShown(), '無題のタブが出る');
    newFile();
    newFile();
    await settle();
    expect(labels()).toEqual(['a.md', '無題']);
    labelOf('a.md').click();
    await until(() => h1() === 'あ' && activeLabel() === 'a.md', 'a.md へ移る');
    newFile();
    await until(() => activeLabel() === '無題' && editorShown(), '無題へ移る');
    expect(labels()).toEqual(['a.md', '無題']);
  });

  it('文字を打った「無題」があれば、新しい「無題」を右端に足す', async () => {
    await start();
    newFile();
    await until(editorShown, 'エディタが出る');
    typeAtEnd('x');
    await until(() => title().startsWith('●'), '未保存になる');
    newFile();
    await until(() => labels().length === 2, '2 つ目の無題が出る');
    expect(labels()).toEqual(['無題', '無題']);
    await until(() => editorShown() && view().state.doc.toString() === '', '新しい無題は空');
  });

  it('変換中（isComposing）の Ctrl+N では、何も起きない', async () => {
    await start();
    key({ key: 'n', ctrlKey: true, isComposing: true });
    await settle();
    expect(pressed()).toBe('false');
    expect(hidden(editorPane())).toBe(true);
  });

  it('新規作成した「無題」を Ctrl+S で保存すると、保存先を聞かれ（「無題.md」をすすめる）、タブと題名が新しい名前になる', async () => {
    await start();
    newFile();
    await until(editorShown, 'エディタが出る');
    typeAtEnd('# 新');
    h.savePicks = ['/e/n.md'];
    key({ key: 's', ctrlKey: true });
    await until(() => h.files.get('/e/n.md') === '# 新', 'n.md に書く');
    expect(h.suggested).toEqual(['無題.md']);
    await until(() => title().includes('n.md') && !title().startsWith('●'), '題名が n.md になる');
  });
});

// ================================================================ 名前を付けて保存

describe('Ctrl+Shift+S（§6 T04「タブと題名が新しい名前になり、元のファイルは前のまま残る」）', () => {
  it('今のパスをすすめ、別の名前で保存すると、タブ・題名・一覧の印が新しいファイルになる。元のファイルは前のまま', async () => {
    h.folder = true;
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    await until(() => row('a.md').getAttribute('aria-current') === 'true', '一覧で a.md を見ている');
    await toEditMode();
    typeAtEnd('!');
    await until(() => row('a.md').getAttribute('data-mark') === 'dirty', 'a.md に未保存の印');
    const listedBefore = h.listCalls;
    h.savePicks = ['/d/b.md'];
    expect(saveAs()).toBe(false);
    await until(() => h.files.get('/d/b.md') === '# あ!', 'b.md に書く');
    expect(h.suggested).toEqual(['/d/a.md']);
    expect(h.files.get('/d/a.md')).toBe('# あ');
    expect(h.written).toEqual(['/d/b.md']);
    await until(() => labels().join() === 'b.md', 'タブが b.md になる');
    await until(() => title().includes('b.md') && !title().startsWith('●'), '題名が b.md になる');
    // 一覧を読み直し、新しいファイルの行を見ている。元のファイルの行には印が無い
    await until(() => h.listCalls > listedBefore, '一覧を読み直す');
    await until(() => rowButton('b.md')?.getAttribute('aria-current') === 'true', '一覧で b.md を見ている');
    expect(row('a.md').getAttribute('aria-current')).not.toBe('true');
    expect(row('a.md').hasAttribute('data-mark')).toBe(false);
    expect(row('b.md').hasAttribute('data-mark')).toBe(false);
    // 続けて打つと、印は新しいファイルの行に付く
    typeAtEnd('?');
    await until(() => row('b.md').getAttribute('data-mark') === 'dirty', 'b.md に未保存の印');
    expect(row('a.md').hasAttribute('data-mark')).toBe(false);
    // いつもの保存は、新しいファイルに書く
    key({ key: 's', ctrlKey: true });
    await until(() => h.files.get('/d/b.md') === '# あ!?', 'b.md に上書きする');
    expect(h.files.get('/d/a.md')).toBe('# あ');
  });

  it('閲覧モードでも使える。モードは閲覧のまま', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    h.savePicks = ['/d/b.md'];
    saveAs();
    await until(() => h.files.get('/d/b.md') === '# あ', 'b.md に書く');
    await until(() => labels().join() === 'b.md' && title().includes('b.md'), '新しい名前になる');
    expect(pressed()).toBe('false');
    expect(hidden(editorPane())).toBe(true);
  });

  it('いつもの保存（Ctrl+S）は一緒に動かない。保存先を聞くのは 1 回だけ', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    await toEditMode();
    typeAtEnd('!');
    h.savePicks = ['/d/b.md'];
    saveAs();
    await until(() => h.files.get('/d/b.md') === '# あ!', 'b.md に書く');
    await settle();
    expect(h.suggested).toHaveLength(1);
    expect(h.written).toEqual(['/d/b.md']);
  });

  it('相対の画像がある文書を別のフォルダに保存すると、覚えた画像を捨て、新しい場所から読み直す', async () => {
    await start({ '/d/a.md': '# あ\n\n![図](img/p.png)\n' });
    await launch(['/d/a.md'], 'あ');
    await until(() => h.imageLoads.includes('/d/a.md'), '元の場所の画像を読む');
    const clears = h.imageClears;
    h.savePicks = ['/e/sub/b.md'];
    saveAs();
    await until(() => h.files.has('/e/sub/b.md'), 'b.md に書く');
    await until(() => h.imageLoads.includes('/e/sub/b.md'), '新しい場所の画像を読む');
    expect(h.imageClears).toBeGreaterThan(clears);
    expect(h1()).toBe('あ');
  });

  it('「無題」を初めて保存したときも、一覧を読み直し、その行を見ている', async () => {
    h.folder = true;
    await start({ '/d/a.md': '# あ' });
    newFile();
    await until(editorShown, 'エディタが出る');
    typeAtEnd('# 新');
    const listedBefore = h.listCalls;
    h.savePicks = ['/d/n.md'];
    key({ key: 's', ctrlKey: true });
    await until(() => h.files.get('/d/n.md') === '# 新', 'n.md に書く');
    await until(() => h.listCalls > listedBefore, '一覧を読み直す');
    await until(() => rowButton('n.md')?.getAttribute('aria-current') === 'true', '一覧で n.md を見ている');
  });
});

describe('うまくいかない場合（§6 T04「名前も未保存の印も変わらない」「別のタブで開いているファイルには保存せず、知らせる」）', () => {
  it('保存先を選ぶのを取り消したら、名前・題名・未保存の印・内容は変わらず、何も書かない', async () => {
    h.folder = true;
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    await toEditMode();
    typeAtEnd('!');
    await until(() => row('a.md').getAttribute('data-mark') === 'dirty' && title().startsWith('●'), '未保存の印');
    const titleBefore = title();
    h.savePicks = [null];
    saveAs();
    await until(() => h.suggested.length === 1, '保存先を聞く');
    await settle();
    expect(h.written).toEqual([]);
    expect(labels()).toEqual(['a.md']);
    expect(dirtyLabels()).toEqual(['a.md']);
    expect(title()).toBe(titleBefore);
    expect(row('a.md').getAttribute('data-mark')).toBe('dirty');
    expect(view().state.doc.toString()).toBe('# あ!');
    expect(h.notified).toEqual([]);
  });

  it('書けなかったら知らせ、名前・題名・未保存の印は変わらない', async () => {
    await start({ '/d/a.md': '# あ' });
    await launch(['/d/a.md'], 'あ');
    await toEditMode();
    typeAtEnd('!');
    await until(() => title().startsWith('●'), '未保存の印');
    const titleBefore = title();
    h.failWrite.add('/locked/b.md');
    h.savePicks = ['/locked/b.md'];
    saveAs();
    await until(() => h.notified.length === 1, '知らせる');
    await settle();
    expect(title()).toBe(titleBefore);
    expect(labels()).toEqual(['a.md']);
    expect(dirtyLabels()).toEqual(['a.md']);
    expect(h.files.has('/locked/b.md')).toBe(false);
    expect(h.files.get('/d/a.md')).toBe('# あ');
  });

  it('別のタブで開いているファイルを選んだら、保存せずに知らせる。タブは変わらない', async () => {
    await start({ '/d/a.md': '# あ', '/d/b.md': '# い' });
    await launch(['/d/a.md', '/d/b.md'], 'い');
    await toEditMode();
    typeAtEnd('!');
    await until(() => title().startsWith('●'), '未保存の印');
    h.savePicks = ['/d/a.md'];
    saveAs();
    await until(() => h.notified.length === 1, '知らせる');
    await settle();
    expect(h.written).toEqual([]);
    expect(h.files.get('/d/a.md')).toBe('# あ');
    expect(labels()).toEqual(['a.md', 'b.md']);
    expect(dirtyLabels()).toEqual(['b.md']);
    expect(activeLabel()).toBe('b.md');
    expect(title()).toContain('b.md');
    expect(title().startsWith('●')).toBe(true);
  });
});
