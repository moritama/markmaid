import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mode } from '../src/core/state';
import { createWorkspace, type CreateEditor, type EditorHandle } from '../src/ui/workspace';
import { rulesFor, stripCssComments } from './helpers/css-rules';

// 指示書 §3.4 の T08 の 3 項目と §6 T08 の受け入れ条件を確かめる。
// - 図を描き終えるのを待たない。スクロールの位置は update を呼んだ直後に合わせ、描き終わったら、動いていなければもう一度合わせる
// - 待つ間に動かした位置は戻さず、離れてもそのタブの位置として覚える
// - 編集モードのタブでは図を待たずにエディタを出す。待つ間に setMode('view') なら、描き終わってもエディタを出さない
// - .preview-pane に overflow-anchor: none
//
// 偽のプレビューは、本物（src/ui/preview.ts）と同じく update を呼んだときに本文がすぐ入り、図は後から入る。
// 描き終わりは finish() で手で決める。偽のスクロールの要素は、ブラウザと同じく、届かない値を届く最大の位置に収める
// （CSSOM View「scroll an element」。設計メモ「外部の事実」）。届く最大の位置は、本文だけのとき body、図を描いた後は full。

/** 文書ごとの、届く最大の scrollTop */
interface Doc {
  /** 本文だけが入った（図がまだ無い）とき */
  body: number;
  /** 図を描き終えた後 */
  full: number;
}

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
const deferred = <T>(): Deferred<T> => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

interface Draw {
  source: string;
  finished: boolean;
  finish(): void;
}

interface FakeEditor {
  text: string;
  focusCount: number;
}

interface Options {
  /** エディタの作り方を返す（失敗させる・待たせる）。無ければすぐ返す */
  loadEditor?: (create: CreateEditor) => Promise<CreateEditor>;
}

let panes: HTMLElement[] = [];

const setup = (docs: Record<string, Doc>, opts: Options = {}) => {
  const pane = document.createElement('section');
  document.body.append(pane);
  panes.push(pane);

  // ブラウザと同じく、scrollTop は 0〜maxTop に収まる。中身が短くなれば、今の位置も収まる
  let maxTop = 0;
  let top = 0;
  const scroller = document.createElement('div');
  Object.defineProperty(scroller, 'scrollTop', {
    configurable: true,
    get: (): number => top,
    set: (v: number): void => {
      top = Math.min(Math.max(0, v), maxTop);
    },
  });
  const setMax = (m: number): void => {
    maxTop = m;
    top = Math.min(top, maxTop);
  };

  const draws: Draw[] = [];
  const update = vi.fn((source: string): Promise<void> => {
    const doc = docs[source];
    if (doc === undefined) throw new Error(`docs に無い文書: ${source}`);
    // 本文はすぐ入る
    setMax(doc.body);
    const d = deferred<void>();
    const index = draws.length;
    const draw: Draw = {
      source,
      finished: false,
      finish: () => {
        if (draw.finished) return;
        draw.finished = true;
        // 本物のプレビューは、新しい update があれば古い図を描かない。最後の update の図だけが文書を伸ばす
        if (index === draws.length - 1) setMax(doc.full);
        d.resolve();
      },
    };
    draws.push(draw);
    return d.promise;
  });

  const editors: FakeEditor[] = [];
  const create: CreateEditor = (_parent, text): EditorHandle => {
    const e: FakeEditor = { text, focusCount: 0 };
    editors.push(e);
    return {
      setText: (t) => {
        e.text = t;
      },
      focus: () => {
        e.focusCount += 1;
      },
      show: (_id: number, t: string) => {
        e.text = t;
      },
      forget: () => {},
    };
  };
  const loadEditor = vi.fn(async (): Promise<CreateEditor> => (opts.loadEditor ? opts.loadEditor(create) : create));
  const ws = createWorkspace(pane, { preview: { update }, loadEditor, onEdit: () => {}, scroller });

  /** 最後の update の描き終わり */
  const finishLast = (): void => {
    const last = draws.at(-1);
    if (last === undefined) throw new Error('update がまだ呼ばれていない');
    last.finish();
  };
  /** まだ描き終えていないものを、すべて描き終える（reverse なら新しい順） */
  const finishAll = (reverse = false): void => {
    const rest = draws.filter((d) => !d.finished);
    for (const d of reverse ? rest.reverse() : rest) d.finish();
  };
  /** タブを出して、描き終えるまで待つ */
  const shown = async (id: number, source: string, mode: Mode = 'view'): Promise<void> => {
    const p = ws.showTab(id, source, mode);
    await settle();
    finishLast();
    await p;
  };

  return { ws, pane, scroller, update, draws, editors, loadEditor, finishLast, finishAll, shown };
};

/**
 * 待っている処理（エディタの読み込みなど）を流す。描き終わりは finish() でしか来ないので、図は描き終わらない
 */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  for (const p of panes) p.remove();
  panes = [];
});

// 文書の高さ（届く最大の scrollTop）
const LONG: Doc = { body: 5000, full: 5000 }; // 図が無い長い文書
const DIAGRAM: Doc = { body: 5000, full: 6000 }; // 図がある長い文書（本文だけでも長い）
const SHORT_BODY: Doc = { body: 800, full: 3000 }; // 図があり、図が入るまでは短い文書
const OTHER: Doc = { body: 5000, full: 5000 };
const TINY: Doc = { body: 200, full: 200 }; // 図が無い短い文書（長い文書の位置まで届かない）

const modes: Mode[] = ['view', 'edit'];

describe('うまくいく場合: 図を描き終える前から、そのタブの位置で見える（§3.4 T08、§6 T08）', () => {
  it.each(modes)('初めて見るタブ（%s モード）は、図を描き終える前から先頭', async (mode) => {
    const s = setup({ long: LONG, diagram: DIAGRAM });
    await s.shown(1, 'long');
    // 長い文書の下の方を見ている
    s.scroller.scrollTop = 4000;
    const p = s.ws.showTab(2, 'diagram', mode);
    await settle();
    // 図はまだ。本文だけでも 4000 まで届くので、合わせなければ 4000 のまま見える
    expect(s.draws.at(-1)!.finished).toBe(false);
    expect(s.scroller.scrollTop).toBe(0);
    s.finishLast();
    await p;
    expect(s.scroller.scrollTop).toBe(0);
  });

  it.each(modes)('戻ったタブ（%s モード）は、図を描き終える前から前の位置', async (mode) => {
    const s = setup({ diagram: DIAGRAM, other: OTHER });
    await s.shown(1, 'diagram');
    s.scroller.scrollTop = 2000;
    await s.shown(2, 'other');
    s.scroller.scrollTop = 100;
    const p = s.ws.showTab(1, 'diagram', mode);
    await settle();
    expect(s.draws.at(-1)!.finished).toBe(false);
    expect(s.scroller.scrollTop).toBe(2000);
    s.finishLast();
    await p;
    expect(s.scroller.scrollTop).toBe(2000);
  });

  // テストレビューの指摘で追加。離れるタブの位置は update の前に読み、新しいタブの位置は update の後に合わせる（設計メモ「仕様の解釈」）。
  // 短い文書（届く最大 200）と長い文書の間を往復する。
  // - 離れる位置を update の後に読むと、短い文書の高さで 200 に収められた値を覚えてしまう
  // - 戻る位置を update の前に合わせると、前の短い文書の高さで 200 に収められ、描き終わる前に 2000 にならない
  it.each(modes)('長い文書と短い文書を往復しても（%s モード）、図を描き終える前から前の位置（update の前に読み、後に合わせる）', async (mode) => {
    const s = setup({ diagram: DIAGRAM, tiny: TINY });
    await s.shown(1, 'diagram', mode);
    s.scroller.scrollTop = 2000;
    await s.shown(2, 'tiny', mode);
    expect(s.scroller.scrollTop).toBe(0);
    s.scroller.scrollTop = 150;
    for (let round = 0; round < 2; round += 1) {
      // 短い文書 → 長い文書
      const toLong = s.ws.showTab(1, 'diagram', mode);
      await settle();
      expect(s.draws.at(-1)!.finished).toBe(false);
      expect(s.scroller.scrollTop).toBe(2000);
      s.finishLast();
      await toLong;
      expect(s.scroller.scrollTop).toBe(2000);
      // 長い文書 → 短い文書
      const toShort = s.ws.showTab(2, 'tiny', mode);
      await settle();
      expect(s.draws.at(-1)!.finished).toBe(false);
      expect(s.scroller.scrollTop).toBe(150);
      s.finishLast();
      await toShort;
      expect(s.scroller.scrollTop).toBe(150);
    }
  });

  it('本文だけでは届かない位置は、描き終わったら（動かしていなければ）合わせ直す', async () => {
    const s = setup({ grow: SHORT_BODY, other: OTHER });
    await s.shown(1, 'grow');
    s.scroller.scrollTop = 2000;
    await s.shown(2, 'other');
    const p = s.ws.showTab(1, 'grow', 'view');
    await settle();
    // 本文だけでは min(2000, 800) = 800 までしか届かない
    expect(s.scroller.scrollTop).toBe(800);
    s.finishLast();
    await p;
    // 図が入って 3000 まで届くので、覚えていた 2000 に合わせ直す
    expect(s.scroller.scrollTop).toBe(2000);
  });

  it('同じタブを出し直しても（外での変更で読み直したときなど）、位置はそのまま', async () => {
    const s = setup({ v1: DIAGRAM, v2: DIAGRAM });
    await s.shown(1, 'v1');
    s.scroller.scrollTop = 1500;
    const p = s.ws.showTab(1, 'v2', 'view');
    await settle();
    expect(s.scroller.scrollTop).toBe(1500);
    s.finishLast();
    await p;
    expect(s.scroller.scrollTop).toBe(1500);
  });

  it('編集モードのタブでは、図を描き終える前にエディタを出す（そのタブの文字で、フォーカスする）', async () => {
    const s = setup({ a: DIAGRAM, b: OTHER });
    const p = s.ws.showTab(1, 'a', 'edit');
    await settle();
    expect(s.draws.at(-1)!.finished).toBe(false);
    expect(s.pane.hidden).toBe(false);
    expect(s.editors).toHaveLength(1);
    expect(s.editors[0]!.text).toBe('a');
    expect(s.editors[0]!.focusCount).toBeGreaterThan(0);
    s.finishLast();
    await p;
    expect(s.pane.hidden).toBe(false);
  });

  it('エディタを読み込んだ後に、閲覧モードのタブから編集モードのタブへ移っても、図を待たずにエディタを出す', async () => {
    const s = setup({ a: DIAGRAM, b: OTHER });
    await s.shown(1, 'a', 'edit');
    await s.shown(2, 'b', 'view');
    expect(s.pane.hidden).toBe(true);
    const p = s.ws.showTab(1, 'a', 'edit');
    await settle();
    expect(s.draws.at(-1)!.finished).toBe(false);
    expect(s.pane.hidden).toBe(false);
    expect(s.editors).toHaveLength(1);
    expect(s.editors[0]!.text).toBe('a');
    s.finishLast();
    await p;
    expect(s.pane.hidden).toBe(false);
  });
});

describe('うまくいかない場合: 待つ間に動かした位置（§3.4「待つ間に動かした位置は戻さず、そのまま離れても、そのタブの位置として覚える」）', () => {
  it('描き終わりで、待つ間に動かした位置を戻さない。後で戻ってきたときも、その位置', async () => {
    const s = setup({ grow: SHORT_BODY, other: OTHER });
    await s.shown(1, 'grow');
    s.scroller.scrollTop = 2000;
    await s.shown(2, 'other');
    const p = s.ws.showTab(1, 'grow', 'view');
    await settle();
    expect(s.scroller.scrollTop).toBe(800);
    // 待つ間に利用者が動かす
    s.scroller.scrollTop = 300;
    s.finishLast();
    await p;
    expect(s.scroller.scrollTop).toBe(300);
    await s.shown(2, 'other');
    const back = s.ws.showTab(1, 'grow', 'view');
    await settle();
    expect(s.scroller.scrollTop).toBe(300);
    s.finishLast();
    await back;
    expect(s.scroller.scrollTop).toBe(300);
  });

  it('待つ間に動かして、描き終える前に離れても、動かした位置をそのタブの位置として覚える', async () => {
    const s = setup({ grow: SHORT_BODY, other: OTHER });
    await s.shown(1, 'grow');
    s.scroller.scrollTop = 2000;
    await s.shown(2, 'other');
    void s.ws.showTab(1, 'grow', 'view');
    await settle();
    s.scroller.scrollTop = 300;
    // 描き終える前に離れる
    void s.ws.showTab(2, 'other', 'view');
    await settle();
    s.finishAll();
    await settle();
    const back = s.ws.showTab(1, 'grow', 'view');
    await settle();
    expect(s.scroller.scrollTop).toBe(300);
    s.finishLast();
    await back;
    expect(s.scroller.scrollTop).toBe(300);
  });

  it('描き終える前に離れても、動かしていなければ、前に覚えた位置を失わない（届かずに小さい値になっていても）', async () => {
    const s = setup({ grow: SHORT_BODY, other: OTHER });
    await s.shown(1, 'grow');
    s.scroller.scrollTop = 2000;
    await s.shown(2, 'other');
    void s.ws.showTab(1, 'grow', 'view');
    await settle();
    // 図が無い間は min(2000, 800) = 800 までしか届かない
    expect(s.scroller.scrollTop).toBe(800);
    // 動かさずに、描き終える前に離れる
    void s.ws.showTab(2, 'other', 'view');
    await settle();
    s.finishAll();
    await settle();
    const back = s.ws.showTab(1, 'grow', 'view');
    await settle();
    s.finishLast();
    await back;
    // 800 ではなく、前に覚えた 2000
    expect(s.scroller.scrollTop).toBe(2000);
  });
});

describe('うまくいかない場合: 待つ間に別のタブへ移ったら、古い showTab は位置もエディタも変えない（§6 T08）', () => {
  it.each([
    ['古い方が先に描き終わる', false],
    ['新しい方が先に描き終わる', true],
  ] as const)('位置: %s', async (_name, reverse) => {
    const s = setup({ grow: SHORT_BODY, other: OTHER });
    await s.shown(1, 'grow');
    s.scroller.scrollTop = 2000;
    await s.shown(2, 'other');
    s.scroller.scrollTop = 50;
    const old = s.ws.showTab(1, 'grow', 'view');
    await settle();
    const now = s.ws.showTab(2, 'other', 'view');
    await settle();
    expect(s.scroller.scrollTop).toBe(50);
    // 利用者がタブ 2 で動かす
    s.scroller.scrollTop = 70;
    s.finishAll(reverse);
    await Promise.all([old, now]);
    await settle();
    expect(s.scroller.scrollTop).toBe(70);
  });

  it.each([
    ['古い方が先に描き終わる', false],
    ['新しい方が先に描き終わる', true],
  ] as const)('エディタ: 編集モードのタブから閲覧モードのタブへ移ると、%s場合も、エディタを出さない', async (_name, reverse) => {
    const s = setup({ a: DIAGRAM, b: OTHER });
    const old = s.ws.showTab(1, 'a', 'edit');
    await settle();
    expect(s.pane.hidden).toBe(false);
    const focused = s.editors[0]!.focusCount;
    const now = s.ws.showTab(2, 'b', 'view');
    await settle();
    expect(s.pane.hidden).toBe(true);
    s.finishAll(reverse);
    await Promise.all([old, now]);
    await settle();
    expect(s.pane.hidden).toBe(true);
    expect(s.editors).toHaveLength(1);
    expect(s.editors[0]!.text).toBe('b');
    expect(s.editors[0]!.focusCount).toBe(focused);
  });

  it('3 つのタブを、描き終える前に続けて切り替え、新しい順に描き終わっても、最後のタブの位置。ほかのタブの覚えた位置も変わらない', async () => {
    const s = setup({ one: SHORT_BODY, two: OTHER, three: LONG });
    await s.shown(1, 'one');
    s.scroller.scrollTop = 2000;
    await s.shown(2, 'two');
    s.scroller.scrollTop = 400;
    const calls = [s.ws.showTab(1, 'one', 'view'), s.ws.showTab(2, 'two', 'view'), s.ws.showTab(3, 'three', 'view')];
    await settle();
    expect(s.scroller.scrollTop).toBe(0);
    s.finishAll(true);
    await Promise.all(calls);
    await settle();
    expect(s.scroller.scrollTop).toBe(0);
    await s.shown(2, 'two');
    expect(s.scroller.scrollTop).toBe(400);
    await s.shown(1, 'one');
    expect(s.scroller.scrollTop).toBe(2000);
  });
});

describe('うまくいかない場合: 待つ間に閲覧モードへ変えたら、描き終わってもエディタを出さない（§3.4 T08）', () => {
  it('エディタが出た後、描き終える前に setMode("view") を呼ぶと、描き終わってもエディタは隠れたまま', async () => {
    const s = setup({ a: DIAGRAM });
    const p = s.ws.showTab(1, 'a', 'edit');
    await settle();
    await s.ws.setMode('view');
    expect(s.pane.hidden).toBe(true);
    const focused = s.editors[0]?.focusCount ?? 0;
    s.finishLast();
    await p;
    await settle();
    expect(s.pane.hidden).toBe(true);
    expect(s.editors[0]?.focusCount ?? 0).toBe(focused);
  });

  it.each([
    ['エディタの読み込みが先に終わる', 'editor-first'],
    ['図が先に描き終わる', 'draw-first'],
  ] as const)('エディタの読み込みを待つ間に setMode("view") を呼ぶと、%s場合も、エディタを出さない', async (_name, order) => {
    const gate = deferred<void>();
    const s = setup(
      { a: DIAGRAM },
      {
        loadEditor: async (create) => {
          await gate.promise;
          return create;
        },
      },
    );
    const p = s.ws.showTab(1, 'a', 'edit');
    await settle();
    await s.ws.setMode('view');
    if (order === 'editor-first') {
      gate.resolve();
      await settle();
      s.finishLast();
    } else {
      s.finishLast();
      await settle();
      gate.resolve();
    }
    await p;
    await settle();
    expect(s.pane.hidden).toBe(true);
    for (const e of s.editors) expect(e.focusCount).toBe(0);
  });
});

describe('うまくいかない場合: エディタを読み込めなければ、今までどおり失敗を返す（§6 T08）', () => {
  it('図を描き終える前に読み込みが失敗したら、showTab は描き終わりを待たずに失敗を返し、エディタを出さない。位置は合わせてある', async () => {
    const s = setup(
      { long: LONG, a: DIAGRAM },
      {
        loadEditor: async () => {
          throw new Error('読み込めない');
        },
      },
    );
    await s.shown(1, 'long');
    s.scroller.scrollTop = 4000;
    const p = s.ws.showTab(2, 'a', 'edit');
    let result: string | null = null;
    p.then(
      () => {
        result = 'ok';
      },
      (e: unknown) => {
        result = e instanceof Error ? e.message : String(e);
      },
    );
    await settle();
    // 図はまだ描き終わっていない。エディタは図を待たずに出す（§3.4）ので、その失敗も図を待たずに返る
    expect(s.draws.at(-1)!.finished).toBe(false);
    expect(result).toBe('読み込めない');
    expect(s.scroller.scrollTop).toBe(0);
    expect(s.pane.hidden).toBe(true);
    s.finishLast();
    await settle();
    expect(s.pane.hidden).toBe(true);
    expect(s.editors).toHaveLength(0);
    expect(s.scroller.scrollTop).toBe(0);
  });

  it('図を描き終えた後に読み込みが失敗しても、showTab は失敗を返し、エディタを出さない（終わる順番が逆）', async () => {
    const gate = deferred<void>();
    const s = setup(
      { a: DIAGRAM },
      {
        loadEditor: async () => {
          await gate.promise;
          throw new Error('読み込めない');
        },
      },
    );
    const p = s.ws.showTab(1, 'a', 'edit');
    const result = p.then(
      () => 'ok',
      (e: unknown) => (e instanceof Error ? e.message : String(e)),
    );
    await settle();
    s.finishLast();
    await settle();
    gate.resolve();
    expect(await result).toBe('読み込めない');
    expect(s.pane.hidden).toBe(true);
  });

  it('読み込みに失敗した後も、次の切り替えで読み込み直せる', async () => {
    let fail = true;
    const s = setup(
      { a: DIAGRAM, b: OTHER },
      {
        loadEditor: async (create) => {
          if (fail) throw new Error('読み込めない');
          return create;
        },
      },
    );
    const first = s.ws.showTab(1, 'a', 'edit');
    const firstResult = first.then(
      () => 'ok',
      () => 'failed',
    );
    await settle();
    s.finishLast();
    expect(await firstResult).toBe('failed');
    fail = false;
    const second = s.ws.showTab(2, 'b', 'edit');
    await settle();
    expect(s.pane.hidden).toBe(false);
    s.finishLast();
    await second;
    expect(s.loadEditor).toHaveBeenCalledTimes(2);
  });
});

describe('style.css（§3.4 T08「.preview-pane に overflow-anchor: none」）', () => {
  it('.preview-pane の規則に overflow-anchor: none がある', () => {
    const css = stripCssComments(fs.readFileSync(path.join(process.cwd(), 'src', 'ui', 'style.css'), 'utf-8'));
    // セレクタの並びのどれかが、ちょうど .preview-pane（子孫や別のクラスの付いたものは数えない）
    const rules = rulesFor(css, (selectors) => selectors.split(',').some((s) => s.trim() === '.preview-pane'));
    expect(rules).toMatch(/(^|[;\s{])overflow-anchor\s*:\s*none\s*(;|$|!)/);
  });
});
