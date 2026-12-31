import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTabMemory, savedTabs, type SavedTabs } from '../src/core/tab-memory';

// T01（指示書 §3.3）の src/core/tab-memory.ts。
// 保存（save）は、手で終わらせる偽物にする。時間は偽のタイマーで進める（設計メモ T01「テスト一覧」）。

const t = (paths: string[], active: string | null = paths[0] ?? null): SavedTabs => ({ paths, active });

/** 手で終わらせる save の偽物。呼ばれた順に、成功（ok）か失敗（fail）で終わらせる */
const deferredSave = () => {
  const pending: { ok: () => void; fail: (e: unknown) => void }[] = [];
  let running = 0;
  let maxRunning = 0;
  const save = vi.fn(
    (_tabs: SavedTabs) =>
      new Promise<void>((resolve, reject) => {
        running += 1;
        maxRunning = Math.max(maxRunning, running);
        pending.push({
          ok: () => {
            running -= 1;
            resolve();
          },
          fail: (e) => {
            running -= 1;
            reject(e);
          },
        });
      }),
  );
  return {
    save,
    /** i 番目（0 から）の呼び出しを終わらせる */
    finish: (i: number, ok = true) => {
      const p = pending[i];
      if (!p) throw new Error(`${i} 番目の save はまだ呼ばれていない`);
      if (ok) p.ok();
      else p.fail(new Error('書けません'));
    },
    maxRunning: () => maxRunning,
  };
};

/** Promise と、偽のタイマー（1 秒ぶん）を進める */
const flush = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(1_000);
};

/** settled() が終わったかを、後から見られるようにする */
const watch = (p: Promise<void>): { done: () => boolean } => {
  let done = false;
  void p.then(() => {
    done = true;
  });
  return { done: () => done };
};

describe('savedTabs（§3.3）', () => {
  it('タブが 0 件なら、空の並びで active は null', () => {
    expect(savedTabs([], 1)).toEqual({ paths: [], active: null });
  });

  it('「無題」1 つだけなら、空の並びで active は null', () => {
    expect(savedTabs([{ id: 1, path: null }], 1)).toEqual({ paths: [], active: null });
  });

  it('保存してあるタブ 1 つなら、そのパスを並びと active に入れる', () => {
    expect(savedTabs([{ id: 7, path: '/docs/a.md' }], 7)).toEqual({ paths: ['/docs/a.md'], active: '/docs/a.md' });
  });

  it('2 つ以上なら、「無題」を除いて並びのまま。見ているタブのパスが active', () => {
    const tabs = [
      { id: 3, path: '/docs/c & d.md' },
      { id: 1, path: null },
      { id: 2, path: '/docs/日本語 😀.md' },
      { id: 4, path: '/docs/a.md' },
    ];
    expect(savedTabs(tabs, 2)).toEqual({ paths: ['/docs/c & d.md', '/docs/日本語 😀.md', '/docs/a.md'], active: '/docs/日本語 😀.md' });
    // 並びを入れ替えると、そのとおりに変わる
    const swapped = [tabs[3]!, tabs[2]!, tabs[1]!, tabs[0]!];
    expect(savedTabs(swapped, 3)).toEqual({ paths: ['/docs/a.md', '/docs/日本語 😀.md', '/docs/c & d.md'], active: '/docs/c & d.md' });
  });

  it('見ているタブが「無題」なら active は null（並びは残す）', () => {
    const tabs = [
      { id: 1, path: '/docs/a.md' },
      { id: 2, path: null },
      { id: 3, path: '/docs/b.md' },
    ];
    expect(savedTabs(tabs, 2)).toEqual({ paths: ['/docs/a.md', '/docs/b.md'], active: null });
  });

  it('渡した配列を変えない', () => {
    const tabs = [
      { id: 1, path: null },
      { id: 2, path: '/docs/a.md' },
    ];
    const copy = JSON.parse(JSON.stringify(tabs)) as typeof tabs;
    savedTabs(tabs, 1);
    expect(tabs).toEqual(copy);
  });
});

describe('createTabMemory（§3.3）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('start() の前', () => {
    it('update を何度受けても、時間がたっても save を呼ばない（前回の記録を消さない）', async () => {
      const d = deferredSave();
      const m = createTabMemory(d.save);
      m.update(t([]));
      m.update(t(['/docs/a.md']));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(d.save).not.toHaveBeenCalled();
    });

    it('settled() は、保存を待たずにすぐ終わる', async () => {
      const d = deferredSave();
      const m = createTabMemory(d.save);
      m.update(t(['/docs/a.md']));
      const s = watch(m.settled());
      await vi.advanceTimersByTimeAsync(0);
      expect(s.done()).toBe(true);
      expect(d.save).not.toHaveBeenCalled();
    });
  });

  describe('start()', () => {
    it('start() で、update で受けた最後のもの 1 つだけを保存する', async () => {
      const d = deferredSave();
      const m = createTabMemory(d.save);
      m.update(t([]));
      m.update(t(['/docs/a.md']));
      m.update(t(['/docs/a.md', '/docs/b.md'], '/docs/b.md'));
      m.start();
      await flush();
      expect(d.save.mock.calls).toEqual([[t(['/docs/a.md', '/docs/b.md'], '/docs/b.md')]]);
    });

    it('start() の前に update が無ければ、start() でも保存しない（空で上書きしない）', async () => {
      const d = deferredSave();
      const m = createTabMemory(d.save);
      m.start();
      await flush();
      expect(d.save).not.toHaveBeenCalled();
      m.update(t(['/docs/a.md']));
      await flush();
      expect(d.save.mock.calls).toEqual([[t(['/docs/a.md'])]]);
    });

    it('start() の後の update は、それぞれ保存する（0 件の並びも保存する）', async () => {
      const d = deferredSave();
      const m = createTabMemory(d.save);
      m.start();
      m.update(t(['/docs/a.md']));
      await flush();
      d.finish(0);
      await flush();
      m.update(t([]));
      await flush();
      expect(d.save.mock.calls).toEqual([[t(['/docs/a.md'])], [t([])]]);
    });
  });

  describe('1 つずつ、最後のものだけ', () => {
    it('保存の途中に届いたものは、終わってから最後の 1 つだけを保存する。同時に 2 つ動かない', async () => {
      const d = deferredSave();
      const m = createTabMemory(d.save);
      m.start();
      m.update(t(['/a.md']));
      await flush();
      m.update(t(['/a.md', '/b.md']));
      m.update(t(['/a.md', '/b.md', '/c.md']));
      await flush();
      expect(d.save).toHaveBeenCalledTimes(1);
      d.finish(0);
      await flush();
      expect(d.save).toHaveBeenCalledTimes(2);
      expect(d.save.mock.calls[1]).toEqual([t(['/a.md', '/b.md', '/c.md'])]);
      d.finish(1);
      await flush();
      expect(d.save).toHaveBeenCalledTimes(2);
      expect(d.maxRunning()).toBe(1);
    });

    it('保存の途中で、動いているものと同じ中身に戻ったら、終わった後に保存し直さない', async () => {
      const d = deferredSave();
      const m = createTabMemory(d.save);
      m.start();
      m.update(t(['/a.md']));
      await flush();
      m.update(t(['/a.md', '/b.md']));
      m.update(t(['/a.md']));
      d.finish(0);
      await flush();
      expect(d.save).toHaveBeenCalledTimes(1);
    });

    it('前に保存したものと同じ中身なら呼ばない（別の配列でも中身で比べる。active の違いは違うものとする）', async () => {
      const d = deferredSave();
      const m = createTabMemory(d.save);
      m.start();
      m.update({ paths: ['/a.md', '/b.md'], active: '/a.md' });
      await flush();
      d.finish(0);
      await flush();
      m.update({ paths: ['/a.md', '/b.md'], active: '/a.md' });
      m.update({ paths: ['/a.md', '/b.md'], active: '/a.md' });
      await flush();
      expect(d.save).toHaveBeenCalledTimes(1);
      m.update({ paths: ['/a.md', '/b.md'], active: '/b.md' });
      await flush();
      expect(d.save).toHaveBeenCalledTimes(2);
      d.finish(1);
      m.update({ paths: ['/b.md', '/a.md'], active: '/b.md' });
      await flush();
      expect(d.save).toHaveBeenCalledTimes(3);
    });
  });

  describe('settled()', () => {
    it('何も保存していなければ、すぐ終わる', async () => {
      const d = deferredSave();
      const m = createTabMemory(d.save);
      m.start();
      const s = watch(m.settled());
      await vi.advanceTimersByTimeAsync(0);
      expect(s.done()).toBe(true);
    });

    it('動いている保存と、待っている保存の両方が終わってから終わる', async () => {
      const d = deferredSave();
      const m = createTabMemory(d.save);
      m.start();
      m.update(t(['/a.md']));
      await flush();
      m.update(t(['/b.md']));
      const s = watch(m.settled());
      await flush();
      expect(s.done()).toBe(false);
      d.finish(0);
      await flush();
      expect(d.save).toHaveBeenCalledTimes(2);
      expect(s.done()).toBe(false);
      d.finish(1);
      await flush();
      expect(s.done()).toBe(true);
    });

    it('保存が失敗しても、settled() は失敗せずに終わる', async () => {
      const d = deferredSave();
      const m = createTabMemory(d.save);
      m.start();
      m.update(t(['/a.md']));
      await flush();
      const settled = m.settled();
      d.finish(0, false);
      await flush();
      await expect(settled).resolves.toBeUndefined();
    });
  });

  describe('保存の失敗', () => {
    it('Promise の失敗を外に出さず、次の update で同じ中身でも保存し直す', async () => {
      const d = deferredSave();
      const m = createTabMemory(d.save);
      m.start();
      expect(() => m.update(t(['/a.md']))).not.toThrow();
      await flush();
      d.finish(0, false);
      await flush();
      const n = d.save.mock.calls.length;
      m.update(t(['/a.md']));
      await flush();
      expect(d.save).toHaveBeenCalledTimes(n + 1);
      expect(d.save.mock.calls[n]).toEqual([t(['/a.md'])]);
      d.finish(n);
      await flush();
      // 成功した後は、同じ中身なら呼ばない
      m.update(t(['/a.md']));
      await flush();
      expect(d.save).toHaveBeenCalledTimes(n + 1);
    });

    it('失敗の後、違う中身の update でも保存する', async () => {
      const d = deferredSave();
      const m = createTabMemory(d.save);
      m.start();
      m.update(t(['/a.md']));
      await flush();
      d.finish(0, false);
      await flush();
      const n = d.save.mock.calls.length;
      m.update(t(['/b.md']));
      await flush();
      expect(d.save.mock.calls[n]).toEqual([t(['/b.md'])]);
    });

    it('保存の途中に届いたものは、動いている保存が失敗しても捨てず、最後の 1 つを続けて保存する', async () => {
      const d = deferredSave();
      const m = createTabMemory(d.save);
      m.start();
      m.update(t(['/a.md']));
      await flush();
      expect(d.save).toHaveBeenCalledTimes(1);
      m.update(t(['/b.md']));
      m.update(t(['/c.md']));
      await flush();
      expect(d.save).toHaveBeenCalledTimes(1);
      d.finish(0, false);
      await flush();
      expect(d.save).toHaveBeenCalledTimes(2);
      expect(d.save.mock.calls[1]).toEqual([t(['/c.md'])]);
      d.finish(1);
      await flush();
      // 失敗した古い中身（/a.md）を後から保存し直して、新しい記録を上書きしない
      expect(d.save).toHaveBeenCalledTimes(2);
      expect(d.maxRunning()).toBe(1);
      await expect(m.settled()).resolves.toBeUndefined();
    });

    it('save が同期の例外を投げても、update・start は例外を出さず、次の update で保存し直す', async () => {
      let broken = true;
      const save = vi.fn(async (_tabs: SavedTabs): Promise<void> => {});
      save.mockImplementation((_tabs: SavedTabs) => {
        if (broken) throw new Error('Tauri がありません');
        return Promise.resolve();
      });
      const m = createTabMemory(save);
      m.update(t(['/a.md']));
      expect(() => m.start()).not.toThrow();
      await flush();
      await expect(m.settled()).resolves.toBeUndefined();
      const n = save.mock.calls.length;
      expect(n).toBeGreaterThanOrEqual(1);
      broken = false;
      expect(() => m.update(t(['/a.md']))).not.toThrow();
      await flush();
      expect(save).toHaveBeenCalledTimes(n + 1);
    });

    it('失敗し続けても、update が無ければ繰り返さない（止まる）', async () => {
      const save = vi.fn(async (_tabs: SavedTabs): Promise<void> => {
        throw new Error('書けません');
      });
      const m = createTabMemory(save);
      m.start();
      m.update(t(['/a.md']));
      await vi.advanceTimersByTimeAsync(60_000);
      await m.settled();
      const n = save.mock.calls.length;
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThan(5);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(save).toHaveBeenCalledTimes(n);
    });
  });
});
