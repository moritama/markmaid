// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { COMMANDS, createCommandGate, isCommand, type Command } from '../src/core/commands';

// 指示書 §5.2（src/core/commands.ts）と §6 T05「1 回のキー操作で 2 回動かない」「知らない名前のイベントでは何も起きない」。
// 時間は createCommandGate に渡す now で決める（実際の時間は待たない）。
// 境界: 同じ操作が「もう一方の道から 300 ms より短い間に」届いたら false。
//   経過 = now − その操作を最後に通した時刻。経過 < 300 なら false、経過 >= 300 なら true（設計メモ T05「仕様の解釈」）。

// T05 で 'toggle-outline' を 'toggle-sidebar' のすぐ後に足し、11 個にした（指示書 §5.4。設計メモ T05「期待値を変えた既存テスト」）
const ALL: readonly Command[] = [
  'new',
  'open',
  'open-folder',
  'save',
  'save-as',
  'find',
  'toggle-mode',
  'toggle-sidebar',
  'toggle-outline',
  'next-tab',
  'previous-tab',
];

/** 時計を手で進める gate */
const gateAt = (start = 1000): { gate: ReturnType<typeof createCommandGate>; at(t: number): void } => {
  let t = start;
  const gate = createCommandGate(() => t);
  return {
    gate,
    at: (next: number) => {
      t = next;
    },
  };
};

describe('COMMANDS と isCommand（§5.2）', () => {
  it('操作の名前は、指示書の 11 個が、この順に並ぶ（toggle-outline は toggle-sidebar のすぐ後）', () => {
    expect([...COMMANDS]).toEqual([...ALL]);
    expect(COMMANDS.length).toBe(11);
    expect(COMMANDS.indexOf('toggle-outline')).toBe(COMMANDS.indexOf('toggle-sidebar') + 1);
  });

  it('どの名前も isCommand が true', () => {
    for (const c of ALL) expect(isCommand(c), c).toBe(true);
  });

  it('知らない名前・文字列でないものは false（メニューの「終了」「タブを閉じる」の id も操作ではない）', () => {
    const bad: unknown[] = [
      '',
      'quit',
      'close-tab',
      'markmaid-quit',
      'markmaid-close-tab',
      'New',
      'SAVE',
      ' save',
      'save ',
      'save-as\n',
      'toString',
      'constructor',
      '__proto__',
      null,
      undefined,
      0,
      3,
      true,
      {},
      { id: 'save' },
      ['new'],
      new String('new'),
    ];
    for (const x of bad) expect(isCommand(x), JSON.stringify(x) ?? String(x)).toBe(false);
  });
});

describe('createCommandGate（§5.2、§6 T05「1 回のキー操作で 2 回動かない」）', () => {
  it('キーが先、メニューが後で、300 ms より短い間に同じ操作が届いたら、後のものは false', () => {
    const { gate, at } = gateAt(1000);
    expect(gate('toggle-mode', 'key')).toBe(true);
    at(1000);
    expect(gate('toggle-mode', 'menu')).toBe(false);
  });

  it('メニューが先、キーが後でも同じ（どちらの道が先に届くかは決まっていない）', () => {
    const { gate, at } = gateAt(5000);
    expect(gate('toggle-sidebar', 'menu')).toBe(true);
    at(5000 + 120);
    expect(gate('toggle-sidebar', 'key')).toBe(false);
  });

  it('境界: 経過 299 ms は false、経過 300 ms は true（「300 ms より短い間」）', () => {
    const a = gateAt(0);
    expect(a.gate('save', 'key')).toBe(true);
    a.at(299);
    expect(a.gate('save', 'menu')).toBe(false);

    const b = gateAt(0);
    expect(b.gate('save', 'key')).toBe(true);
    b.at(300);
    expect(b.gate('save', 'menu')).toBe(true);
  });

  it('false にしたものは、時間を数え直さない（最後に通した時刻から数える）', () => {
    const { gate, at } = gateAt(0);
    expect(gate('next-tab', 'key')).toBe(true);
    at(200);
    expect(gate('next-tab', 'menu')).toBe(false);
    // 断った 200 から数えると 100 ms だが、通した 0 から数えると 300 ms
    at(300);
    expect(gate('next-tab', 'menu')).toBe(true);
  });

  it('同じ道からの繰り返し（押し続け、続けて選ぶ）は、間が短くても true', () => {
    const { gate, at } = gateAt(0);
    expect(gate('next-tab', 'key')).toBe(true);
    at(10);
    expect(gate('next-tab', 'key')).toBe(true);
    at(20);
    expect(gate('next-tab', 'key')).toBe(true);

    expect(gate('save', 'menu')).toBe(true);
    expect(gate('save', 'menu')).toBe(true);
  });

  it('同じ道から続けて届いた後は、最後に通した時刻から数える', () => {
    const { gate, at } = gateAt(0);
    expect(gate('toggle-mode', 'key')).toBe(true);
    at(250);
    expect(gate('toggle-mode', 'key')).toBe(true);
    // 0 から数えれば 300 ms 経っているが、最後に通した 250 からは 50 ms
    at(300);
    expect(gate('toggle-mode', 'menu')).toBe(false);
    at(550);
    expect(gate('toggle-mode', 'menu')).toBe(true);
  });

  it('違う操作は、間が短くても true。操作ごとに別に数える', () => {
    const { gate, at } = gateAt(0);
    expect(gate('toggle-mode', 'key')).toBe(true);
    at(50);
    expect(gate('save', 'menu')).toBe(true);
    // 間に別の操作が入っても、toggle-mode の 2 回目（別の道から）は断る
    at(100);
    expect(gate('toggle-mode', 'menu')).toBe(false);
    // save も、別の道から 300 ms より短い間なら断る
    at(120);
    expect(gate('save', 'key')).toBe(false);
  });

  it('初めての操作は、どちらの道からでも true（0 件の場合）', () => {
    for (const c of ALL) {
      const k = gateAt(0);
      expect(k.gate(c, 'key'), `${c} key`).toBe(true);
      const m = gateAt(0);
      expect(m.gate(c, 'menu'), `${c} menu`).toBe(true);
    }
  });

  it('どの操作でも、キーとメニューから同時に届いたら 1 回だけ通す（2 件以上の操作を続けても）', () => {
    const { gate, at } = gateAt(0);
    let t = 0;
    for (const c of ALL) {
      at(t);
      const passed = [gate(c, 'key'), gate(c, 'menu')].filter(Boolean).length;
      expect(passed, c).toBe(1);
      t += 10;
    }
  });

  it('gate ごとに別に数える（別に作った gate の記録は混ざらない）', () => {
    const a = gateAt(0);
    const b = gateAt(0);
    expect(a.gate('save', 'key')).toBe(true);
    expect(b.gate('save', 'menu')).toBe(true);
  });

  it('時刻は now から取る（呼ぶたびに now を読む）', () => {
    let calls = 0;
    let t = 0;
    const gate = createCommandGate(() => {
      calls += 1;
      return t;
    });
    expect(gate('open', 'key')).toBe(true);
    const after = calls;
    expect(after).toBeGreaterThan(0);
    t = 1000;
    expect(gate('open', 'menu')).toBe(true);
    expect(calls).toBeGreaterThan(after);
  });
});
