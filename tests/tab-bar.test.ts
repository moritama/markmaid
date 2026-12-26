import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TabInfo } from '../src/core/tabs';
import { createTabBar } from '../src/ui/tab-bar';

// 指示書 §3.3（src/ui/tab-bar.ts）と §6 T02 の受け入れ条件（タブの列が出る、ファイル名の中の HTML が要素にならない）。
// 要素の id・クラス・属性は §3.3 で固定されたもの。文言の細部（● の後ろの空白など）には頼らない。

const info = (id: number, o: Partial<TabInfo> = {}): TabInfo => ({
  id,
  name: `${id}.md`,
  hint: null,
  path: `/docs/${id}.md`,
  dirty: false,
  ...o,
});

let mounted: HTMLElement[] = [];
afterEach(() => {
  for (const el of mounted) el.remove();
  mounted = [];
});

/** index.html と同じく、隠していない要素から始めても作った直後に隠れることを確かめるため、hidden を外しておく */
const setup = () => {
  const bar = document.createElement('nav');
  bar.id = 'tab-bar';
  bar.hidden = false;
  document.body.append(bar);
  mounted.push(bar);
  const onActivate = vi.fn((_id: number): void => {});
  const onClose = vi.fn((_id: number): void => {});
  const tabBar = createTabBar(bar, { onActivate, onClose });
  const labels = (): HTMLElement[] => [...bar.querySelectorAll<HTMLElement>('.tab-label')];
  const closes = (): HTMLElement[] => [...bar.querySelectorAll<HTMLElement>('.tab-close')];
  return { bar, tabBar, onActivate, onClose, labels, closes };
};

const middleClick = (el: HTMLElement, button = 1): void => {
  el.dispatchEvent(new MouseEvent('auxclick', { button, bubbles: true, cancelable: true }));
};

describe('出す・隠す（§3.3「タブが 1 つのときは hidden（作った直後も hidden）」）', () => {
  it('作った直後は hidden', () => {
    const { bar } = setup();
    expect(bar.hidden).toBe(true);
  });

  it('0 件・1 件では hidden、2 件・3 件では出る。2 件から 1 件に減ると、また隠れる', () => {
    const { bar, tabBar, labels } = setup();
    tabBar.render([], 1);
    expect(bar.hidden).toBe(true);
    tabBar.render([info(1)], 1);
    expect(bar.hidden).toBe(true);
    tabBar.render([info(1), info(2)], 2);
    expect(bar.hidden).toBe(false);
    expect(labels()).toHaveLength(2);
    tabBar.render([info(1), info(2), info(3)], 2);
    expect(bar.hidden).toBe(false);
    expect(labels()).toHaveLength(3);
    tabBar.render([info(2)], 2);
    expect(bar.hidden).toBe(true);
  });

  it('描き直しても、前のタブの要素が残らない（ボタンの数はいつもタブの数）', () => {
    const { tabBar, labels, closes } = setup();
    tabBar.render([info(1), info(2), info(3)], 1);
    tabBar.render([info(1), info(3)], 3);
    tabBar.render([info(1), info(3)], 1);
    expect(labels()).toHaveLength(2);
    expect(closes()).toHaveLength(2);
    expect(labels()[0]!.textContent).toContain('1.md');
    expect(labels()[1]!.textContent).toContain('3.md');
  });
});

describe('タブの中身（§3.3）', () => {
  it('並びは渡した順。見ているタブだけ aria-pressed="true"、ほかは "false"', () => {
    const { tabBar, labels } = setup();
    tabBar.render([info(4, { name: 'b.md' }), info(8, { name: 'a.md' }), info(6, { name: 'c.md' })], 8);
    expect(labels().map((l) => l.textContent)).toEqual([
      expect.stringContaining('b.md'),
      expect.stringContaining('a.md'),
      expect.stringContaining('c.md'),
    ]);
    expect(labels().map((l) => l.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    // 見ているタブが変わったら、印も移る
    tabBar.render([info(4, { name: 'b.md' }), info(8, { name: 'a.md' }), info(6, { name: 'c.md' })], 6);
    expect(labels().map((l) => l.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true']);
  });

  it('切り替えと閉じるは、どちらもボタン。閉じるボタンの aria-label に、そのタブのファイル名を含む', () => {
    const { tabBar, labels, closes } = setup();
    tabBar.render([info(1, { name: 'メモ.md' }), info(2, { name: 'readme.md' })], 1);
    for (const el of [...labels(), ...closes()]) expect(el.tagName).toBe('BUTTON');
    expect(closes()).toHaveLength(2);
    expect(closes()[0]!.getAttribute('aria-label')).toContain('メモ.md');
    expect(closes()[1]!.getAttribute('aria-label')).toContain('readme.md');
  });

  it('未保存のタブだけ、名前の前に ● が付く', () => {
    const { tabBar, labels } = setup();
    tabBar.render([info(1, { name: 'a.md', dirty: true }), info(2, { name: 'b.md' })], 2);
    const dirty = labels()[0]!.textContent ?? '';
    expect(dirty).toContain('●');
    expect(dirty.indexOf('●')).toBeLessThan(dirty.indexOf('a.md'));
    expect(labels()[1]!.textContent).not.toContain('●');
    // 保存して未保存でなくなったら、印が消える
    tabBar.render([info(1, { name: 'a.md' }), info(2, { name: 'b.md' })], 2);
    expect(labels()[0]!.textContent).not.toContain('●');
  });

  it('hint は名前の後ろの .tab-hint に出す。hint が null のタブには出さない', () => {
    const { tabBar, labels } = setup();
    tabBar.render(
      [
        info(1, { name: 'a.md', hint: 'x' }),
        info(2, { name: 'a.md', hint: 'p/docs', dirty: true }),
        info(3, { name: 'b.md', hint: null }),
      ],
      1,
    );
    const [first, second, third] = labels();
    expect(first!.querySelector('.tab-hint')?.textContent).toContain('x');
    expect(second!.querySelector('.tab-hint')?.textContent).toContain('p/docs');
    const text = second!.textContent ?? '';
    expect(text.indexOf('a.md')).toBeLessThan(text.indexOf('p/docs'));
    expect(text.indexOf('●')).toBeLessThan(text.indexOf('a.md'));
    // null の hint は、空の要素も含めて文字を出さない
    expect(third!.querySelector('.tab-hint')?.textContent ?? '').toBe('');
    expect(third!.textContent).toContain('b.md');
    expect(third!.textContent).not.toContain('null');
  });
});

describe('ファイル名の中の HTML が要素にならない（§6 T02「うまくいかない場合」、H3）', () => {
  it('名前と hint の HTML は、文字のまま出る。aria-label にも文字のまま入る', () => {
    const { bar, tabBar, labels, closes } = setup();
    const name = '<img src=x onerror="alert(1)">.md';
    const hint = '<b>太字</b>';
    tabBar.render([info(1, { name, hint, dirty: true }), info(2, { name: '<script>x</script>.md' })], 1);
    expect(bar.querySelector('img, b, script')).toBeNull();
    expect(labels()[0]!.textContent).toContain(name);
    expect(labels()[0]!.textContent).toContain(hint);
    expect(labels()[1]!.textContent).toContain('<script>x</script>.md');
    expect(closes()[0]!.getAttribute('aria-label')).toContain(name);
  });
});

describe('押す・閉じる（§3.3「押すと onActivate、× と中ボタンのクリックで onClose。閉じるときに onActivate を呼ばない」）', () => {
  it('タブを押すと、その id で onActivate を 1 回呼ぶ。onClose は呼ばない', () => {
    const { tabBar, labels, onActivate, onClose } = setup();
    tabBar.render([info(7), info(9)], 7);
    labels()[1]!.click();
    expect(onActivate.mock.calls).toEqual([[9]]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('× を押すと、その id で onClose を 1 回呼ぶ。onActivate は呼ばない（見ていないタブでも、見ているタブでも）', () => {
    const { tabBar, closes, onActivate, onClose } = setup();
    tabBar.render([info(7), info(9)], 7);
    closes()[1]!.click();
    expect(onClose.mock.calls).toEqual([[9]]);
    closes()[0]!.click();
    expect(onClose.mock.calls).toEqual([[9], [7]]);
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('中ボタンのクリック（auxclick の button === 1）で onClose を 1 回呼ぶ。× の上でも 1 回だけ。onActivate は呼ばない', () => {
    const { tabBar, labels, closes, onActivate, onClose } = setup();
    tabBar.render([info(7), info(9)], 7);
    middleClick(labels()[1]!);
    expect(onClose.mock.calls).toEqual([[9]]);
    middleClick(closes()[0]!);
    expect(onClose.mock.calls).toEqual([[9], [7]]);
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('右ボタン（auxclick の button === 2）では閉じない・切り替えない', () => {
    const { tabBar, labels, closes, onActivate, onClose } = setup();
    tabBar.render([info(7), info(9)], 7);
    middleClick(labels()[1]!, 2);
    middleClick(closes()[1]!, 2);
    expect(onClose).not.toHaveBeenCalled();
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('何度描き直しても、1 回押せば 1 回だけ呼ぶ（古い受け手が残らない）', () => {
    const { tabBar, labels, closes, onActivate, onClose } = setup();
    for (let i = 0; i < 3; i += 1) tabBar.render([info(1), info(2)], 1);
    labels()[1]!.click();
    closes()[0]!.click();
    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('見ているタブを見えるようにする（§3.3「jsdom には scrollIntoView が無いので ?. で呼ぶ」）', () => {
  afterEach(() => {
    delete (Element.prototype as unknown as Record<string, unknown>)['scrollIntoView'];
  });

  it('scrollIntoView が無くても、描くときに例外にならない', () => {
    expect('scrollIntoView' in Element.prototype).toBe(false);
    const { tabBar } = setup();
    expect(() => tabBar.render([info(1), info(2), info(3)], 3)).not.toThrow();
  });

  it('scrollIntoView があれば、見ているタブ（の要素か、それを含む要素）で呼ぶ', () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
    const { tabBar, labels } = setup();
    tabBar.render([info(1), info(2), info(3)], 2);
    expect(scrollIntoView).toHaveBeenCalled();
    const active = labels()[1]!;
    const targets = scrollIntoView.mock.contexts as Element[];
    expect(targets.some((el) => el === active || el.contains(active) || active.contains(el))).toBe(true);
    // ほかのタブだけを含む要素では呼ばない
    const others = [labels()[0]!, labels()[2]!];
    expect(targets.some((el) => others.some((o) => (el === o || el.contains(o)) && !el.contains(active)))).toBe(false);
  });
});
