import { findMatches } from '../core/find';

/** 検索結果の件数と現在位置（1 始まり。0 件なら 0）。 */
export interface FindResult {
  total: number;
  current: number;
}

/** プレビュー要素内のテキスト検索とハイライトを管理するインターフェース。 */
export interface Finder {
  search(query: string): FindResult;
  next(): FindResult;
  previous(): FindResult;
  refresh(): FindResult;
  clear(): void;
}

/** 検索バー UI の制御インターフェース。 */
export interface FindBar {
  open(): void;
  close(): void;
  isOpen(): boolean;
  refresh(): void;
}

const MAX_HITS = 1000;

/** 検索範囲をまたいで 1 つの語としてつなぐインライン要素のタグ名集合。 */
const INLINE_TAGS = new Set([
  'A',
  'ABBR',
  'B',
  'BDI',
  'BDO',
  'CITE',
  'CODE',
  'DATA',
  'DEL',
  'DFN',
  'EM',
  'I',
  'INS',
  'KBD',
  'MARK',
  'Q',
  'S',
  'SAMP',
  'SMALL',
  'SPAN',
  'STRONG',
  'SUB',
  'SUP',
  'TIME',
  'U',
  'VAR',
  'LABEL',
]);

/**
 * ブロック区切り・<br>・図（.mermaid / svg）で分割されたテキストノードの並びを収集する。
 */
function collectSegments(root: HTMLElement): Text[][] {
  const segments: Text[][] = [];
  let current: Text[] = [];

  const flush = (): void => {
    if (current.length > 0) {
      segments.push(current);
      current = [];
    }
  };

  const walk = (parent: Node): void => {
    for (const child of parent.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const textNode = child as Text;
        if (textNode.data.length > 0) {
          current.push(textNode);
        }
        continue;
      }
      if (!(child instanceof Element)) continue;

      if (child.localName === 'svg' || child.classList.contains('mermaid')) {
        flush();
        continue;
      }

      if (INLINE_TAGS.has(child.tagName.toUpperCase())) {
        walk(child);
      } else {
        flush();
        walk(child);
        flush();
      }
    }
  };

  walk(root);
  flush();
  return segments;
}

/**
 * プレビュー要素内の語句を <mark class="find-hit"> でハイライトする Finder を作成する。
 */
export function createFinder(root: HTMLElement): Finder {
  const ownMarks = new Set<HTMLElement>();
  let groups: HTMLElement[][] = [];
  let currentIndex = -1;
  let lastQuery = '';

  /** 自身が追加した <mark> だけを取り除き、分割されたテキストノードを normalize で元に戻す。 */
  const clearMarks = (): void => {
    const parentsToNormalize = new Set<Node>();
    for (const mark of ownMarks) {
      const parent = mark.parentNode;
      if (!parent) continue;
      while (mark.firstChild) {
        parent.insertBefore(mark.firstChild, mark);
      }
      parent.removeChild(mark);
      parentsToNormalize.add(parent);
    }
    for (const parent of parentsToNormalize) {
      parent.normalize();
    }
    ownMarks.clear();
    groups = [];
    currentIndex = -1;
  };

  /** 指定した語句で root 内を検索し、最大 1,000 件までハイライトする。 */
  const applyHighlights = (query: string): void => {
    if (query.trim().length === 0) return;

    const segments = collectSegments(root);
    for (const nodes of segments) {
      const remaining = MAX_HITS - groups.length;
      if (remaining <= 0) break;

      const spans: { node: Text; start: number; end: number }[] = [];
      let joined = '';
      for (const node of nodes) {
        const start = joined.length;
        joined += node.data;
        spans.push({ node, start, end: joined.length });
      }

      const matches = findMatches(joined, query, remaining);
      if (matches.length === 0) continue;

      // 後ろの一致・後ろのテキストノードから分割することで前方のオフセットずれを防ぐ
      const segmentGroups: HTMLElement[][] = [];
      for (let i = matches.length - 1; i >= 0; i--) {
        const match = matches[i]!;
        const groupMarks: HTMLElement[] = [];

        for (let j = spans.length - 1; j >= 0; j--) {
          const span = spans[j]!;
          const overlapStart = Math.max(match.start, span.start);
          const overlapEnd = Math.min(match.end, span.end);
          if (overlapStart >= overlapEnd) continue;

          const localStart = overlapStart - span.start;
          const localEnd = overlapEnd - span.start;

          let target = span.node;
          if (localEnd < target.data.length) {
            target.splitText(localEnd);
          }
          if (localStart > 0) {
            target = target.splitText(localStart);
          }

          const mark = document.createElement('mark');
          mark.className = 'find-hit';
          target.parentNode!.insertBefore(mark, target);
          mark.appendChild(target);
          ownMarks.add(mark);
          groupMarks.push(mark);
        }

        if (groupMarks.length > 0) {
          groupMarks.reverse();
          segmentGroups.push(groupMarks);
        }
      }

      segmentGroups.reverse();
      groups.push(...segmentGroups);
    }
  };

  /** 現在の選択位置を切り替え、必要なら画面中央へスクロールする。 */
  const setCurrent = (index: number, scroll: boolean): FindResult => {
    if (currentIndex >= 0 && currentIndex < groups.length) {
      for (const mark of groups[currentIndex]!) {
        mark.classList.remove('find-current');
      }
    }
    if (groups.length === 0) {
      currentIndex = -1;
      return { total: 0, current: 0 };
    }
    currentIndex = index;
    const currentGroup = groups[currentIndex]!;
    for (const mark of currentGroup) {
      mark.classList.add('find-current');
    }
    if (scroll) {
      currentGroup[0]?.scrollIntoView?.({ block: 'center' });
    }
    return { total: groups.length, current: currentIndex + 1 };
  };

  return {
    search(query: string): FindResult {
      clearMarks();
      lastQuery = query;
      applyHighlights(query);
      if (groups.length === 0) return { total: 0, current: 0 };
      return setCurrent(0, true);
    },

    next(): FindResult {
      if (groups.length === 0) return { total: 0, current: 0 };
      return setCurrent((currentIndex + 1) % groups.length, true);
    },

    previous(): FindResult {
      if (groups.length === 0) return { total: 0, current: 0 };
      return setCurrent((currentIndex - 1 + groups.length) % groups.length, true);
    },

    refresh(): FindResult {
      const prevIndex = Math.max(currentIndex, 0);
      clearMarks();
      applyHighlights(lastQuery);
      if (groups.length === 0) return { total: 0, current: 0 };
      return setCurrent(Math.min(prevIndex, groups.length - 1), false);
    },

    clear(): void {
      clearMarks();
    },
  };
}

/**
 * 検索バーの DOM 部品を構築し、入力やキーボード操作と Finder をつなぐ。
 */
export function createFindBar(bar: HTMLElement, finder: Finder): FindBar {
  let opened = false;
  bar.hidden = true;

  const input = document.createElement('input');
  input.type = 'text';
  input.setAttribute('aria-label', '文書の中を探す');
  input.placeholder = '検索';

  const count = document.createElement('span');
  count.className = 'find-count';
  count.setAttribute('aria-live', 'polite');

  const prev = document.createElement('button');
  prev.type = 'button';
  prev.className = 'find-prev';
  prev.textContent = '↑';
  prev.setAttribute('aria-label', '前へ');
  prev.title = '前へ';

  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'find-next';
  next.textContent = '↓';
  next.setAttribute('aria-label', '次へ');
  next.title = '次へ';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'find-close';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', '閉じる');
  closeBtn.title = '閉じる';

  bar.replaceChildren(input, count, prev, next, closeBtn);

  /** 検索結果の件数表示を更新する。文書由来の文字を含めないよう textContent で設定する。 */
  const show = (result: FindResult): void => {
    if (input.value.trim() === '') {
      count.textContent = '';
      return;
    }
    if (result.total === 0) {
      count.textContent = '見つかりません';
      return;
    }
    count.textContent = `${result.current} / ${result.total}${result.total >= MAX_HITS ? '+' : ''}`;
  };

  const close = (): void => {
    opened = false;
    bar.hidden = true;
    finder.clear();
  };

  input.addEventListener('input', () => {
    show(finder.search(input.value));
  });

  input.addEventListener('keydown', (e) => {
    // 日本語変換の確定やキャンセルで誤って検索移動・バー終了しないようにする（WKWebView の keyCode 229 も考慮）
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      show(e.shiftKey ? finder.previous() : finder.next());
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  });

  prev.addEventListener('click', () => {
    show(finder.previous());
  });

  next.addEventListener('click', () => {
    show(finder.next());
  });

  closeBtn.addEventListener('click', () => {
    close();
  });

  return {
    open(): void {
      opened = true;
      bar.hidden = false;
      input.focus();
      input.select();
      if (input.value.trim() !== '') {
        show(finder.search(input.value));
      } else {
        count.textContent = '';
      }
    },

    close,

    isOpen(): boolean {
      return opened;
    },

    refresh(): void {
      if (!opened || input.value.trim() === '') return;
      show(finder.refresh());
    },
  };
}
