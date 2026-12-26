import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../src/core/markdown';
import { toggleTask } from '../src/core/tasks';

// 指示書 §5（toggleTask・renderMarkdown の taskToken）と §6 T05 の受け入れ条件を確かめる。
// 「画面に出るチェックボックスの順番」は、renderMarkdown に taskToken を渡して作った HTML の、
// data-task="<taskToken>:<番号>" の付いた input の並びで見る（§5「marked が作ったチェックボックスにだけ」）。

const TOKEN = 'tk';

/** renderMarkdown（taskToken 付き）を DOM にしたもの */
const dom = (md: string, taskToken?: string): HTMLElement => {
  const el = document.createElement('div');
  el.innerHTML = taskToken === undefined ? renderMarkdown(md) : renderMarkdown(md, { taskToken });
  return el;
};

/** 画面に出る、押せる対象のチェックボックスの状態（順番どおり）。番号が 0 から順に付いていることも確かめる */
const boxes = (md: string): boolean[] => {
  const inputs = [...dom(md, TOKEN).querySelectorAll<HTMLInputElement>('input[data-task]')].filter((i) =>
    (i.getAttribute('data-task') ?? '').startsWith(`${TOKEN}:`),
  );
  return inputs.map((input, n) => {
    expect(input.getAttribute('data-task')).toBe(`${TOKEN}:${n}`);
    expect(input.type).toBe('checkbox');
    return input.hasAttribute('checked');
  });
};

/** a と b（同じ長さ）で違う位置 */
const diffAt = (a: string, b: string): number[] => {
  const out: number[] = [];
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) out.push(i);
  return out;
};

/**
 * 1 文字だけを変えたことを確かめる。変えた文字は `[ ]`・`[x]`・`[X]` の中で、
 * 付けるなら `x`、外すなら空白（§5「変えるのは [ ]・[x] の中の 1 文字だけ」）
 */
const expectOneCharToggle = (before: string, after: string, checked: boolean): void => {
  expect(after).toHaveLength(before.length);
  const at = diffAt(before, after);
  expect(at).toHaveLength(1);
  const p = at[0]!;
  expect(before[p - 1]).toBe('[');
  expect(before[p + 1]).toBe(']');
  expect(after[p]).toBe(checked ? 'x' : ' ');
  expect(checked ? ' ' : 'xX').toContain(before[p]);
};

/**
 * 文書と、画面に出るべきチェックボックスの状態（§5 の「数える」「数えない」の一覧から）。
 * 期待の並びは、指示書 §5 の規則を手で当てはめたもの（コードの中・本文の中の [ ]・文書の <input> を数えない）
 */
const DOCS: [string, string, boolean[]][] = [
  ['ふつうの一覧（[X] も付いている）', '- [ ] a\n- [x] b\n- [X] c\n', [false, true, true]],
  ['* と + の一覧', '* [ ] a\n* [x] b\n\n+ [ ] c\n', [false, true, false]],
  ['番号付き（. と )）', '1. [ ] a\n2. [x] b\n\n3) [ ] c\n', [false, true, false]],
  ['入れ子', '- [ ] 親\n  - [x] 子\n    - [ ] 孫\n  1. [ ] 番号\n- [x] 次\n', [false, true, false, false, true]],
  ['番号付きの中の一覧', '1. [x] a\n   - [ ] b\n2. [ ] c\n', [true, false, false]],
  ['引用の中', '> - [ ] a\n> - [x] b\n\n> > 1. [ ] c\n', [false, true, false]],
  ['項目の間に空行', '- [ ] a\n\n- [x] b\n\n  続きの段落\n\n- [ ] c\n', [false, true, false]],
  ['1 行に重なった一覧', '- - [ ] a\n- 1. [x] b\n* + [ ] c\n', [false, true, false]],
  [
    'コードブロックの中は数えない',
    '    - [ ] 字下げのコード\n\n```\n- [ ] フェンスの中\n```\n\n- [ ] yes\n\n~~~md\n- [x] チルダの中\n~~~\n\n- [x] yes2 `- [ ] コードの文字`\n',
    [false, true],
  ],
  ['本文の中の [ ] は数えない', '- [link](x) [ ]\n- [x] [ ] c\n- a [ ] b\n', [true]],
  ['文書に書かれた <input> は数えない', '<input type="checkbox">\n\n<input type="checkbox" checked>\n\n- [ ] a\n- [x] b\n', [false, true]],
  ['見出し・段落の [ ] は数えない', '# 見出し [ ]\n\n文 [x] と [ ]\n\n- [ ] 本物\n', [false]],
  ['日本語と絵文字', '- [ ] 🍎 りんご\n- [x] 済み\n- [ ] 🧑‍💻 作業\n', [false, true, false]],
  ['CRLF の改行', '- [ ] a\r\n- [x] b\r\n\r\n> - [ ] c\r\n', [false, true, false]],
  ['タブで字下げ', '- [ ] a\n\t- [x] b\n', [false, true]],
  ['1 つだけ', '- [ ] ひとつ\n', [false]],
  [
    // テストレビューで足した: §5 の「数える」「数えない」をすべて 1 つの文書に混ぜたもの（期待は手で数えた）
    '数えるものと数えないものを 1 つの文書に混ぜたもの',
    [
      '<input type="checkbox" checked>',
      '',
      '* [ ] s1',
      '  1. [x] s2',
      '     + [ ] s3',
      '* [link](x) [ ]',
      '',
      '  [ ] 段落の続き',
      '',
      '* [X] s4',
      '',
      '```',
      '- [x] コード',
      '```',
      '',
      '> - [ ] q1',
      '> - - [x] q2',
      '>',
      '> > 1. [ ] q3',
      '',
      '    - [ ] 字下げのコード',
      '',
      '+ - [ ] o1',
      '+ 1. [x] o2 `- [ ] コードの文字`',
      '',
      '<input type="checkbox">',
      '',
      '3) [ ] n1',
      '4) [x] n2 [ ] 後ろ',
      '',
    ].join('\n'),
    // s1 s2 s3 s4 q1 q2 q3 o1 o2 n1 n2
    [false, true, false, true, false, true, false, false, true, false, true],
  ],
];

describe('renderMarkdown の taskToken（§5）', () => {
  it.each(DOCS)('画面に出るチェックボックスの順番と状態: %s', (_name, md, want) => {
    expect(boxes(md)).toEqual(want);
  });

  it('taskToken を渡さなければ data-task を付けない（今までと同じ）。チェックボックスは disabled のまま', () => {
    for (const [, md] of DOCS) {
      const html = renderMarkdown(md);
      expect(html).not.toContain('data-task');
      for (const input of dom(md).querySelectorAll<HTMLInputElement>('li input[type="checkbox"]')) {
        expect(input.disabled).toBe(true);
      }
    }
  });

  it('taskToken を渡さない（options が無い・{}）ときの HTML は、今までの出力そのもの（属性と、後ろの空白も）', () => {
    // テストレビューで足した: 期待は、T05 の前の renderMarkdown の出力を写したもの（相対比較だけでは、両方を同じに壊しても通るため）
    const BEFORE: [string, string][] = [
      [
        '- [ ] a\n- [x] b\n',
        '<ul>\n<li><input disabled="" type="checkbox"> a</li>\n<li><input checked="" disabled="" type="checkbox"> b</li>\n</ul>\n',
      ],
      ['1. [X] c\n', '<ol>\n<li><input checked="" disabled="" type="checkbox"> c</li>\n</ol>\n'],
      [
        '- [ ] a\n\n- [x] b\n',
        '<ul>\n<li><p><input disabled="" type="checkbox"> a</p>\n</li>\n<li><p><input checked="" disabled="" type="checkbox"> b</p>\n</li>\n</ul>\n',
      ],
      ['> - [ ] q\n', '<blockquote>\n<ul>\n<li><input disabled="" type="checkbox"> q</li>\n</ul>\n</blockquote>\n'],
    ];
    for (const [md, html] of BEFORE) {
      expect(renderMarkdown(md), JSON.stringify(md)).toBe(html);
      expect(renderMarkdown(md, {}), JSON.stringify(md)).toBe(html);
    }
  });

  it('taskToken を渡しても、data-task が付くほかは同じ HTML（属性の順番は見ない）。どれも disabled のまま', () => {
    for (const [, md] of DOCS) {
      const withToken = dom(md, TOKEN);
      for (const input of withToken.querySelectorAll<HTMLInputElement>(`input[data-task^="${TOKEN}:"]`)) {
        expect(input.disabled).toBe(true);
        input.removeAttribute('data-task');
      }
      expect(withToken.isEqualNode(dom(md)), JSON.stringify(md)).toBe(true);
    }
  });

  it('文書に書かれた <input> には data-task を付けない。文書が data-task をまねても、番号の並びは変わらない', () => {
    const md = '<input type="checkbox">\n\n<input type="checkbox" data-task="tk:0">\n\n- [x] a\n- [ ] b\n';
    const el = dom(md, TOKEN);
    const all = [...el.querySelectorAll<HTMLInputElement>('input')];
    expect(all).toHaveLength(4);
    expect(all[0]!.hasAttribute('data-task')).toBe(false);
    // 文書が書いた印は文書のもの。marked が作った 2 つは、それとは別に 0・1 の番号を持つ
    expect(all.slice(2).map((i) => i.getAttribute('data-task'))).toEqual(['tk:0', 'tk:1']);
    expect(all.slice(2).map((i) => i.hasAttribute('checked'))).toEqual([true, false]);
  });

  it('チェックボックスが 0 個なら、data-task は 1 つも無い', () => {
    expect(renderMarkdown('# 見出し\n\n- a\n- b\n\n```\n- [ ] no\n```\n', { taskToken: TOKEN })).not.toContain('data-task');
  });
});

describe('toggleTask（§5）: うまくいく場合', () => {
  it.each(DOCS)('押した 1 つだけを、1 文字だけ書き換える（すべての番号で、付け外しの両方）: %s', (_name, md, want) => {
    want.forEach((on, i) => {
      const next = toggleTask(md, i, !on);
      expect(next, `${i} 番目`).not.toBeNull();
      expectOneCharToggle(md, next!, !on);
      expect(boxes(next!)).toEqual(want.map((v, k) => (k === i ? !on : v)));
    });
  });

  it('付けると x、外すと空白（[X] も空白にする）', () => {
    expect(toggleTask('- [ ] a', 0, true)).toBe('- [x] a');
    expect(toggleTask('- [x] a', 0, false)).toBe('- [ ] a');
    expect(toggleTask('- [X] a', 0, false)).toBe('- [ ] a');
  });

  it('コードブロックの中の [ ] を変えずに、本物のチェックボックスを変える', () => {
    const md = '```\n- [ ] no\n```\n\n- [ ] yes\n';
    expect(toggleTask(md, 0, true)).toBe('```\n- [ ] no\n```\n\n- [x] yes\n');
  });

  it('同じ行の後ろの [ ] ではなく、チェックボックスの印を変える', () => {
    expect(toggleTask('- [ ] a [ ] b', 0, true)).toBe('- [x] a [ ] b');
    expect(toggleTask('- [x] [ ] c', 0, false)).toBe('- [ ] [ ] c');
  });

  it('CRLF の文書でも CRLF を変えない', () => {
    expect(toggleTask('- [ ] a\r\n- [ ] b\r\n', 1, true)).toBe('- [ ] a\r\n- [x] b\r\n');
  });

  it('続けて付け外しできる（前の結果をもう一度渡す）', () => {
    let md = '- [ ] a\n  - [ ] b\n- [ ] c\n';
    md = toggleTask(md, 2, true)!;
    md = toggleTask(md, 0, true)!;
    md = toggleTask(md, 2, false)!;
    expect(md).toBe('- [x] a\n  - [ ] b\n- [ ] c\n');
  });
});

describe('toggleTask（§5）: うまくいかない場合は null（変えない）', () => {
  it('範囲の外・整数でない番号', () => {
    const md = '- [ ] a\n- [x] b\n';
    for (const i of [-1, 2, 3, 0.5, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(toggleTask(md, i, true), `${i}`).toBeNull();
      expect(toggleTask(md, i, false), `${i}`).toBeNull();
    }
  });

  it('すでにその状態', () => {
    expect(toggleTask('- [ ] a\n- [x] b\n', 0, false)).toBeNull();
    expect(toggleTask('- [ ] a\n- [x] b\n', 1, true)).toBeNull();
    expect(toggleTask('- [X] a\n', 0, true)).toBeNull();
  });

  it('チェックボックスが 0 個（空の文書・コードの中だけ・本文の [ ]・文書の <input>・文字の無い [ ]）', () => {
    for (const md of ['', '# a\n', '```\n- [ ] a\n```\n', '- [link](x) [ ]\n', '<input type="checkbox">\n', '- [ ]\n']) {
      expect(boxes(md), JSON.stringify(md)).toEqual([]);
      expect(toggleTask(md, 0, true), JSON.stringify(md)).toBeNull();
      expect(toggleTask(md, 0, false), JSON.stringify(md)).toBeNull();
    }
  });
});

describe('toggleTask（§5）: 返すなら、目当ての 1 つだけが変わったことを確かめてある', () => {
  // いろいろな組み合わせの文書を決まった順で作り（乱数の種は固定）、どの番号・どちらの向きでも、
  // 「null」か「1 文字だけ違い、画面に出る状態は目当ての 1 つだけが変わったもの」のどちらかであることを見る。
  // 指示書 §5 に挙がっている書き方だけでできた文書では、null にならないことも見る。
  const PARTS: [string, boolean][] = [
    ['- [ ] a\n', true],
    ['- [x] b\n', true],
    ['  - [ ] 入れ子\n', true],
    ['1. [X] 番号\n', true],
    ['* [ ] 星\n', true],
    ['> - [ ] 引用\n', true],
    ['- - [x] 重なり\n', true],
    ['\n', true],
    ['```\n- [ ] コード\n```\n', true],
    ['- [link](x) [ ]\n', true],
    ['<input type="checkbox">\n\n', true],
    ['- [ ]\n', false],
    ['[ ] 段落\n', false],
    ['    - [x] 字下げ\n', false],
    ['- a [x] b\n', true],
    ['| a |\n| --- |\n| [ ] |\n\n', false],
  ];
  let seed = 20261226;
  const rand = (n: number): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const cases: [string, boolean][] = [];
  for (let k = 0; k < 60; k += 1) {
    let md = '';
    let plain = true;
    const len = 1 + rand(6);
    for (let j = 0; j < len; j += 1) {
      const [part, listed] = PARTS[rand(PARTS.length)]!;
      md += part;
      plain &&= listed;
    }
    cases.push([md, plain]);
  }

  it('60 の文書で、どの番号でも、目当ての 1 つだけが変わる（でなければ null）', () => {
    let changed = 0;
    for (const [md, plain] of cases) {
      const before = boxes(md);
      for (let i = 0; i < before.length; i += 1) {
        for (const checked of [true, false]) {
          const next = toggleTask(md, i, checked);
          if (checked === before[i]) {
            expect(next, `${JSON.stringify(md)} ${i}`).toBeNull();
            continue;
          }
          if (plain) expect(next, `${JSON.stringify(md)} ${i}`).not.toBeNull();
          if (next === null) continue;
          changed += 1;
          expectOneCharToggle(md, next, checked);
          expect(boxes(next), `${JSON.stringify(md)} ${i}`).toEqual(before.map((v, n) => (n === i ? checked : v)));
        }
      }
    }
    expect(changed).toBeGreaterThan(30);
  });
});
