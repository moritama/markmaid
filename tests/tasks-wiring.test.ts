import { readFileSync } from 'node:fs';
import path from 'node:path';
import { EditorView } from 'codemirror';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// 文書を書き換えた後（チェックの付け外し・編集画面への入力）の描き直しのタイマーが、画面の環境が片付いた後に動くと
// 「処理されない誤り」になることがある。ファイルの最後に、本物の時計で 400 ms 待ってから終える
// （指示書 §6 T08「一緒に直すテスト」の「同じことをするほかのファイル」。設計メモ T08）。期待値は変えない。
const realSetTimeoutForEnd = globalThis.setTimeout;
afterAll(async () => {
  await new Promise<void>((resolve) => realSetTimeoutForEnd(resolve, 400));
});

// 指示書 §5（main.ts のつなぎ）・H8 と §6 T05 の受け入れ条件を、index.html と main.ts を本物のまま動かして確かめる。
// Tauri に頼る src/platform/ の部品だけを、src/ports/ と同じ形の偽物に差し替える（tests/tabs-wiring.test.ts と同じやり方）。
// ファイルはバイト列のまま覚え、BOM・CRLF が保存で元に戻ることを、書かれたバイト列で確かめる。
// 「位置を確かめられない」場合は、§5 の toggleTask が null を返したときとして、src/core/tasks の toggleTask だけを
// 差し替えて起こす（ふだんは本物を呼ぶ）。mermaid は、描いた回数を数える偽物にする。
// jsdom の navigator.platform は空なので、main.ts は macOS ではない（Ctrl）として動く。

const h = vi.hoisted(() => ({
  files: new Map<string, Uint8Array>(),
  writes: [] as [string, Uint8Array][],
  titles: [] as string[],
  openFiles: null as null | ((paths: string[]) => void),
  notified: [] as string[],
  intervals: [] as (() => void)[],
  toggleFails: false,
  toggleCalls: [] as [string, number, boolean][],
  mermaidRuns: 0,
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
      const bytes = h.files.get(p);
      if (bytes === undefined) throw new Error('ファイルがありません');
      return bytes.slice();
    },
    write: async (p: string, bytes: Uint8Array) => {
      h.writes.push([p, bytes.slice()]);
      h.files.set(p, bytes.slice());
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
vi.mock('mermaid', () => ({
  default: {
    initialize: () => {},
    run: async ({ nodes }: { nodes: HTMLElement[] }) => {
      h.mermaidRuns += 1;
      for (const node of nodes) node.innerHTML = '<svg data-drawn="1"></svg>';
    },
  },
}));
// §5「toggleTask が null なら、変えずに status で知らせる」を起こすため、null を返せるようにする（ふだんは本物）
vi.mock('../src/core/tasks', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/core/tasks')>();
  return {
    ...real,
    toggleTask: (source: string, index: number, checked: boolean): string | null => {
      h.toggleCalls.push([source, index, checked]);
      return h.toggleFails ? null : real.toggleTask(source, index, checked);
    },
  };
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
  // 外での変更を 2 秒ごとに調べる setInterval は、時間では動かさない（tests/tabs-wiring.test.ts と同じ）
  h.intervals = [];
  vi.stubGlobal('setInterval', (handler: () => void) => {
    h.intervals.push(handler);
    return h.intervals.length;
  });
  vi.stubGlobal('clearInterval', () => {});
  h.files.clear();
  h.writes = [];
  h.titles = [];
  h.openFiles = null;
  h.notified = [];
  h.toggleFails = false;
  h.toggleCalls = [];
  h.mermaidRuns = 0;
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
const hidden = (el: HTMLElement): boolean => el.hidden === true;
const labels = (): string[] => all('#tab-bar .tab-label').map((l) => (l.textContent ?? '').trim());
const labelOf = (name: string): string => {
  const found = labels().find((l) => l.includes(name));
  if (found === undefined) throw new Error(`${name} のタブが無い`);
  return found;
};
const h1 = (): string => document.querySelector('#preview h1')?.textContent ?? '';
const title = (): string => h.titles.at(-1) ?? '';
const status = (): string => ($('.status').textContent ?? '').trim();
const pressed = (): string | null => $('#toggle-mode').getAttribute('aria-pressed');
const editorPane = (): HTMLElement => $('#editor');
const boxes = (): HTMLInputElement[] => all<HTMLInputElement>('#preview input[type="checkbox"]');
const states = (): boolean[] => boxes().map((b) => b.checked);

const key = (init: KeyboardEventInit): void => {
  window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
};
const view = (): EditorView => {
  const dom = editorPane().querySelector<HTMLElement>('.cm-editor');
  if (dom === null) throw new Error('.cm-editor が無い');
  const v = EditorView.findFromDOM(dom);
  if (v === null) throw new Error('EditorView が無い');
  return v;
};
const editorText = (): string => view().state.doc.toString();
const pressUndo = (): void => {
  view().contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
};
/** Tab で移って Space で変えたとき: checked が変わって change だけが届く */
const pressSpace = (input: HTMLInputElement): void => {
  input.focus();
  input.checked = !input.checked;
  input.dispatchEvent(new Event('change', { bubbles: true }));
};

const until = async (f: () => boolean, what: string): Promise<void> => {
  await vi.waitFor(
    () => {
      if (!f()) throw new Error(`待っても成り立たない: ${what}`);
    },
    { timeout: 3000, interval: 5 },
  );
};
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0));
};

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const BOM = [0xef, 0xbb, 0xbf];
const withBom = (s: string): Uint8Array => new Uint8Array([...BOM, ...enc(s)]);

const start = async (files: Record<string, Uint8Array | string>): Promise<void> => {
  for (const [p, content] of Object.entries(files)) h.files.set(p, typeof content === 'string' ? enc(content) : content);
  await import('../src/main');
  await until(() => h.openFiles !== null, 'onOpenFiles を登録する');
};
const launch = async (paths: string[], lastHeading: string): Promise<void> => {
  h.openFiles!(paths);
  await until(() => h1() === lastHeading, `${lastHeading} を出す`);
  await settle();
};
const enabled = (): boolean => boxes().length > 0 && boxes().every((b) => !b.disabled);
const toggleModeKey = (): void => key({ key: 'e', ctrlKey: true });
const toEditMode = async (): Promise<void> => {
  toggleModeKey();
  await until(() => pressed() === 'true' && !hidden(editorPane()) && editorPane().querySelector('.cm-editor') !== null, '編集モードにする');
};
const toViewMode = async (): Promise<void> => {
  toggleModeKey();
  await until(() => pressed() === 'false' && hidden(editorPane()), '閲覧モードにする');
  await settle();
};
const save = async (): Promise<void> => {
  const before = h.writes.length;
  key({ key: 's', ctrlKey: true });
  await until(() => h.writes.length > before, '保存する');
  await settle();
};

// CRLF・BOM のファイル。2 番目（入れ子）のチェックボックスの「[ ]」の空白は、本文の何バイト目か
const TASKS_CRLF = '# やること\r\n\r\n- [ ] 買い物\r\n  - [ ] 牛乳\r\n1. [x] 済み\r\n';
const OTHER = '# べつ\n';

describe('うまくいく場合（§6 T05・H8）', () => {
  it('押した 1 つだけが変わり、題名とタブに ● が付く。保存すると、その 1 文字だけが変わったファイルになる（CRLF・BOM も元のまま）', async () => {
    await start({ '/d/tasks.md': withBom(TASKS_CRLF), '/d/other.md': OTHER });
    await launch(['/d/other.md', '/d/tasks.md'], 'やること');
    await until(enabled, 'チェックボックスが押せる');
    expect(states()).toEqual([false, false, true]);
    expect(title().startsWith('● ')).toBe(false);

    const target = boxes()[1]!;
    target.click();
    await until(() => title().startsWith('● '), '題名に ● が付く');
    expect(labelOf('tasks.md').startsWith('● ')).toBe(true);
    expect(labelOf('other.md').startsWith('● ')).toBe(false);
    expect(states()).toEqual([false, true, true]);
    // 描き直さない（同じ要素のまま）
    expect(boxes()[1]).toBe(target);
    // ファイルには、保存するまで書かない（H8）
    expect(h.writes).toEqual([]);

    await save();
    const expected = withBom(TASKS_CRLF.replace('  - [ ] 牛乳', '  - [x] 牛乳'));
    expect(h.writes).toHaveLength(1);
    expect(h.writes[0]![0]).toBe('/d/tasks.md');
    expect([...h.writes[0]![1]]).toEqual([...expected]);
    await until(() => !title().startsWith('● '), '保存したら ● が消える');
    expect(labelOf('tasks.md').startsWith('● ')).toBe(false);
  });

  it('外すときも同じ（[x] → [ ]）。BOM の無い LF のファイルは、LF のまま', async () => {
    await start({ '/d/a.md': '# あ\n\n- [x] 一\n- [ ] 二\n' });
    await launch(['/d/a.md'], 'あ');
    await until(enabled, 'チェックボックスが押せる');
    boxes()[0]!.click();
    await until(() => title().startsWith('● '), '題名に ● が付く');
    await save();
    expect(new TextDecoder().decode(h.writes[0]![1])).toBe('# あ\n\n- [ ] 一\n- [ ] 二\n');
    expect(h.writes[0]![1][0]).not.toBe(0xef);
  });

  it('Tab で移って Space で変えても（change）、同じように未保存になる', async () => {
    await start({ '/d/a.md': '# あ\n\n- [ ] 一\n' });
    await launch(['/d/a.md'], 'あ');
    await until(enabled, 'チェックボックスが押せる');
    pressSpace(boxes()[0]!);
    await until(() => title().startsWith('● '), '題名に ● が付く');
    expect(states()).toEqual([true]);
    await save();
    expect(new TextDecoder().decode(h.writes[0]![1])).toBe('# あ\n\n- [x] 一\n');
  });

  it('図のある文書で押しても、図を描き直さず、プレビューの中身も作り直さない', async () => {
    await start({ '/d/a.md': '# あ\n\n```mermaid\ngraph TD; A-->B\n```\n\n- [ ] 一\n- [ ] 二\n' });
    await launch(['/d/a.md'], 'あ');
    await until(() => h.mermaidRuns === 1 && document.querySelector('#preview svg[data-drawn]') !== null, '図を描く');
    await until(enabled, 'チェックボックスが押せる');
    const before = [...$('#preview').querySelectorAll('*')];
    boxes()[1]!.click();
    await until(() => title().startsWith('● '), '題名に ● が付く');
    await settle();
    expect(h.mermaidRuns).toBe(1);
    expect([...$('#preview').querySelectorAll('*')]).toEqual(before);
    expect(states()).toEqual([false, true]);
  });

  it('エディタを一度開いた後に閲覧モードで付け外ししても、エディタの中身と食い違わない。Ctrl+Z で戻すと ● も消える', async () => {
    await start({ '/d/a.md': '# あ\n\n- [ ] 一\n- [ ] 二\n' });
    await launch(['/d/a.md'], 'あ');
    await toEditMode();
    await toViewMode();
    await until(enabled, 'チェックボックスが押せる');
    boxes()[1]!.click();
    await until(() => title().startsWith('● '), '題名に ● が付く');
    expect(editorText()).toBe('# あ\n\n- [ ] 一\n- [x] 二\n');

    await toEditMode();
    expect(editorText()).toBe('# あ\n\n- [ ] 一\n- [x] 二\n');
    pressUndo();
    expect(editorText()).toBe('# あ\n\n- [ ] 一\n- [ ] 二\n');
    await until(() => !title().startsWith('● '), '元に戻したら ● が消える');
  });

  it('エディタを読み込む前に付け外ししてから編集モードにすると、同じところが [x] になっている', async () => {
    await start({ '/d/a.md': '# あ\n\n- [ ] 一\n  - [ ] 二\n' });
    await launch(['/d/a.md'], 'あ');
    await until(enabled, 'チェックボックスが押せる');
    boxes()[1]!.click();
    await until(() => title().startsWith('● '), '題名に ● が付く');
    await toEditMode();
    expect(editorText()).toBe('# あ\n\n- [ ] 一\n  - [x] 二\n');
  });

  it('付け外ししたタブから別のタブへ移って戻っても、付けた状態と ● が残る', async () => {
    await start({ '/d/a.md': '# あ\n\n- [ ] 一\n', '/d/b.md': '# い\n' });
    await launch(['/d/a.md', '/d/b.md'], 'い');
    key({ key: 'Tab', ctrlKey: true, shiftKey: true });
    await until(() => h1() === 'あ', 'あ に戻る');
    await until(enabled, 'チェックボックスが押せる');
    boxes()[0]!.click();
    await until(() => labelOf('a.md').startsWith('● '), 'タブに ● が付く');
    key({ key: 'Tab', ctrlKey: true });
    await until(() => h1() === 'い', 'い に移る');
    key({ key: 'Tab', ctrlKey: true, shiftKey: true });
    await until(() => h1() === 'あ', 'あ に戻る');
    await settle();
    expect(states()).toEqual([true]);
    expect(enabled()).toBe(true);
    expect(labelOf('a.md').startsWith('● ')).toBe(true);
  });

  it('続けて 2 つ押すと、2 つとも変わる（2 文字だけ違うファイルになる）', async () => {
    await start({ '/d/a.md': '# あ\n\n- [ ] 一\n- [ ] 二\n- [ ] 三\n' });
    await launch(['/d/a.md'], 'あ');
    await until(enabled, 'チェックボックスが押せる');
    boxes()[2]!.click();
    boxes()[0]!.click();
    await until(() => title().startsWith('● '), '題名に ● が付く');
    await save();
    expect(new TextDecoder().decode(h.writes[0]![1])).toBe('# あ\n\n- [x] 一\n- [ ] 二\n- [x] 三\n');
  });
});

describe('うまくいかない場合（§6 T05）', () => {
  it('位置を確かめられない（toggleTask が null）ときは、変えずに知らせ、見た目も元に戻る', async () => {
    await start({ '/d/a.md': '# あ\n\n- [ ] 一\n- [x] 二\n' });
    await launch(['/d/a.md'], 'あ');
    await until(enabled, 'チェックボックスが押せる');
    expect(status()).toBe('');
    h.toggleFails = true;
    boxes()[0]!.click();
    boxes()[1]!.click();
    await settle();
    expect(h.toggleCalls.map(([, i, c]) => [i, c])).toEqual([
      [0, true],
      [1, false],
    ]);
    expect(h.toggleCalls[0]![0]).toBe('# あ\n\n- [ ] 一\n- [x] 二\n');
    expect(states()).toEqual([false, true]);
    expect(status()).not.toBe('');
    expect(title().startsWith('● ')).toBe(false);
    expect(labels().some((l) => l.startsWith('● '))).toBe(false);
    expect(h.writes).toEqual([]);

    // 失敗の後も、確かめられれば変えられる
    h.toggleFails = false;
    boxes()[0]!.click();
    await until(() => title().startsWith('● '), '題名に ● が付く');
    expect(states()).toEqual([true, true]);
  });

  it('編集モードでは押せない。閲覧モードに戻すと押せる', async () => {
    await start({ '/d/a.md': '# あ\n\n- [ ] 一\n' });
    await launch(['/d/a.md'], 'あ');
    await until(enabled, 'チェックボックスが押せる');
    await toEditMode();
    await until(() => boxes().every((b) => b.disabled), '押せなくなる');
    boxes()[0]!.click();
    pressSpace(boxes()[0]!);
    await settle();
    expect(h.toggleCalls).toEqual([]);
    expect(editorText()).toBe('# あ\n\n- [ ] 一\n');
    expect(title().startsWith('● ')).toBe(false);

    await toViewMode();
    await until(enabled, 'もう一度押せる');
  });

  it('モードはタブごと: 編集モードのタブでは押せず、閲覧モードのタブに移ると押せる', async () => {
    await start({ '/d/a.md': '# あ\n\n- [ ] 一\n', '/d/b.md': '# い\n\n- [ ] 二\n' });
    await launch(['/d/a.md', '/d/b.md'], 'い');
    await toEditMode();
    await until(() => boxes().every((b) => b.disabled), 'い は押せない');
    key({ key: 'Tab', ctrlKey: true, shiftKey: true });
    await until(() => h1() === 'あ', 'あ に移る');
    await until(enabled, 'あ は押せる');
    key({ key: 'Tab', ctrlKey: true });
    await until(() => h1() === 'い', 'い に戻る');
    await until(() => boxes().length === 1 && boxes()[0]!.disabled, 'い は押せないまま');
  });

  it('文書に書かれた <input> は押せない', async () => {
    await start({ '/d/a.md': '# あ\n\n<input type="checkbox">\n\n- [ ] 一\n' });
    await launch(['/d/a.md'], 'あ');
    await until(() => boxes().length === 2 && !boxes()[1]!.disabled, '本物は押せる');
    const docInput = boxes()[0]!;
    expect(docInput.disabled).toBe(true);
    docInput.click();
    pressSpace(docInput);
    await settle();
    expect(h.toggleCalls).toEqual([]);
    expect(title().startsWith('● ')).toBe(false);
  });
});
