import { referenceTop } from '../core/line-map';
import { currentHeading } from '../core/outline';

/** 目次部品が利用する外部依存。 */
export interface OutlineDeps {
  /** 見出しを抽出するプレビュー要素（#preview）。 */
  preview: HTMLElement;
  /** 表示領域のスクロール要素（.preview-pane）。 */
  scroller: HTMLElement;
  /** 見出し押下時に、スクロールする中身の上端からの位置（px）で呼ばれる。 */
  onJump(top: number): void;
}

/** 目次パネルの操作インターフェース。 */
export interface Outline {
  refresh(): void;
  setVisible(visible: boolean): void;
}

/** 空白文字の並びを 1 つの半角スペースにまとめ、前後の空白を除く。 */
function normalizeLabel(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** 見出し要素から目次用の表示文字を取り出す。文字が無ければ画像の alt、それも無ければ代替文を返す。 */
function headingLabel(heading: Element): string {
  const text = normalizeLabel(heading.textContent ?? '');
  if (text !== '') return text;

  for (const img of heading.querySelectorAll('img')) {
    const alt = normalizeLabel(img.alt);
    if (alt !== '') return alt;
  }
  return '（文字の無い見出し）';
}

/** 閉じた祖先の details 要素を外側まで開く。 */
function openAncestorDetails(heading: Element): void {
  for (let d = heading.parentElement?.closest('details'); d; d = d.parentElement?.closest('details')) {
    d.open = true;
  }
}

/**
 * プレビューの見出しから目次を生成・更新し、押下時に見出し位置へ跳ぶ部品を作成する。
 */
export function createOutline(root: HTMLElement, deps: OutlineDeps): Outline {
  let visible = false;
  let headings: Element[] = [];
  const rows: HTMLButtonElement[] = [];
  let held: { index: number; base: number } | null = null;
  let frameQueued = false;

  const note = document.createElement('p');
  note.className = 'outline-note';
  note.textContent = '見出しがありません';

  /** 指定番号の行に aria-current="true" を付け、ほかから外し、目次の見える範囲内に収める。 */
  const setMark = (index: number): void => {
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i]!;
      if (i === index) {
        if (row.getAttribute('aria-current') !== 'true') {
          row.setAttribute('aria-current', 'true');
        }
      } else if (row.hasAttribute('aria-current')) {
        row.removeAttribute('aria-current');
      }
    }
    const activeRow = index >= 0 ? rows[index] : undefined;
    if (activeRow === undefined) return;
    const r = activeRow.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    if (r.top < rootRect.top) {
      root.scrollTop -= rootRect.top - r.top;
    } else if (r.bottom > rootRect.bottom) {
      root.scrollTop += r.bottom - rootRect.bottom;
    }
  };

  /** 現在の表示位置に応じた見出しへ印を付け直す。押下直後は 1 px 以内なら押した行を保つ。 */
  const mark = (): void => {
    if (!visible) return;
    if (held !== null && Math.abs(deps.scroller.scrollTop - held.base) <= 1) {
      setMark(held.index);
      return;
    }
    held = null;
    if (headings.length === 0) {
      setMark(-1);
      return;
    }
    const scrollerTop = deps.scroller.getBoundingClientRect().top;
    const scrollTop = deps.scroller.scrollTop;
    const tops = headings.map((h) => {
      const rect = h.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return null;
      return rect.top - scrollerTop + scrollTop;
    });
    setMark(currentHeading(tops, referenceTop(deps.scroller) + 8));
  };

  /** スクロールや高さ変化による再計測を次のアニメーションフレームへ 1 回だけ予約する。 */
  const queue = (): void => {
    if (!visible || frameQueued) return;
    frameQueued = true;
    requestAnimationFrame(() => {
      frameQueued = false;
      mark();
    });
  };

  deps.scroller.addEventListener('scroll', queue, { passive: true });
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => queue()).observe(deps.preview);
  }

  const build = (): void => {
    headings = [...deps.preview.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter(
      (h) => h.closest('.mermaid') === null,
    );

    if (headings.length === 0) {
      rows.length = 0;
      root.replaceChildren(note);
      return;
    }

    note.remove();

    while (rows.length > headings.length) {
      rows.pop()?.remove();
    }
    while (rows.length < headings.length) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'outline-row';
      rows.push(btn);
      root.append(btn);
    }

    for (let i = 0; i < headings.length; i += 1) {
      const heading = headings[i]!;
      const row = rows[i]!;
      const label = headingLabel(heading);
      const level = heading.tagName.slice(1);
      // 変化した項目だけ更新して、使い回し時のテキスト選択などを崩さないようにする
      if (row.textContent !== label) row.textContent = label;
      if (row.title !== label) row.title = label;
      if (row.dataset['level'] !== level) row.dataset['level'] = level;
    }
  };

  root.addEventListener('click', (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const btn = target.closest<HTMLButtonElement>('button.outline-row');
    if (btn === null) return;

    const index = rows.indexOf(btn);
    if (index === -1) return;
    const heading = headings[index];
    if (!heading) return;

    openAncestorDetails(heading);
    const top =
      heading.getBoundingClientRect().top -
      deps.scroller.getBoundingClientRect().top +
      deps.scroller.scrollTop;
    deps.onJump(top);
    // 末尾付近では top まで動けないため、移動後の実際の scrollTop を基準に押した印を保つ
    held = { index, base: deps.scroller.scrollTop };
    setMark(index);
  });

  return {
    refresh(): void {
      if (!visible) return;
      build();
      held = null;
      mark();
    },
    setVisible(nextVisible: boolean): void {
      visible = nextVisible;
      root.hidden = !nextVisible;
      if (nextVisible) {
        build();
        mark();
      }
    },
  };
}
