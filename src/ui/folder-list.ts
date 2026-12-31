import { samePath, type RowMark } from '../core/dirty-marks';
import type { TreeNote, TreeRow } from '../core/folder-tree';

/** フォルダ一覧の操作コールバック。 */
export interface FolderListDeps {
  onToggle(relative: string): void;
  onOpen(relative: string): void;
}

/** フォルダ一覧を描画する UI 部品。 */
export interface FolderList {
  render(
    name: string,
    rows: (TreeRow | TreeNote)[],
    activePath: string | null,
    marks?: ReadonlyMap<string, RowMark>,
  ): void;
}

/** 行を一意に識別するキーを生成する（kind は ':' を含まないため一意になる）。 */
const rowKey = (kind: TreeRow['kind'], relative: string): string => `${kind}:${relative}`;

/** 既存のボタン要素へ、現在の行の属性と表示内容を反映する。 */
const applyRow = (
  btn: HTMLButtonElement,
  item: TreeRow,
  activePath: string | null,
  mark: RowMark | undefined,
): void => {
  // 文字列が同じであれば textContent を書き換えず、内部テキストノードの再生成を避ける
  if (btn.textContent !== item.name) {
    btn.textContent = item.name;
  }
  const paddingLeft = `${0.75 + item.depth}rem`;
  if (btn.style.paddingLeft !== paddingLeft) {
    btn.style.paddingLeft = paddingLeft;
  }
  if (mark === undefined) {
    if (btn.hasAttribute('data-mark')) {
      btn.removeAttribute('data-mark');
    }
  } else if (btn.getAttribute('data-mark') !== mark) {
    btn.setAttribute('data-mark', mark);
  }
  if (item.kind === 'folder') {
    const expanded = String(item.expanded);
    if (btn.getAttribute('aria-expanded') !== expanded) {
      btn.setAttribute('aria-expanded', expanded);
    }
    if (btn.hasAttribute('aria-current')) {
      btn.removeAttribute('aria-current');
    }
  } else {
    if (btn.hasAttribute('aria-expanded')) {
      btn.removeAttribute('aria-expanded');
    }
    if (activePath !== null && samePath(item.path, activePath)) {
      if (btn.getAttribute('aria-current') !== 'true') {
        btn.setAttribute('aria-current', 'true');
      }
    } else if (btn.hasAttribute('aria-current')) {
      btn.removeAttribute('aria-current');
    }
  }
};

/**
 * フォルダ一覧の UI を生成する。
 * クリックイベントはルート要素に 1 回だけ登録し、行の再描画ごとに付け直さない。
 */
export function createFolderList(root: HTMLElement, deps: FolderListDeps): FolderList {
  let rowEls = new Map<string, HTMLButtonElement>();

  root.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    const btn = e.target.closest<HTMLButtonElement>('button[data-relative]');
    if (btn === null || !root.contains(btn)) return;

    const relative = btn.dataset.relative;
    const kind = btn.dataset.kind;
    if (relative === undefined) return;
    if (kind === 'folder') {
      deps.onToggle(relative);
    } else if (kind === 'file') {
      deps.onOpen(relative);
    }
  });

  return {
    render(
      name: string,
      rows: (TreeRow | TreeNote)[],
      activePath: string | null,
      marks?: ReadonlyMap<string, RowMark>,
    ): void {
      // 再描画前に一覧内のボタンがフォーカスされていた場合のみ、同じ行へ復元する
      let focused: { kind: string; relative: string } | null = null;
      const activeEl = document.activeElement;
      if (
        activeEl instanceof HTMLButtonElement &&
        root.contains(activeEl) &&
        activeEl.dataset.relative !== undefined &&
        activeEl.dataset.kind !== undefined
      ) {
        focused = { kind: activeEl.dataset.kind, relative: activeEl.dataset.relative };
      }

      const nextKeys = new Set<string>();
      for (const item of rows) {
        if (!('message' in item)) {
          nextKeys.add(rowKey(item.kind, item.relative));
        }
      }

      // 残す行を移動せずに位置合わせできるよう、不要な要素（ヘッダ・知らせ・消えた行）を先に外す
      const kept = new Map<string, HTMLButtonElement>();
      for (const node of [...root.childNodes]) {
        if (
          node instanceof HTMLButtonElement &&
          (node.dataset.kind === 'folder' || node.dataset.kind === 'file') &&
          node.dataset.relative !== undefined
        ) {
          const key = rowKey(node.dataset.kind, node.dataset.relative);
          if (rowEls.get(key) === node && nextKeys.has(key)) {
            kept.set(key, node);
            continue;
          }
        }
        node.remove();
      }

      // 残った要素の並びを壊さないようカーソルを先頭から進めて挿入する
      let cursor: ChildNode | null = root.firstChild;

      if (name !== '') {
        const header = document.createElement('div');
        header.className = 'folder-name';
        header.textContent = name;
        root.insertBefore(header, cursor);
      }

      const usedKeys = new Set<string>();
      const nextRowEls = new Map<string, HTMLButtonElement>();
      let focusTarget: HTMLButtonElement | null = null;

      for (const item of rows) {
        if ('message' in item) {
          const noteEl = document.createElement('p');
          noteEl.className = 'folder-note';
          noteEl.style.paddingLeft = `${0.75 + item.depth}rem`;
          noteEl.textContent = item.message;
          root.insertBefore(noteEl, cursor);
          continue;
        }

        const key = rowKey(item.kind, item.relative);
        const reusable = usedKeys.has(key) ? undefined : kept.get(key);
        usedKeys.add(key);
        const mark = marks?.get(item.relative);

        let btn: HTMLButtonElement;
        if (reusable !== undefined) {
          btn = reusable;
          applyRow(btn, item, activePath, mark);
          if (btn === cursor) {
            // すでに正しい位置にいるため移動させない（DOM からの一時的な取り外しを防ぐ）
            cursor = btn.nextSibling;
          } else {
            root.insertBefore(btn, cursor);
          }
        } else {
          btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'folder-row';
          btn.dataset.relative = item.relative;
          btn.dataset.kind = item.kind;
          applyRow(btn, item, activePath, mark);
          root.insertBefore(btn, cursor);
        }

        if (!nextRowEls.has(key)) {
          nextRowEls.set(key, btn);
        }

        if (focused !== null && focused.kind === item.kind && focused.relative === item.relative) {
          focusTarget = btn;
        }
      }

      rowEls = nextRowEls;
      if (focusTarget !== null && document.activeElement !== focusTarget) {
        focusTarget.focus();
      }
    },
  };
}
