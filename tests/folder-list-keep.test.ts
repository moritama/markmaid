import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TreeNote, TreeRow } from '../src/core/folder-tree';
import { createFolderList, type FolderList } from '../src/ui/folder-list';

// 指示書 §6 T09（一覧の読み直しで、押している行を作り直さない）と §4.5。設計メモ T09「テスト一覧」。
// jsdom では、行を外して入れ直しても click() は届くので、「一度も外されていない」ことを
// MutationObserver の removedNodes で確かめる（§6 T09「注意」）。

type Item = TreeRow | TreeNote;

const file = (relative: string, depth = relative.split('/').length - 1): TreeRow => ({
  name: relative.split('/').pop() ?? relative,
  relative,
  path: `/r/${relative}`,
  kind: 'file',
  depth,
  expanded: false,
});
const dir = (relative: string, expanded = false, depth = relative.split('/').length - 1): TreeRow => ({
  ...file(relative, depth),
  kind: 'folder',
  expanded,
});
const note = (relative: string, depth: number, message: string): TreeNote => ({ relative, depth, message });

let root: HTMLElement;
let onToggle: ReturnType<typeof vi.fn<(relative: string) => void>>;
let onOpen: ReturnType<typeof vi.fn<(relative: string) => void>>;
let list: FolderList;
let watch: MutationObserver;

beforeEach(() => {
  root = document.createElement('nav');
  document.body.append(root);
  onToggle = vi.fn<(relative: string) => void>();
  onOpen = vi.fn<(relative: string) => void>();
  list = createFolderList(root, { onToggle, onOpen });
  watch = new MutationObserver(() => {});
  watch.observe(root, { childList: true, subtree: true });
});

afterEach(() => {
  watch.disconnect();
  document.body.replaceChildren();
});

/** 前に呼んでから、一覧の中で起きた変化（外された・足された節）。 */
const changes = (): { removed: Node[]; added: Node[] } => {
  const records = watch.takeRecords();
  return {
    removed: records.flatMap((r) => [...r.removedNodes]),
    added: records.flatMap((r) => [...r.addedNodes]),
  };
};
/** 要素そのものか、それを含む要素が、外された節の中にあるか。 */
const detached = (removed: Node[], el: Node): boolean => removed.some((n) => n === el || n.contains(el));
/** 節の中のボタンの数（節そのものがボタンでも数える）。 */
const countButtons = (nodes: Node[]): number =>
  nodes.reduce((sum, n) => (n instanceof Element ? sum + (n.matches('button') ? 1 : 0) + n.querySelectorAll('button').length : sum), 0);

const rowButtons = (): HTMLButtonElement[] => [...root.querySelectorAll<HTMLButtonElement>('button[data-relative]')];
const byRelative = (relative: string, kind?: 'folder' | 'file'): HTMLButtonElement => {
  const found = rowButtons().filter((b) => b.dataset.relative === relative && (kind === undefined || b.dataset.kind === kind));
  if (found.length !== 1) throw new Error(`${relative} のボタンが ${found.length} 個`);
  return found[0]!;
};
const order = (): string[] => rowButtons().map((b) => `${b.dataset.kind}:${b.dataset.relative}`);
const expectedOrder = (rows: Item[]): string[] => rows.filter((r): r is TreeRow => !('message' in r)).map((r) => `${r.kind}:${r.relative}`);

/** 一覧の見た目（要素の種類・属性・文字）。属性の順番には頼らない。 */
const snapshot = (el: HTMLElement): string[] =>
  [...el.querySelectorAll('*')].map((e) => {
    const attrs = [...e.attributes].map((a) => `${a.name}=${a.value}`).sort();
    return `${e.tagName}|${attrs.join(' ')}|${e.children.length === 0 ? (e.textContent ?? '') : ''}`;
  });
/** 同じ引数で、新しい一覧に 1 回だけ描いたときの見た目。 */
const fresh = (name: string, rows: Item[], activePath: string | null): string[] => {
  const other = document.createElement('nav');
  document.body.append(other);
  createFolderList(other, { onToggle: vi.fn(), onOpen: vi.fn() }).render(name, rows, activePath);
  const result = snapshot(other);
  other.remove();
  return result;
};

const BASE: Item[] = [dir('a'), dir('z'), file('b.md'), file('d.md'), file('f.md')];
// a を広げ、前・間・後ろにファイルが増え、d.md が消えた
const GROWN: Item[] = [
  dir('0'),
  dir('a', true),
  file('a/x.md'),
  note('a', 1, '一部だけを表示しています'),
  dir('z'),
  file('b.md'),
  file('c.md'),
  file('f.md'),
  file('g.md'),
];

// ---------------------------------------------------------------- うまくいく場合

describe('残る行は、同じ要素のまま、一度も外さない（§6 T09「内容」）', () => {
  it('中身が同じ読み直し（行が 1 件）', () => {
    const rows = [file('one.md')];
    list.render('文書', rows, null);
    const before = byRelative('one.md');
    changes();
    list.render('文書', rows, null);
    expect(byRelative('one.md')).toBe(before);
    expect(detached(changes().removed, before)).toBe(false);
  });

  it('中身が同じ読み直し（行が複数。知らせもある）', () => {
    const rows: Item[] = [dir('a', true), note('a', 1, '読めません'), dir('z'), file('b.md'), file('c.md')];
    list.render('文書', rows, '/r/b.md');
    const before = rowButtons();
    changes();
    list.render('文書', rows, '/r/b.md');
    const { removed } = changes();
    expect(rowButtons()).toEqual(before);
    for (const b of before) expect(detached(removed, b), b.dataset.relative).toBe(false);
  });

  it('行が増えても減っても、残る行（kind と relative が同じ）は外さない。並びは渡した順', () => {
    list.render('文書', BASE, null);
    const kept = ['a', 'z', 'b.md', 'f.md'].map((r) => byRelative(r));
    changes();
    list.render('文書', GROWN, null);
    const { removed } = changes();
    expect(order()).toEqual(expectedOrder(GROWN));
    for (const b of kept) expect(detached(removed, b), b.dataset.relative).toBe(false);
    expect(['a', 'z', 'b.md', 'f.md'].map((r) => byRelative(r))).toEqual(kept);
  });

  it('知らせは、渡した位置（広げたフォルダの中身と、次の行の間）に出る', () => {
    list.render('文書', BASE, null);
    list.render('文書', GROWN, null);
    const text = root.textContent ?? '';
    expect(text.indexOf('x.md')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('x.md')).toBeLessThan(text.indexOf('一部だけを表示しています'));
    expect(text.indexOf('一部だけを表示しています')).toBeLessThan(text.indexOf('b.md'));
  });

  it('広げてから閉じる（増えてから減る）: 残る行は外さず、消えた行と知らせは残らない', () => {
    list.render('文書', BASE, null);
    const kept = ['a', 'z', 'b.md', 'f.md'].map((r) => byRelative(r));
    changes();
    // 2 回目（増える）と 3 回目（減る）の両方を通じて、外されていないこと
    list.render('文書', GROWN, null);
    expect(['a', 'z', 'b.md', 'f.md'].map((r) => byRelative(r))).toEqual(kept);
    list.render('文書', BASE.filter((r) => r.relative !== 'd.md'), null);
    const { removed } = changes();
    expect(order()).toEqual(['folder:a', 'folder:z', 'file:b.md', 'file:f.md']);
    expect(root.textContent).not.toContain('一部だけを表示しています');
    for (const b of kept) {
      expect(detached(removed, b), b.dataset.relative).toBe(false);
      expect(b.isConnected, b.dataset.relative).toBe(true);
    }
    ['a', 'z', 'b.md', 'f.md'].forEach((r, i) => expect(byRelative(r), r).toBe(kept[i]));
  });

  it('閉じてから広げる（減ってから増える。上と逆の順）: 残る行は外さない', () => {
    list.render('文書', GROWN, null);
    const kept = ['a', 'z', 'b.md', 'f.md'].map((r) => byRelative(r));
    changes();
    // 2 回目（減る）と 3 回目（増える）の両方を通じて、外されていないこと
    list.render('文書', BASE, null);
    expect(['a', 'z', 'b.md', 'f.md'].map((r) => byRelative(r))).toEqual(kept);
    list.render('文書', GROWN, null);
    const { removed } = changes();
    expect(order()).toEqual(expectedOrder(GROWN));
    for (const b of kept) {
      expect(detached(removed, b), b.dataset.relative).toBe(false);
      expect(b.isConnected, b.dataset.relative).toBe(true);
    }
    ['a', 'z', 'b.md', 'f.md'].forEach((r, i) => expect(byRelative(r), r).toBe(kept[i]));
  });

  it('行が 0 件から増える・0 件に減る', () => {
    list.render('文書', [], null);
    expect(rowButtons()).toHaveLength(0);
    expect(root.textContent).toContain('文書');
    list.render('文書', BASE, null);
    expect(order()).toEqual(expectedOrder(BASE));
    list.render('文書', [], null);
    expect(rowButtons()).toHaveLength(0);
    expect(root.textContent).toContain('文書');
  });

  it('増えた行は、正しい場所に入る（先頭・間・最後・広げたフォルダの中）', () => {
    list.render('文書', [dir('m', true), file('m/k.md'), file('k.md')], null);
    const next: Item[] = [dir('a'), dir('m', true), file('m/a.md'), file('m/k.md'), file('m/z.md'), file('b.md'), file('k.md'), file('z.md')];
    list.render('文書', next, null);
    expect(order()).toEqual(expectedOrder(next));
    // フォルダの名前は、いちばん上
    expect((root.textContent ?? '').trimStart().startsWith('文書')).toBe(true);
  });
});

describe('押している間に読み直されても、離したときにその行が開く（§6 T09「うまくいく場合」）', () => {
  const press = (el: HTMLElement): void => {
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
  };
  const release = (el: HTMLElement): void => {
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    el.click();
  };

  it('中身が同じ読み直し', () => {
    list.render('文書', BASE, null);
    const pressed = byRelative('b.md');
    changes();
    press(pressed);
    list.render('文書', BASE, null);
    expect(detached(changes().removed, pressed)).toBe(false);
    expect(pressed.isConnected).toBe(true);
    release(pressed);
    expect(onOpen.mock.calls).toEqual([['b.md']]);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('ファイルが前にも後ろにも増えていても、同じ', () => {
    list.render('文書', BASE, null);
    const pressed = byRelative('f.md');
    changes();
    press(pressed);
    list.render('文書', GROWN, null);
    expect(detached(changes().removed, pressed)).toBe(false);
    release(pressed);
    expect(onOpen.mock.calls).toEqual([['f.md']]);
  });

  it('フォルダの行も、読み直しの間に外れず、離すと onToggle', () => {
    list.render('文書', BASE, null);
    const pressed = byRelative('z');
    changes();
    press(pressed);
    list.render('文書', GROWN, null);
    expect(detached(changes().removed, pressed)).toBe(false);
    release(pressed);
    expect(onToggle.mock.calls).toEqual([['z']]);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('フォーカスしていた行の前に行が増えても、フォーカスはその行のまま', () => {
    list.render('文書', BASE, null);
    const focused = byRelative('f.md');
    focused.focus();
    list.render('文書', GROWN, null);
    expect(document.activeElement).toBe(focused);
  });
});

describe('残した行の印と字下げは、新しい状態に直る（§6 T09「変わった属性だけを直し」）', () => {
  it('aria-expanded・aria-current・フォルダの名前が変わる', () => {
    list.render('文書', [dir('a'), file('b.md'), file('c.md')], '/r/b.md');
    const a = byRelative('a');
    const b = byRelative('b.md');
    const c = byRelative('c.md');
    changes();
    list.render('別の名前', [dir('a', true), file('b.md'), file('c.md')], '/r/c.md');
    // 印が外れる b.md・付く c.md も、同じ要素のまま
    expect(byRelative('a')).toBe(a);
    expect(byRelative('b.md')).toBe(b);
    expect(byRelative('c.md')).toBe(c);
    expect(a.getAttribute('aria-expanded')).toBe('true');
    expect(rowButtons().filter((e) => e.getAttribute('aria-current') === 'true').map((e) => e.dataset.relative)).toEqual(['c.md']);
    expect(b.hasAttribute('aria-current')).toBe(false);
    expect(root.textContent).toContain('別の名前');
    expect(root.textContent).not.toContain('文書');
    list.render('別の名前', [dir('a'), file('b.md'), file('c.md')], null);
    expect(a.getAttribute('aria-expanded')).toBe('false');
    expect(root.querySelector('[aria-current="true"]')).toBeNull();
    expect(byRelative('c.md')).toBe(c);
    const { removed } = changes();
    for (const e of [a, b, c]) expect(detached(removed, e), e.dataset.relative).toBe(false);
  });

  it('何回か描き直した後の見た目は、同じ引数で新しく 1 回描いたものと同じ（字下げ・印・知らせ）', () => {
    const steps: [string, Item[], string | null][] = [
      ['文書', BASE, '/r/b.md'],
      ['文書', GROWN, '/r/a/x.md'],
      // 同じ relative で、字下げ（depth）と名前が変わった
      ['文書', [dir('a', true, 0), { ...file('a/x.md', 3), name: '<i>x</i>.md' }, dir('z'), file('b.md')], '/r/b.md'],
      ['別', [dir('a'), dir('z', true), file('z/q.md'), note('z', 1, '<u>読めない</u>'), file('b.md')], null],
    ];
    for (const [name, rows, active] of steps) {
      // 前と後の両方にある行（kind と relative が同じ）は、印・字下げ・名前が変わっても同じ要素で、外されない
      const prev = new Map(rowButtons().map((e) => [`${e.dataset.kind}:${e.dataset.relative}`, e]));
      changes();
      list.render(name, rows, active);
      const { removed } = changes();
      for (const key of expectedOrder(rows)) {
        const old = prev.get(key);
        if (old === undefined) continue;
        expect(detached(removed, old), `${name} ${key}`).toBe(false);
        const [kind, ...rest] = key.split(':');
        expect(byRelative(rest.join(':'), kind as 'folder' | 'file'), `${name} ${key}`).toBe(old);
      }
      expect(snapshot(root), name).toEqual(fresh(name, rows, active));
    }
    expect(root.querySelector('i, u')).toBeNull();
  });

  it('同じ relative がファイルからフォルダに変わったら、フォルダの行として扱う', () => {
    list.render('文書', [dir('a'), file('b.md'), file('c.md')], '/r/b.md');
    list.render('文書', [dir('a'), dir('b.md'), file('c.md')], '/r/b.md');
    const b = byRelative('b.md');
    expect(b.dataset.kind).toBe('folder');
    expect(b.getAttribute('aria-expanded')).toBe('false');
    expect(b.getAttribute('aria-current')).not.toBe('true');
    b.click();
    expect(onToggle.mock.calls).toEqual([['b.md']]);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('同じ kind と relative の行が 2 つ渡されても、どちらもボタンになる', () => {
    list.render('文書', [file('b.md'), file('b.md')], null);
    expect(rowButtons()).toHaveLength(2);
    list.render('文書', [file('b.md'), file('b.md'), file('c.md')], null);
    expect(order()).toEqual(['file:b.md', 'file:b.md', 'file:c.md']);
  });

  it('残る行どうしの並びが入れ替わって渡されても（ふつうは起きない）、渡した順に並ぶ', () => {
    list.render('文書', [file('a.md'), file('b.md'), file('c.md')], null);
    const next = [file('c.md'), file('a.md'), file('d.md'), file('b.md')];
    list.render('文書', next, null);
    expect(order()).toEqual(expectedOrder(next));
  });
});

describe('2,000 行でも、変わった行だけを足し外しする（§6 T09「注意」）', () => {
  const many = (n: number): TreeRow[] => Array.from({ length: n }, (_, i) => file(`f${String(i).padStart(4, '0')}.md`));

  it('2,000 行の中で 1 つ増えて 1 つ消えると、外すボタンは 1 つ、足すボタンは 1 つ', () => {
    const rows = many(2000);
    list.render('文書', rows, null);
    const pressed = byRelative('f1500.md');
    changes();
    // f0999.md が消え、f1000a.md（f1000.md と f1001.md の間）が増えた
    const next = [...rows.slice(0, 999), ...rows.slice(1000, 1001), file('f1000a.md'), ...rows.slice(1001)];
    list.render('文書', next, '/r/f1500.md');
    const { removed, added } = changes();
    expect(countButtons(removed)).toBe(1);
    expect(countButtons(added)).toBe(1);
    expect(detached(removed, pressed)).toBe(false);
    expect(order()).toEqual(expectedOrder(next));
    expect(rowButtons()).toHaveLength(2000);
  });

  it('2,000 行を同じ中身で読み直すと、ボタンを 1 つも外さず、足さない', () => {
    const rows = many(2000);
    list.render('文書', rows, null);
    changes();
    list.render('文書', rows, null);
    const { removed, added } = changes();
    expect(countButtons(removed)).toBe(0);
    expect(countButtons(added)).toBe(0);
  });
});

// ---------------------------------------------------------------- うまくいかない場合

describe('押している行のファイルが消えていたら、行も消えて、何も開かない（§6 T09「うまくいかない場合」）', () => {
  it('消えた行だけが外れ、離しても onOpen は呼ばれない', () => {
    list.render('文書', BASE, null);
    const pressed = byRelative('d.md');
    const others = ['a', 'z', 'b.md', 'f.md'].map((r) => byRelative(r));
    changes();
    pressed.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    list.render('文書', BASE.filter((r) => r.relative !== 'd.md'), null);
    const { removed } = changes();
    expect(detached(removed, pressed)).toBe(true);
    expect(root.contains(pressed)).toBe(false);
    expect(rowButtons().some((b) => b.dataset.relative === 'd.md')).toBe(false);
    for (const b of others) expect(detached(removed, b), b.dataset.relative).toBe(false);
    pressed.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    pressed.click();
    expect(onOpen).not.toHaveBeenCalled();
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('ほかのファイルが増えていても、消えた行は戻らず、何も開かない', () => {
    list.render('文書', BASE, null);
    const pressed = byRelative('d.md');
    list.render('文書', GROWN, null);
    expect(root.contains(pressed)).toBe(false);
    expect(rowButtons().some((b) => b.dataset.relative === 'd.md')).toBe(false);
    pressed.click();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('最後の 1 行が消えて 0 件になっても、何も開かない', () => {
    list.render('文書', [file('only.md')], null);
    const pressed = byRelative('only.md');
    list.render('文書', [], null);
    expect(root.contains(pressed)).toBe(false);
    pressed.click();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('ファイルがフォルダに替わっていたら、前のファイルの行は外れ、押しても開かない', () => {
    list.render('文書', [file('b.md'), file('c.md')], null);
    const pressed = byRelative('b.md');
    list.render('文書', [dir('b.md'), file('c.md')], null);
    expect(root.contains(pressed)).toBe(false);
    pressed.click();
    expect(onOpen).not.toHaveBeenCalled();
    expect(onToggle).not.toHaveBeenCalled();
  });
});
