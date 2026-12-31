import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOutline, type Outline } from '../src/ui/outline';

// 指示書 §5.2（src/ui/outline.ts の createOutline）と §6 T04 の受け入れ条件のうち、目次の部品だけで確かめられるもの。
// main.ts とのつなぎは tests/outline-wiring.test.ts、index.html・style.css は tests/outline-static.test.ts。
//
// jsdom には大きさが無いので、getBoundingClientRect と scrollTop を偽物にする（§6 T04「注意」）。
// - 表示画面（scroller）の上端は、ウィンドウの上から SCROLLER_TOP px
// - data-y="N" の要素は「スクロールする中身の上端から N px」にあるものとし、
//   今の scrollTop の分だけ上へずれた位置を返す（ブラウザと同じ）
// - 閉じた <details> の中（summary の外）にある要素は、ブラウザと同じく大きさ 0（0, 0, 0, 0）を返す
// - scrollTop は、ブラウザと同じく 0〜(scrollHeight − clientHeight) に収まる
// 期待する上端の式: rect.top − scrollerRect.top + scroller.scrollTop = (SCROLLER_TOP + N − scrollTop) − SCROLLER_TOP + scrollTop = N

const SCROLLER_TOP = 60;

interface Stage {
  root: HTMLElement;
  scroller: HTMLElement;
  preview: HTMLElement;
  rows(): HTMLButtonElement[];
  texts(): string[];
  setScrollTop(v: number): void;
}

const stage = (html: string, height = 3000, view = 500): Stage => {
  document.body.replaceChildren();
  const root = document.createElement('nav');
  root.hidden = true;
  const scroller = document.createElement('div');
  const preview = document.createElement('main');
  scroller.append(preview);
  document.body.append(scroller, root);
  preview.innerHTML = html;

  let top = 0;
  Object.defineProperties(scroller, {
    scrollTop: {
      configurable: true,
      get: (): number => top,
      set: (v: number): void => {
        top = Math.max(0, Math.min(v, height - view));
      },
    },
    scrollHeight: { configurable: true, get: (): number => height },
    clientHeight: { configurable: true, get: (): number => view },
  });

  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element): DOMRect {
    if (this === scroller) return new DOMRect(0, SCROLLER_TOP, 600, view);
    const y = this.getAttribute('data-y');
    if (y === null) return new DOMRect(0, 0, 0, 0);
    // 閉じた details の中（その details の summary の中は除く）は描かれない
    for (let d = this.parentElement?.closest('details'); d; d = d.parentElement?.closest('details')) {
      const summary = d.querySelector(':scope > summary');
      if (!d.open && !(summary !== null && summary.contains(this))) return new DOMRect(0, 0, 0, 0);
    }
    return new DOMRect(0, SCROLLER_TOP + Number(y) - top, 400, 24);
  });

  const rows = (): HTMLButtonElement[] => [...root.querySelectorAll<HTMLButtonElement>('button.outline-row')];
  return {
    root,
    scroller,
    preview,
    rows,
    texts: () => rows().map((r) => r.textContent ?? ''),
    setScrollTop: (v) => {
      scroller.scrollTop = v;
    },
  };
};

const make = (s: Stage, onJump: (top: number) => void = () => {}): Outline =>
  createOutline(s.root, { preview: s.preview, scroller: s.scroller, onJump });

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

// ================================================================ 出し入れ
describe('setVisible（§5.2）', () => {
  it('setVisible(true) で root.hidden が false、setVisible(false) で true になる', () => {
    const s = stage('<h1 data-y="0">あ</h1>');
    const o = make(s);
    o.setVisible(true);
    expect(s.root.hidden).toBe(false);
    o.setVisible(false);
    expect(s.root.hidden).toBe(true);
    o.setVisible(true);
    expect(s.root.hidden).toBe(false);
  });

  it('setVisible(true) を 2 回続けても、行は増えない', () => {
    const s = stage('<h1 data-y="0">あ</h1><h2 data-y="100">い</h2>');
    const o = make(s);
    o.setVisible(true);
    o.setVisible(true);
    expect(s.texts()).toEqual(['あ', 'い']);
  });
});

// ================================================================ 並ぶもの
describe('並ぶもの（§5.2「並ぶもの」、§6 T04 うまくいく場合）', () => {
  it('見出しが 1 つなら 1 行', () => {
    const s = stage('<p>前</p><h2 data-y="0">一つ</h2><p>後</p>');
    make(s).setVisible(true);
    expect(s.texts()).toEqual(['一つ']);
    expect(s.root.querySelector('.outline-note')).toBeNull();
  });

  it('h1〜h6 のすべてを、文書の順に、data-level を付けて並べる。行は button type="button" class="outline-row"', () => {
    const s = stage(
      '<h3 data-y="0">三</h3><h1 data-y="10">一</h1><h6 data-y="20">六</h6><h2 data-y="30">二</h2><h5 data-y="40">五</h5><h4 data-y="50">四</h4>',
    );
    make(s).setVisible(true);
    const rows = s.rows();
    expect(rows.map((r) => [r.textContent, r.dataset['level']])).toEqual([
      ['三', '3'],
      ['一', '1'],
      ['六', '6'],
      ['二', '2'],
      ['五', '5'],
      ['四', '4'],
    ]);
    for (const r of rows) {
      expect(r.tagName).toBe('BUTTON');
      expect(r.getAttribute('type')).toBe('button');
    }
  });

  it('引用・リスト・HTML のブロック・details の中の見出しも並べる', () => {
    const s = stage(
      '<blockquote><h2 data-y="0">引用</h2></blockquote>' +
        '<ul><li><h3 data-y="10">リスト</h3></li></ul>' +
        '<div><section><h4 data-y="20">HTML</h4></section></div>' +
        '<details><summary>開く</summary><h5 data-y="30">閉じた中</h5></details>',
    );
    make(s).setVisible(true);
    expect(s.texts()).toEqual(['引用', 'リスト', 'HTML', '閉じた中']);
  });

  it('図（.mermaid）の中の見出しは並べない', () => {
    const s = stage(
      '<h1 data-y="0">前</h1><div class="mermaid"><svg><foreignObject><h2>図の中</h2></foreignObject></svg><h3>図の中 2</h3></div><h2 data-y="100">後</h2>',
    );
    make(s).setVisible(true);
    expect(s.texts()).toEqual(['前', '後']);
  });

  it('表示画面の外にある見出しは並べない', () => {
    const s = stage('<h1 data-y="0">中</h1>');
    const outside = document.createElement('h1');
    outside.textContent = '外';
    document.body.prepend(outside);
    make(s).setVisible(true);
    expect(s.texts()).toEqual(['中']);
  });
});

// ================================================================ 文字
describe('行の文字（§5.2、H3、§6 T04 うまくいかない場合「見出しの中の HTML」）', () => {
  it('文字は見出しの textContent。空白の続き（改行を含む）は 1 つにまとめ、前後の空白は除く。title も同じ文字', () => {
    const s = stage('<h1 data-y="0">\n  題 <em>太い</em>\n  字   と\t<code>コード</code>  \n</h1>');
    make(s).setVisible(true);
    const [row] = s.rows();
    expect(row?.textContent).toBe('題 太い 字 と コード');
    expect(row?.title).toBe('題 太い 字 と コード');
  });

  it('見出しの中の要素（強調・コード・リンク・画像）は目次に入らず、文字だけが入る', () => {
    const s = stage(
      '<h2 data-y="0"><a href="https://example.com/">リンク</a> <strong>強</strong> <code>c</code> <img src="x.png" alt="絵"> 終わり</h2>',
    );
    make(s).setVisible(true);
    expect(s.texts()).toEqual(['リンク 強 c 終わり']);
    expect(s.root.querySelector('a, img, strong, em, code, svg, input, script, iframe')).toBeNull();
    expect(s.root.querySelector('[href], [src]')).toBeNull();
  });

  it('HTML に見える文字は、そのまま文字として入る（要素にならない）', () => {
    const s = stage('<h2 data-y="0">&lt;img src=x onerror="alert(1)"&gt; &amp; &lt;b&gt;太&lt;/b&gt;</h2>');
    make(s).setVisible(true);
    expect(s.texts()).toEqual(['<img src=x onerror="alert(1)"> & <b>太</b>']);
    expect(s.rows()[0]?.title).toBe('<img src=x onerror="alert(1)"> & <b>太</b>');
    expect(s.root.querySelector('img, b')).toBeNull();
  });

  it('文字の無い見出しは、中の画像の alt。それも無ければ「（文字の無い見出し）」。空白だけも文字の無い見出し', () => {
    const s = stage(
      '<h1 data-y="0"><img alt="ロゴ"></h1><h2 data-y="10"></h2><h3 data-y="20">   </h3><h4 data-y="30"><img alt=""></h4>',
    );
    make(s).setVisible(true);
    expect(s.rows().map((r) => [r.textContent, r.title, r.dataset['level']])).toEqual([
      ['ロゴ', 'ロゴ', '1'],
      ['（文字の無い見出し）', '（文字の無い見出し）', '2'],
      ['（文字の無い見出し）', '（文字の無い見出し）', '3'],
      ['（文字の無い見出し）', '（文字の無い見出し）', '4'],
    ]);
    expect(s.root.querySelector('img')).toBeNull();
  });

  it('検索の色付け（mark）が見出しの中に入っても、行の文字は変わらず、行も替わらない', () => {
    const s = stage('<h2 data-y="0">見出しの語</h2>');
    const o = make(s);
    o.setVisible(true);
    const before = s.rows()[0];
    // src/ui/find.ts の Finder が入れるのと同じ形の mark を、見出しの中に入れる
    s.preview.querySelector('h2')!.innerHTML = '見出しの<mark class="find-hit find-current">語</mark>';
    o.refresh();
    expect(s.texts()).toEqual(['見出しの語']);
    expect(s.rows()[0]).toBe(before);
    expect(s.root.querySelector('mark')).toBeNull();
  });
});

// ================================================================ 見出しが無い
describe('見出しが無い（§5.2、§6 T04 うまくいかない場合）', () => {
  it('見出しが 0 なら、<p class="outline-note">見出しがありません</p> だけを出す', () => {
    const s = stage('<p>本文だけ</p><div class="mermaid"><h2>図の中</h2></div>');
    make(s).setVisible(true);
    expect(s.rows()).toEqual([]);
    const notes = s.root.querySelectorAll('p.outline-note');
    expect(notes.length).toBe(1);
    expect(notes[0]?.textContent).toBe('見出しがありません');
    expect(s.root.textContent).toBe('見出しがありません');
  });

  it('空の文書でも「見出しがありません」', () => {
    const s = stage('');
    make(s).setVisible(true);
    expect(s.root.textContent).toBe('見出しがありません');
  });

  it('見出しあり → 無し → あり と描き直すと、そのたびに替わる（知らせが残らない）', () => {
    const s = stage('<h1 data-y="0">一</h1>');
    const o = make(s);
    o.setVisible(true);
    s.preview.innerHTML = '<p>無し</p>';
    o.refresh();
    expect(s.rows()).toEqual([]);
    expect(s.root.textContent).toBe('見出しがありません');
    s.preview.innerHTML = '<h2 data-y="0">二</h2><h3 data-y="50">三</h3>';
    o.refresh();
    expect(s.texts()).toEqual(['二', '三']);
    expect(s.root.querySelector('.outline-note')).toBeNull();
    expect(s.root.textContent).toBe('二三');
  });
});

// ================================================================ refresh と使い回し
describe('refresh（§5.2「refresh は…行の button は、できるだけ使い回す」）', () => {
  it('本文が入れ替わったら、refresh で新しい見出しに替わる', () => {
    const s = stage('<h1 data-y="0">前の文書</h1>');
    const o = make(s);
    o.setVisible(true);
    s.preview.innerHTML = '<h2 data-y="0">次の</h2><h4 data-y="10">文書</h4>';
    o.refresh();
    expect(s.rows().map((r) => [r.textContent, r.dataset['level'], r.title])).toEqual([
      ['次の', '2', '次の'],
      ['文書', '4', '文書'],
    ]);
  });

  it('見出しの数が同じなら、行の button をすべて使い回し、フォーカスも行に残る', () => {
    const s = stage('<h1 data-y="0">あ</h1><h2 data-y="100">い</h2><h2 data-y="200">う</h2>');
    const o = make(s);
    o.setVisible(true);
    const before = s.rows();
    before[1]!.focus();
    expect(document.activeElement).toBe(before[1]);
    s.preview.innerHTML = '<h1 data-y="0">あ</h1><h2 data-y="100">い（直した）</h2><h3 data-y="200">う</h3>';
    o.refresh();
    const after = s.rows();
    expect(after.length).toBe(3);
    after.forEach((r, i) => expect(r).toBe(before[i]));
    expect(after.map((r) => [r.textContent, r.dataset['level'], r.title])).toEqual([
      ['あ', '1', 'あ'],
      ['い（直した）', '2', 'い（直した）'],
      ['う', '3', 'う'],
    ]);
    expect(document.activeElement).toBe(before[1]);
  });

  it('見出しが増えても減っても、前からある行は使い回す', () => {
    const s = stage('<h1 data-y="0">あ</h1><h2 data-y="100">い</h2>');
    const o = make(s);
    o.setVisible(true);
    const [first, second] = s.rows();
    s.preview.innerHTML = '<h1 data-y="0">あ</h1><h2 data-y="100">い</h2><h2 data-y="200">う</h2>';
    o.refresh();
    expect(s.texts()).toEqual(['あ', 'い', 'う']);
    expect(s.rows()[0]).toBe(first);
    expect(s.rows()[1]).toBe(second);
    s.preview.innerHTML = '<h1 data-y="0">あ</h1>';
    o.refresh();
    expect(s.texts()).toEqual(['あ']);
    expect(s.rows()[0]).toBe(first);
  });

  it('増えたとき・減ったときに、使い回した行の文字・data-level・title は新しい見出しのものになる（前のものが残らない）', () => {
    const s = stage('<h1 data-y="0">あ</h1><h2 data-y="100">い</h2>');
    const o = make(s);
    o.setVisible(true);
    const [first, second] = s.rows();
    const view = (): (string | undefined)[][] => s.rows().map((r) => [r.textContent ?? '', r.dataset['level'], r.title]);

    // 増える: 前からある 2 行は、文字も深さも替わる
    s.preview.innerHTML = '<h3 data-y="0">か</h3><h1 data-y="100">き</h1><h6 data-y="200">く</h6>';
    o.refresh();
    expect(s.rows()[0]).toBe(first);
    expect(s.rows()[1]).toBe(second);
    expect(view()).toEqual([
      ['か', '3', 'か'],
      ['き', '1', 'き'],
      ['く', '6', 'く'],
    ]);

    // 減る: 残った行は、文字も深さも替わり、外した行は目次に残らない
    s.preview.innerHTML = '<h5 data-y="0">さ</h5><h2 data-y="100"><img alt="絵"></h2>';
    o.refresh();
    expect(s.rows()[0]).toBe(first);
    expect(s.rows()[1]).toBe(second);
    expect(view()).toEqual([
      ['さ', '5', 'さ'],
      ['絵', '2', '絵'],
    ]);
    expect(s.root.textContent).toBe('さ絵');

    // 文字の無い見出しへ: 前の文字が title に残らない
    s.preview.innerHTML = '<h4 data-y="0"></h4>';
    o.refresh();
    expect(s.rows()[0]).toBe(first);
    expect(view()).toEqual([['（文字の無い見出し）', '4', '（文字の無い見出し）']]);
  });
});

// ================================================================ 隠している間
describe('隠している間は、見出しを調べない（§5.2、§6 T04 うまくいかない場合）', () => {
  /** 見出しを探す・測るのに使える道を見張る */
  const watch = (s: Stage): (() => number) => {
    const spies = [
      vi.spyOn(s.preview, 'querySelectorAll'),
      vi.spyOn(s.preview, 'querySelector'),
      vi.spyOn(s.preview, 'getElementsByTagName'),
      vi.spyOn(s.preview, 'getElementsByClassName'),
      vi.spyOn(document, 'createTreeWalker'),
      vi.spyOn(document, 'createNodeIterator'),
      vi.spyOn(document, 'querySelectorAll'),
    ];
    const rect = vi.mocked(Element.prototype.getBoundingClientRect);
    const rectBefore = rect.mock.calls.length;
    const before = spies.map((sp) => sp.mock.calls.length);
    return () => spies.reduce((n, sp, i) => n + sp.mock.calls.length - before[i]!, 0) + rect.mock.calls.length - rectBefore;
  };

  it('一度も出していないとき、refresh・スクロールでは見出しを調べず、行も作らない', () => {
    const s = stage('<h1 data-y="0">あ</h1><h2 data-y="100">い</h2>');
    const o = make(s);
    const used = watch(s);
    o.refresh();
    s.scroller.dispatchEvent(new Event('scroll'));
    o.refresh();
    expect(used()).toBe(0);
    expect(s.root.hidden).toBe(true);
    expect(s.rows()).toEqual([]);
  });

  it('出してから隠すと、その後の refresh・スクロールでは見出しを調べない', () => {
    const s = stage('<h1 data-y="0">あ</h1>');
    const o = make(s);
    o.setVisible(true);
    o.setVisible(false);
    const used = watch(s);
    s.preview.innerHTML = '<h2 data-y="0">替わった</h2>';
    o.refresh();
    s.scroller.dispatchEvent(new Event('scroll'));
    o.refresh();
    expect(used()).toBe(0);
    expect(s.root.hidden).toBe(true);
  });

  it('隠している間に本文が替わっても、出したときに今の本文の見出しで作る', () => {
    const s = stage('<h1 data-y="0">古い</h1>');
    const o = make(s);
    o.setVisible(true);
    o.setVisible(false);
    s.preview.innerHTML = '<h2 data-y="0">新しい</h2><h3 data-y="10">二つ目</h3>';
    o.refresh();
    o.setVisible(true);
    expect(s.texts()).toEqual(['新しい', '二つ目']);
  });

  it('refresh を一度も呼ばずに出しても、今の本文の見出しで作る', () => {
    const s = stage('<h1 data-y="0">あ</h1>');
    const o = make(s);
    s.preview.innerHTML = '<h2 data-y="0">後から入った</h2>';
    o.setVisible(true);
    expect(s.texts()).toEqual(['後から入った']);
  });
});

// ================================================================ 押したとき
describe('押したとき（§5.2「押したとき」、§6 T04 うまくいく場合）', () => {
  it('押した見出しの上端（スクロールする中身の上端からの px）を onJump に 1 回だけ渡す', () => {
    const s = stage('<h1 data-y="0">あ</h1><h2 data-y="400">い</h2><h2 data-y="900">う</h2>');
    const onJump = vi.fn();
    make(s, onJump).setVisible(true);
    s.rows()[1]!.click();
    expect(onJump).toHaveBeenCalledTimes(1);
    expect(onJump).toHaveBeenLastCalledWith(400);
  });

  it('今スクロールしていても、渡すのは中身の上端からの位置（rect.top − 表示画面の上端 + scrollTop）', () => {
    const s = stage('<h1 data-y="0">あ</h1><h2 data-y="400">い</h2><h2 data-y="900">う</h2>');
    const onJump = vi.fn();
    make(s, onJump).setVisible(true);
    s.setScrollTop(650);
    s.rows()[2]!.click();
    expect(onJump).toHaveBeenLastCalledWith(900);
    s.rows()[0]!.click();
    expect(onJump).toHaveBeenLastCalledWith(0);
    expect(onJump).toHaveBeenCalledTimes(2);
  });

  it('後ろの見出しから前の見出しへ、前から後ろへ、どちらの順に押しても、その見出しの位置', () => {
    const s = stage('<h1 data-y="0">あ</h1><h2 data-y="400">い</h2><h2 data-y="900">う</h2>');
    const got: number[] = [];
    make(s, (top) => {
      got.push(top);
      s.setScrollTop(top);
    }).setVisible(true);
    s.rows()[2]!.click();
    s.rows()[1]!.click();
    s.rows()[0]!.click();
    s.rows()[2]!.click();
    expect(got).toEqual([900, 400, 0, 900]);
  });

  it('末尾に近い見出しでも、見出しの上端をそのまま渡す（動ける所までにするのは、動かす側）', () => {
    // 中身 3000、見える高さ 500 なので、scrollTop は 2500 まで
    const s = stage('<h1 data-y="0">あ</h1><h2 data-y="2900">最後</h2>');
    const onJump = vi.fn();
    make(s, onJump).setVisible(true);
    s.rows()[1]!.click();
    expect(onJump).toHaveBeenLastCalledWith(2900);
  });

  it('描き直して行を使い回した後に押すと、新しい本文の見出しの位置を渡す', () => {
    const s = stage('<h1 data-y="0">あ</h1><h2 data-y="400">い</h2>');
    const onJump = vi.fn();
    const o = make(s, onJump);
    o.setVisible(true);
    const second = s.rows()[1]!;
    s.preview.innerHTML = '<h1 data-y="0">あ</h1><h2 data-y="1200">い</h2>';
    o.refresh();
    expect(s.rows()[1]).toBe(second);
    second.click();
    expect(onJump).toHaveBeenLastCalledWith(1200);
  });

  it('同じ文字の見出しが 2 つあっても、押した方の位置を渡す', () => {
    const s = stage('<h2 data-y="100">同じ</h2><h2 data-y="800">同じ</h2>');
    const onJump = vi.fn();
    make(s, onJump).setVisible(true);
    s.rows()[1]!.click();
    expect(onJump).toHaveBeenLastCalledWith(800);
    s.rows()[0]!.click();
    expect(onJump).toHaveBeenLastCalledWith(100);
  });

  it('閉じた <details> の中の見出しは、外側まで全部開いてから測る。関係の無い details は閉じたまま', () => {
    const s = stage(
      '<h1 data-y="0">あ</h1>' +
        '<details id="outer"><summary>外</summary><details id="inner"><summary>中</summary><h2 data-y="700">奥</h2></details></details>' +
        '<details id="other"><summary>別</summary><h3 data-y="1500">別の中</h3></details>',
    );
    const onJump = vi.fn();
    make(s, onJump).setVisible(true);
    s.setScrollTop(300);
    s.rows()[1]!.click();
    expect(onJump).toHaveBeenCalledTimes(1);
    expect(onJump).toHaveBeenLastCalledWith(700);
    expect((s.preview.querySelector('#outer') as HTMLDetailsElement).open).toBe(true);
    expect((s.preview.querySelector('#inner') as HTMLDetailsElement).open).toBe(true);
    expect((s.preview.querySelector('#other') as HTMLDetailsElement).open).toBe(false);
  });

  it('外側だけ開いていて内側が閉じていても、内側を開いてから測る', () => {
    const s = stage(
      '<details id="outer" open><summary>外</summary><details id="inner"><summary>中</summary><h2 data-y="350">奥</h2></details></details>',
    );
    const onJump = vi.fn();
    make(s, onJump).setVisible(true);
    s.rows()[0]!.click();
    expect(onJump).toHaveBeenLastCalledWith(350);
    expect((s.preview.querySelector('#inner') as HTMLDetailsElement).open).toBe(true);
    expect((s.preview.querySelector('#outer') as HTMLDetailsElement).open).toBe(true);
  });
});
