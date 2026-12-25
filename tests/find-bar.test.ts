import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFindBar, createFinder, type FindBar } from '../src/ui/find';

// T08（指示書 §4.5「検索欄」と §6 T08）: createFindBar は bar の中に入力欄・件数・ボタンを作る

let root: HTMLElement;
let el: HTMLElement;
let bar: FindBar;

beforeEach(() => {
  root = document.createElement('main');
  el = document.createElement('div');
  // index.html では hidden が付いているが、付いていなくても初めは隠れる
  el.hidden = false;
  document.body.replaceChildren(root, el);
});

afterEach(() => {
  document.body.replaceChildren();
});

const setup = (html: string): FindBar => {
  root.innerHTML = html;
  bar = createFindBar(el, createFinder(root));
  return bar;
};
const input = (): HTMLInputElement => el.querySelector('input')!;
/** 件数の表示（空白は数えない。「3 / 12」と「3/12」は同じ） */
const count = (): string => (el.querySelector('.find-count')?.textContent ?? '').replace(/\s/g, '');
const type = (v: string): void => {
  input().value = v;
  input().dispatchEvent(new Event('input', { bubbles: true }));
};
const press = (key: string, init: KeyboardEventInit = {}): void => {
  input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
};
const click = (selector: string): void => el.querySelector<HTMLElement>(selector)!.click();
const hitMarks = (): Element[] => [...root.querySelectorAll('mark.find-hit')];
const currentText = (): string =>
  [...root.querySelectorAll('.find-current')].map((m) => m.textContent ?? '').join('');

describe('作った直後と、欄の部品', () => {
  it('初めは bar.hidden が true で、isOpen は false。何も探さない', () => {
    const html = '<p>猫</p>';
    setup(html);
    expect(el.hidden).toBe(true);
    expect(bar.isOpen()).toBe(false);
    expect(root.innerHTML).toBe(html);
  });

  it('入力欄（aria-label 付き）、件数 .find-count（aria-live="polite"）、ボタン .find-prev・.find-next・.find-close がある', () => {
    setup('<p>猫</p>');
    expect(el.querySelectorAll('input')).toHaveLength(1);
    expect(input().getAttribute('aria-label')?.trim()).toBeTruthy();
    expect(el.querySelector('.find-count')?.getAttribute('aria-live')).toBe('polite');
    for (const s of ['.find-prev', '.find-next', '.find-close']) {
      expect(el.querySelector(s)?.tagName, s).toBe('BUTTON');
    }
  });
});

describe('open', () => {
  it('欄を出して、入力欄にフォーカスする。語が空なら件数に何も出さない', () => {
    setup('<p>猫</p>');
    bar.open();
    expect(el.hidden).toBe(false);
    expect(bar.isOpen()).toBe(true);
    expect(document.activeElement).toBe(input());
    expect(count()).toBe('');
    expect(hitMarks()).toHaveLength(0);
  });

  it('前の語を全部選んだ状態にして、探し直す', () => {
    setup('<p>猫 猫</p>');
    bar.open();
    type('猫');
    bar.close();
    root.innerHTML = '<p>猫 猫 猫</p>';
    bar.open();
    expect(input().value).toBe('猫');
    expect([input().selectionStart, input().selectionEnd]).toEqual([0, 1]);
    expect(count()).toBe('1/3');
    expect(hitMarks()).toHaveLength(3);
  });

  it('開いたまま、もう一度 open しても mark は二重にならない', () => {
    setup('<p>ab ab</p>');
    bar.open();
    type('ab');
    bar.open();
    expect(hitMarks()).toHaveLength(2);
    expect(root.querySelector('mark mark')).toBeNull();
    expect(document.activeElement).toBe(input());
  });
});

describe('入力のたびに探す・件数の表示', () => {
  it('当たれば「今 / 全部」、0 件は「見つかりません」、空にすると何も出さず色も外れる', () => {
    const html = '<p>Find FIND find</p>';
    setup(html);
    bar.open();
    type('find');
    expect(count()).toBe('1/3');
    expect(hitMarks()).toHaveLength(3);
    type('fin');
    expect(count()).toBe('1/3');
    type('findx');
    expect(count()).toContain('見つかりません');
    expect(hitMarks()).toHaveLength(0);
    type('FIND');
    expect(count()).toBe('1/3');
    type('');
    expect(count()).toBe('');
    expect(root.innerHTML).toBe(html);
  });

  it('1 件は 1 / 1', () => {
    setup('<p>only</p>');
    bar.open();
    type('only');
    expect(count()).toBe('1/1');
  });

  it('1,000 件で止まったら「1 / 1000+」', () => {
    setup(`<p>${'猫'.repeat(1200)}</p>`);
    bar.open();
    type('猫');
    expect(count()).toBe('1/1000+');
    expect(hitMarks()).toHaveLength(1000);
  });

  it('999 件は「1 / 999」（+ を付けない）', () => {
    setup(`<p>${'猫 '.repeat(999)}</p>`);
    bar.open();
    type('猫');
    expect(count()).toBe('1/999');
  });

  it('( だけ・a.c の語でも失敗しない', () => {
    setup('<p>abc (x)</p>');
    bar.open();
    type('(');
    expect(count()).toBe('1/1');
    type('a.c');
    expect(count()).toContain('見つかりません');
  });
});

describe('キー', () => {
  it('Enter で次、最後の次は 1 件目、Shift+Enter で前（1 件目の前は最後）', () => {
    setup('<p>猫 猫 猫</p>');
    bar.open();
    type('猫');
    press('Enter');
    expect(count()).toBe('2/3');
    press('Enter');
    expect(count()).toBe('3/3');
    press('Enter');
    expect(count()).toBe('1/3');
    press('Enter', { shiftKey: true });
    expect(count()).toBe('3/3');
    press('Enter', { shiftKey: true });
    expect(count()).toBe('2/3');
    expect(root.querySelectorAll('.find-current')).toHaveLength(1);
  });

  it('Enter で動くと、今の 1 件の色（find-current）も動く', () => {
    setup('<p>前</p><p><strong>太字</strong>の文字</p><p>太字の<em>文字</em></p>');
    bar.open();
    type('太字の文字');
    expect(count()).toBe('1/2');
    const first = root.querySelector('.find-current');
    press('Enter');
    expect(currentText()).toBe('太字の文字');
    expect(root.querySelector('p:last-child .find-current')).not.toBeNull();
    expect(root.querySelector('.find-current')).not.toBe(first);
  });

  it('日本語の変換を決める Enter（isComposing、または keyCode 229）では動かない', () => {
    setup('<p>猫 猫</p>');
    bar.open();
    type('猫');
    press('Enter', { isComposing: true });
    expect(count()).toBe('1/2');
    // WKWebView では、変換を決める Enter の isComposing が false で届くことがある
    press('Enter', { keyCode: 229 });
    expect(count()).toBe('1/2');
    press('Enter', { shiftKey: true, isComposing: true });
    press('Enter', { shiftKey: true, keyCode: 229 });
    expect(count()).toBe('1/2');
    press('Enter');
    expect(count()).toBe('2/2');
  });

  it('0 件・空の語で Enter と Shift+Enter を押しても失敗しない', () => {
    const html = '<p>猫</p>';
    setup(html);
    bar.open();
    expect(() => {
      press('Enter');
      press('Enter', { shiftKey: true });
    }).not.toThrow();
    expect(count()).toBe('');
    type('犬');
    expect(() => {
      press('Enter');
      press('Enter', { shiftKey: true });
    }).not.toThrow();
    expect(count()).toContain('見つかりません');
    expect(root.innerHTML).toBe(html);
  });

  it('Esc で閉じ、画面の HTML が開く前と同じに戻る', () => {
    const html = '<p>猫 <strong>猫</strong>の 猫</p>';
    setup(html);
    bar.open();
    type('猫の');
    press('Enter');
    press('Escape');
    expect(el.hidden).toBe(true);
    expect(bar.isOpen()).toBe(false);
    expect(root.innerHTML).toBe(html);
  });

  it('変換中の Esc（isComposing、または keyCode 229）では閉じない', () => {
    setup('<p>猫 猫</p>');
    bar.open();
    type('猫');
    press('Escape', { isComposing: true });
    press('Escape', { keyCode: 229 });
    expect(bar.isOpen()).toBe(true);
    expect(el.hidden).toBe(false);
    expect(hitMarks()).toHaveLength(2);
  });
});

describe('ボタン', () => {
  it('.find-next で次、.find-prev で前へ動き、端で回る', () => {
    setup('<p>猫 猫</p>');
    bar.open();
    type('猫');
    click('.find-next');
    expect(count()).toBe('2/2');
    click('.find-next');
    expect(count()).toBe('1/2');
    click('.find-prev');
    expect(count()).toBe('2/2');
    click('.find-prev');
    expect(count()).toBe('1/2');
  });

  it('.find-close で閉じ、色をすべて外す', () => {
    const html = '<p>猫 猫</p>';
    setup(html);
    bar.open();
    type('猫');
    click('.find-close');
    expect(el.hidden).toBe(true);
    expect(bar.isOpen()).toBe(false);
    expect(root.innerHTML).toBe(html);
  });

  it('0 件で .find-next・.find-prev を押しても失敗しない', () => {
    setup('<p>猫</p>');
    bar.open();
    type('犬');
    expect(() => {
      click('.find-next');
      click('.find-prev');
    }).not.toThrow();
    expect(count()).toContain('見つかりません');
  });
});

describe('close と refresh', () => {
  it('close で色をすべて外し、閉じている間の refresh は色を付けない', () => {
    const html = '<p>猫 猫</p>';
    setup(html);
    bar.open();
    type('猫');
    bar.close();
    expect(root.innerHTML).toBe(html);
    bar.refresh();
    expect(root.innerHTML).toBe(html);
    root.innerHTML = '<p>猫 猫 猫</p>';
    bar.refresh();
    expect(hitMarks()).toHaveLength(0);
  });

  it('閉じたままの close も失敗しない', () => {
    setup('<p>猫</p>');
    expect(() => {
      bar.close();
      bar.close();
    }).not.toThrow();
    expect(el.hidden).toBe(true);
  });

  it('開いたまま描き直されたら、refresh で新しい内容に色が付き、件数と番号も新しくなる', () => {
    setup('<p>猫 猫 猫</p>');
    bar.open();
    type('猫');
    press('Enter');
    press('Enter');
    expect(count()).toBe('3/3');
    root.innerHTML = '<p>猫 犬 猫 猫 猫</p>';
    bar.refresh();
    expect(hitMarks()).toHaveLength(4);
    expect(count()).toBe('3/4');
    root.innerHTML = '<p>猫</p>';
    bar.refresh();
    expect(count()).toBe('1/1');
    root.innerHTML = '<p>犬</p>';
    bar.refresh();
    expect(count()).toContain('見つかりません');
    expect(bar.isOpen()).toBe(true);
  });

  it('開いていて語が空のときの refresh は、何もしない', () => {
    const html = '<p>猫</p>';
    setup(html);
    bar.open();
    bar.refresh();
    expect(root.innerHTML).toBe(html);
    expect(count()).toBe('');
  });
});
