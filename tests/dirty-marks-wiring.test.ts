import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FolderEntry, FolderInfo, FolderListing } from '../src/ports/folders';
import type { CreateEditor } from '../src/ui/workspace';

// 編集画面に文字を入れた後の描き直しのタイマーが、画面の環境が片付いた後に動くと「処理されない誤り」
// （document is not defined など）になることがある。ファイルの最後に、本物の時計で 400 ms 待ってから終える
// （指示書 §6 T08「一緒に直すテスト」。設計メモ T08）。期待値は変えない。
const realSetTimeoutForEnd = globalThis.setTimeout;
afterAll(async () => {
  await new Promise<void>((resolve) => realSetTimeoutForEnd(resolve, 400));
});

// 指示書 §3 の main.ts の節と、§6 T01 の受け入れ条件を、index.html と main.ts を本物のまま動かして確かめる。
// Tauri に頼る src/platform/ の部品だけを、src/ports/ と同じ形の偽物に差し替える（tests/sidebar-wiring.test.ts と同じやり方）。
// エディタは偽物（onChange を手で呼んで「打つ」「元に戻す」を起こす）。jsdom では main.ts は Ctrl を使う側として動く。

const h = vi.hoisted(() => ({
  files: new Map<string, string>(),
  written: [] as string[],
  openFiles: null as null | ((paths: string[]) => void),
  confirm: 'cancel' as 'save' | 'discard' | 'cancel',
  tree: {} as Record<string, FolderEntry[]>,
  /** allowFile が返すパス（relative → path）。無ければ /d/relative */
  allowPath: {} as Record<string, string>,
  /** 偽のエディタが受け取った onChange（打った文字を渡す） */
  type: null as null | ((text: string) => void),
}));

vi.mock('../src/platform/tauri-window', () => ({
  createTauriWindow: () => ({ setTitle: async () => {}, onDrop: async () => {}, guardClose: async () => {} }),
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
      h.written.push(p);
    },
  },
}));
vi.mock('../src/platform/tauri-prompts', () => ({
  tauriPrompts: { confirmUnsaved: async () => h.confirm, notify: async () => {} },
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
vi.mock('../src/platform/tauri-folders', () => ({
  tauriFolders: {
    choose: async (): Promise<FolderInfo | null> => null,
    restore: async (): Promise<FolderInfo | null> => ({ id: 4, name: 'd' }),
    list: async (_id: number, relative: string): Promise<FolderListing> => {
      const content = h.tree[relative];
      if (content === undefined) throw `${relative} はありません`;
      return { entries: content, truncated: false };
    },
    allowFile: async (_id: number, relative: string): Promise<string> => h.allowPath[relative] ?? `/d/${relative}`,
  },
}));
vi.mock('../src/ui/editor', () => {
  const createEditor: CreateEditor = (_parent, _text, onChange) => {
    h.type = onChange;
    return { setText: () => {}, focus: () => {} };
  };
  return { createEditor };
});

const html = readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');

const NFD_NAME = 'がいど.md'.normalize('NFD');
const NFC_NAME = 'がいど.md'.normalize('NFC');
const ent = (relative: string, kind: 'folder' | 'file' = 'file'): FolderEntry => ({
  name: relative.split('/').pop() ?? relative,
  relative,
  path: `/d/${relative}`,
  kind,
});
const TREE = (): Record<string, FolderEntry[]> => ({
  '': [ent('s', 'folder'), ent('a.md'), ent('c.md'), ent(NFD_NAME)],
  s: [ent('s/b.md')],
});
const FILES: Record<string, string> = {
  '/d/a.md': '# あ',
  '/d/s/b.md': '# い',
  '/d/c.md': '# う',
  [`/d/${NFC_NAME}`]: '# え',
  '/d/n.txt': 'てきすと',
  '/d/s/n.txt': 'なかのてきすと',
  '/e/x.md': '# そと',
};

let spies: { mockRestore(): void }[] = [];
const listened: [EventTarget, string, EventListenerOrEventListenerObject, boolean | EventListenerOptions | undefined][] = [];

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('setInterval', () => 1);
  vi.stubGlobal('clearInterval', () => {});
  h.files.clear();
  for (const [p, text] of Object.entries(FILES)) h.files.set(p, text);
  h.written = [];
  h.openFiles = null;
  h.confirm = 'cancel';
  h.tree = TREE();
  h.allowPath = { [NFD_NAME]: `/d/${NFC_NAME}` };
  h.type = null;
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
const all = <T extends HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)];
const rowButton = (name: string): HTMLElement | undefined => all('#sidebar button').find((b) => b.textContent === name);
const row = (name: string): HTMLElement => {
  const found = rowButton(name);
  if (found === undefined) throw new Error(`${name} の行が無い`);
  return found;
};
const mark = (name: string): string | null => row(name).getAttribute('data-mark');
const marked = (): string[] => all('#sidebar [data-mark]').map((b) => `${b.textContent}:${b.getAttribute('data-mark')}`);
const h1 = (): string => document.querySelector('#preview h1')?.textContent ?? '';
const labels = (): HTMLElement[] => all('#tab-bar .tab-label');
const key = (init: KeyboardEventInit): void => {
  window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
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

/** 前のフォルダ（id 4、名前 d）を開いて起動し、一覧が出るのを待つ */
const start = async (): Promise<void> => {
  await import('../src/main');
  await until(() => h.openFiles !== null && rowButton('a.md') !== undefined, '一覧に a.md が出る');
};
/** 一覧の行を押して開き、見出しが出るのを待つ */
const openRow = async (name: string, heading: string): Promise<void> => {
  row(name).click();
  await until(() => h1() === heading, `${name} を出す`);
};
/** 今のタブを編集モードにして、偽のエディタが作られるのを待つ */
const toEdit = async (): Promise<void> => {
  key({ key: 'e', ctrlKey: true });
  await until(() => h.type !== null && document.querySelector('#toggle-mode')?.getAttribute('aria-pressed') === 'true', '編集モードにする');
};
const type = (text: string): void => {
  if (h.type === null) throw new Error('エディタがまだ無い');
  h.type(text);
};
const activate = async (label: string, heading: string): Promise<void> => {
  const tab = labels().find((l) => (l.textContent ?? '').includes(label));
  if (tab === undefined) throw new Error(`${label} のタブが無い`);
  tab.click();
  await until(() => h1() === heading, `${label} のタブへ移る`);
};

// ---------------------------------------------------------------- うまくいく場合

describe('ファイルの行の印（§6 T01「直すと太字と ●、保存すると消える」）', () => {
  it('開いただけでは印は無く、直すと dirty になり、保存すると消える', async () => {
    await start();
    await openRow('a.md', 'あ');
    await settle();
    expect(marked()).toEqual([]);
    await toEdit();
    type('# あ!');
    await until(() => mark('a.md') === 'dirty', 'a.md に印が付く');
    expect(marked()).toEqual(['a.md:dirty']);
    expect(row('a.md').textContent).toBe('a.md');
    key({ key: 's', ctrlKey: true });
    await until(() => h.written.includes('/d/a.md') && mark('a.md') === null, '保存で印が消える');
    expect(h.files.get('/d/a.md')).toBe('# あ!');
    expect(marked()).toEqual([]);
  });

  it('元の文字に戻す（取り消し）と、保存しなくても印が消える', async () => {
    await start();
    await openRow('a.md', 'あ');
    await toEdit();
    type('# あ!');
    await until(() => mark('a.md') === 'dirty', 'a.md に印が付く');
    type('# あ');
    await until(() => mark('a.md') === null, '元に戻すと印が消える');
    expect(h.written).toEqual([]);
  });

  it('閲覧モードでチェックボックスを付けても、印が付く', async () => {
    h.files.set('/d/a.md', '- [ ] あ\n');
    await start();
    row('a.md').click();
    await until(() => document.querySelector<HTMLInputElement>('#preview input[type="checkbox"]')?.disabled === false, 'a を出す');
    document.querySelector<HTMLInputElement>('#preview input[type="checkbox"]')!.click();
    await until(() => mark('a.md') === 'dirty', 'a.md に印が付く');
  });

  it('見ていないタブの未保存も出る。2 つのタブが未保存なら 2 行に付く', async () => {
    await start();
    await openRow('a.md', 'あ');
    await toEdit();
    type('# あ!');
    await until(() => mark('a.md') === 'dirty', 'a.md に印が付く');
    await openRow('c.md', 'う');
    await settle();
    expect(row('c.md').getAttribute('aria-current')).toBe('true');
    expect(marked()).toEqual(['a.md:dirty']);
    await toEdit();
    type('# う!');
    await until(() => mark('c.md') === 'dirty', 'c.md に印が付く');
    expect(mark('a.md')).toBe('dirty');
    // a.md だけ保存すると、a.md だけ消える
    await activate('a.md', 'あ!');
    key({ key: 's', ctrlKey: true });
    await until(() => mark('a.md') === null, 'a.md の印が消える');
    expect(marked()).toEqual(['c.md:dirty']);
  });

  it('未保存のタブを、保存せずに閉じると印が消える', async () => {
    await start();
    await openRow('a.md', 'あ');
    await toEdit();
    type('# あ!');
    await until(() => mark('a.md') === 'dirty', 'a.md に印が付く');
    h.confirm = 'discard';
    key({ key: 'w', ctrlKey: true });
    await until(() => !labels().some((l) => (l.textContent ?? '').includes('a.md')), 'a.md のタブを閉じる');
    await until(() => mark('a.md') === null, '印が消える');
    expect(h.written).toEqual([]);
  });

  it('閉じるのを取り消したら、印は残る', async () => {
    await start();
    await openRow('a.md', 'あ');
    await toEdit();
    type('# あ!');
    await until(() => mark('a.md') === 'dirty', 'a.md に印が付く');
    h.confirm = 'cancel';
    key({ key: 'w', ctrlKey: true });
    await settle();
    expect(mark('a.md')).toBe('dirty');
  });

  it('濁点の持ち方が一覧（NFD）とタブ（NFC）で違っても、見ている印と未保存の印が付く', async () => {
    await start();
    await openRow(NFD_NAME, 'え');
    expect(row(NFD_NAME).getAttribute('aria-current')).toBe('true');
    await toEdit();
    type('# え!');
    await until(() => mark(NFD_NAME) === 'dirty', '濁点のある名前に印が付く');
    expect(row(NFD_NAME).textContent).toBe(NFD_NAME);
  });
});

describe('フォルダの行の印（§6 T01「フォルダを閉じると、フォルダの行に薄い ●」）', () => {
  it('中のファイルが未保存のままフォルダを閉じると inside、広げるとファイルの行に戻る', async () => {
    await start();
    row('s').click();
    await until(() => rowButton('b.md') !== undefined, 's を広げる');
    await openRow('b.md', 'い');
    await toEdit();
    type('# い!');
    await until(() => mark('b.md') === 'dirty', 'b.md に印が付く');
    expect(mark('s')).toBeNull();
    row('s').click();
    await until(() => rowButton('b.md') === undefined, 's を閉じる');
    await until(() => mark('s') === 'inside', 's に印が付く');
    expect(row('s').textContent).toBe('s');
    row('s').click();
    await until(() => rowButton('b.md') !== undefined, 's を広げる');
    await until(() => mark('s') === null && mark('b.md') === 'dirty', '印が b.md に戻る');
  });

  it('閉じたフォルダの印は、保存すると消える', async () => {
    await start();
    row('s').click();
    await until(() => rowButton('b.md') !== undefined, 's を広げる');
    await openRow('b.md', 'い');
    await toEdit();
    type('# い!');
    row('s').click();
    await until(() => mark('s') === 'inside', 's に印が付く');
    key({ key: 's', ctrlKey: true });
    await until(() => h.written.includes('/d/s/b.md') && mark('s') === null, '保存で印が消える');
  });

  it('外から開いたファイル（一覧を広げていない）でも、それを含む閉じたフォルダに付く', async () => {
    await start();
    h.openFiles!(['/d/s/b.md']);
    await until(() => h1() === 'い', 'b を出す');
    await toEdit();
    type('# い!');
    await until(() => mark('s') === 'inside', 's に印が付く');
  });

  it('一覧を読み直しても（窓に戻る）、印は残る', async () => {
    await start();
    await openRow('a.md', 'あ');
    await toEdit();
    type('# あ!');
    await until(() => mark('a.md') === 'dirty', 'a.md に印が付く');
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(mark('a.md')).toBe('dirty');
  });
});

describe('描き直す回数（§3「見ているパスか、未保存のファイルの集まりが変わったときだけ」）', () => {
  it('未保存のまま続けて打っても、一覧を描き直さない', async () => {
    await start();
    await openRow('a.md', 'あ');
    await toEdit();
    type('# あ!');
    await until(() => mark('a.md') === 'dirty', 'a.md に印が付く');
    await settle();
    let touched = 0;
    const observer = new MutationObserver((records) => {
      touched += records.length;
    });
    observer.observe(document.querySelector('#sidebar')!, { childList: true, subtree: true, attributes: true, characterData: true });
    type('# あ!!');
    type('# あ!!!');
    await settle();
    observer.takeRecords();
    observer.disconnect();
    expect(touched).toBe(0);
    // 集まりが変われば描き直す
    type('# あ');
    await until(() => mark('a.md') === null, '元に戻すと印が消える');
  });

  it('見ているタブを移ると、一覧の見ている印も移る', async () => {
    await start();
    await openRow('a.md', 'あ');
    await openRow('c.md', 'う');
    expect(row('c.md').getAttribute('aria-current')).toBe('true');
    await activate('a.md', 'あ');
    await until(() => row('a.md').getAttribute('aria-current') === 'true', 'a.md が見ている印になる');
    expect(row('c.md').hasAttribute('aria-current')).toBe(false);
  });
});

// ---------------------------------------------------------------- うまくいかない場合

describe('印を付けないもの（§6 T01「.txt・無題・フォルダの外」）', () => {
  it('「無題」が未保存でも、どの行にも印は出ない', async () => {
    await start();
    await settle();
    await toEdit();
    type('# 無題の文書');
    await until(() => labels().some((l) => (l.textContent ?? '').includes('●')), '無題が未保存になる');
    await settle();
    expect(marked()).toEqual([]);
  });

  it('.txt のファイルが未保存でも、印は出ない（中にあるフォルダにも）', async () => {
    await start();
    h.openFiles!(['/d/n.txt']);
    await until(() => (document.querySelector('#preview')?.textContent ?? '').includes('てきすと'), 'n.txt を出す');
    await toEdit();
    type('てきすと!');
    await until(() => labels().some((l) => (l.textContent ?? '').includes('● n.txt')), 'n.txt が未保存になる');
    await settle();
    expect(marked()).toEqual([]);
  });

  it('閉じたフォルダの中の .txt が未保存でも、そのフォルダに印は出ない', async () => {
    // §3「数えるのは .md・.markdown だけ」。s は閉じたまま（/d/s/n.txt は s の中）
    await start();
    expect(row('s').getAttribute('aria-expanded')).not.toBe('true');
    h.openFiles!(['/d/s/n.txt']);
    await until(() => (document.querySelector('#preview')?.textContent ?? '').includes('なかのてきすと'), 's/n.txt を出す');
    await toEdit();
    type('なかのてきすと!');
    await until(() => labels().some((l) => (l.textContent ?? '').includes('● n.txt')), 's/n.txt が未保存になる');
    await settle();
    expect(mark('s')).toBeNull();
    expect(marked()).toEqual([]);
  });

  it('フォルダの外のファイルが未保存でも、印は出ない', async () => {
    await start();
    h.openFiles!(['/e/x.md']);
    await until(() => h1() === 'そと', 'x.md を出す');
    await toEdit();
    type('# そと!');
    await until(() => labels().some((l) => (l.textContent ?? '').includes('● x.md')), 'x.md が未保存になる');
    await settle();
    expect(marked()).toEqual([]);
  });

  it('保存に失敗したら、印は残る', async () => {
    await start();
    await openRow('a.md', 'あ');
    await toEdit();
    type('# あ!');
    await until(() => mark('a.md') === 'dirty', 'a.md に印が付く');
    const { tauriFileAccess } = await import('../src/platform/tauri-file-access');
    vi.spyOn(tauriFileAccess, 'write').mockRejectedValue(new Error('書けない'));
    key({ key: 's', ctrlKey: true });
    await settle();
    expect(mark('a.md')).toBe('dirty');
  });
});
