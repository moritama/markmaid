import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkspace, type CreateEditor } from '../src/ui/workspace';

// 指示書 §5.2「interface Workspace { scrollPreviewTo(top: number): void }」と「押したとき」の T04 の分:
// 閲覧モードでは scrollTop = top。図の描き終わりを待っている間に動かしても、後から前の位置へ戻されない。
// 末尾に近い見出しは、動ける所まで。
// 編集モードでの両方の画面の合わせ方は T05 なので、ここでは確かめない。
//
// 偽のプレビューは、本物（src/ui/preview.ts）と同じく update を呼んだときに本文がすぐ入り、図は後から入る
// （tests/workspace-scroll-draw.test.ts と同じ考え方）。描き終わりは finish() で手で決める。
// 偽のスクロールの要素は、ブラウザと同じく、届かない値を届く最大の位置に収める。

interface Doc {
  /** 本文だけが入った（図がまだ無い）ときの、届く最大の scrollTop */
  body: number;
  /** 図を描き終えた後の、届く最大の scrollTop */
  full: number;
}

const panes: HTMLElement[] = [];

const setup = (docs: Record<string, Doc>, withScroller = true) => {
  const pane = document.createElement('section');
  document.body.append(pane);
  panes.push(pane);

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

  const finishers: (() => void)[] = [];
  const update = vi.fn((source: string): Promise<void> => {
    const doc = docs[source];
    if (doc === undefined) throw new Error(`docs に無い文書: ${source}`);
    setMax(doc.body);
    const index = finishers.length;
    return new Promise<void>((resolve) => {
      finishers.push(() => {
        // 新しい update があれば、古い図は文書を伸ばさない
        if (index === finishers.length - 1) setMax(doc.full);
        resolve();
      });
    });
  });
  const create: CreateEditor = () => ({ setText: () => {}, focus: () => {} });
  const ws = createWorkspace(pane, {
    preview: { update },
    loadEditor: async () => create,
    onEdit: () => {},
    ...(withScroller ? { scroller } : {}),
  });
  /** 最後の update の描き終わり */
  const finishLast = async (): Promise<void> => {
    finishers[finishers.length - 1]?.();
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  };
  return { ws, scroller, finishLast };
};

afterEach(() => {
  for (const p of panes.splice(0)) p.remove();
});

describe('scrollPreviewTo（§5.2、閲覧モード）', () => {
  it('描き終わった文書で、表示画面の scrollTop を top にする', async () => {
    const { ws, scroller, finishLast } = setup({ A: { body: 2000, full: 2000 } });
    const shown = ws.showTab(1, 'A', 'view');
    await finishLast();
    await shown;
    ws.scrollPreviewTo(700);
    expect(scroller.scrollTop).toBe(700);
    ws.scrollPreviewTo(0);
    expect(scroller.scrollTop).toBe(0);
    ws.scrollPreviewTo(1500);
    expect(scroller.scrollTop).toBe(1500);
  });

  it('末尾に近い見出し（届く最大より下）は、動ける所まで動く', async () => {
    const { ws, scroller, finishLast } = setup({ A: { body: 1200, full: 1200 } });
    const shown = ws.showTab(1, 'A', 'view');
    await finishLast();
    await shown;
    ws.scrollPreviewTo(5000);
    expect(scroller.scrollTop).toBe(1200);
  });

  it('図を待っている間に動かしても、描き終わった後に前の位置へ戻されない（待つ前の位置と同じ所へ動かした場合も）', async () => {
    // A を 1500 まで読んでから B へ移り、A に戻る。A の本文だけのときは 300 までしか届かないので、
    // 戻った直後の scrollTop は 300（覚えた 1500 は、描き終わったら合わせ直す目標）。
    // そこで見出しを押して 300 へ動かす（今の位置と同じ値）。描き終わっても 1500 へ戻されてはいけない。
    const { ws, scroller, finishLast } = setup({ A: { body: 300, full: 3000 }, B: { body: 100, full: 100 } });
    let p = ws.showTab(1, 'A', 'view');
    await finishLast();
    await p;
    scroller.scrollTop = 1500;
    p = ws.showTab(2, 'B', 'view');
    await finishLast();
    await p;
    p = ws.showTab(1, 'A', 'view');
    expect(scroller.scrollTop).toBe(300);
    ws.scrollPreviewTo(300);
    await finishLast();
    await p;
    expect(scroller.scrollTop).toBe(300);
  });

  it('図を待っている間に、待つ前の位置と違う所へ動かしても、描き終わった後もそのまま', async () => {
    const { ws, scroller, finishLast } = setup({ A: { body: 300, full: 3000 }, B: { body: 100, full: 100 } });
    let p = ws.showTab(1, 'A', 'view');
    await finishLast();
    await p;
    scroller.scrollTop = 1500;
    p = ws.showTab(2, 'B', 'view');
    await finishLast();
    await p;
    p = ws.showTab(1, 'A', 'view');
    ws.scrollPreviewTo(120);
    await finishLast();
    await p;
    expect(scroller.scrollTop).toBe(120);
  });

  it('図を待っている間に動かしてから別のタブへ移り、戻ると、動かした位置が戻る（前の目標の位置ではない）', async () => {
    const { ws, scroller, finishLast } = setup({ A: { body: 300, full: 3000 }, B: { body: 100, full: 100 } });
    let p = ws.showTab(1, 'A', 'view');
    await finishLast();
    await p;
    scroller.scrollTop = 1500;
    p = ws.showTab(2, 'B', 'view');
    await finishLast();
    await p;
    void ws.showTab(1, 'A', 'view');
    ws.scrollPreviewTo(300);
    // A の図を待っている間に B へ移る
    p = ws.showTab(2, 'B', 'view');
    await finishLast();
    await p;
    p = ws.showTab(1, 'A', 'view');
    await finishLast();
    await p;
    expect(scroller.scrollTop).toBe(300);
  });

  it('スクロールの要素が無いときは、何もせず例外も出さない', () => {
    const { ws } = setup({ A: { body: 100, full: 100 } }, false);
    expect(() => ws.scrollPreviewTo(100)).not.toThrow();
  });
});
