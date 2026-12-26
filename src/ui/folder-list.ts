import type { TreeNote, TreeRow } from '../core/folder-tree';

/** フォルダ一覧の操作コールバック。 */
export interface FolderListDeps {
  onToggle(relative: string): void;
  onOpen(relative: string): void;
}

/** フォルダ一覧を描画する UI 部品。 */
export interface FolderList {
  render(name: string, rows: (TreeRow | TreeNote)[], activePath: string | null): void;
}

/**
 * フォルダ一覧の UI を生成する。
 * クリックイベントはルート要素に 1 回だけ登録し、行の再描画ごとに付け直さない。
 */
export function createFolderList(root: HTMLElement, deps: FolderListDeps): FolderList {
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
    render(name: string, rows: (TreeRow | TreeNote)[], activePath: string | null): void {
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

      const nodes: HTMLElement[] = [];

      const header = document.createElement('div');
      header.className = 'folder-name';
      header.textContent = name;
      nodes.push(header);

      let focusTarget: HTMLButtonElement | null = null;

      for (const item of rows) {
        if ('message' in item) {
          const noteEl = document.createElement('p');
          noteEl.className = 'folder-note';
          noteEl.style.paddingLeft = `${0.75 + item.depth}rem`;
          noteEl.textContent = item.message;
          nodes.push(noteEl);
          continue;
        }

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'folder-row';
        btn.dataset.relative = item.relative;
        btn.dataset.kind = item.kind;
        btn.style.paddingLeft = `${0.75 + item.depth}rem`;
        btn.textContent = item.name;

        if (item.kind === 'folder') {
          btn.setAttribute('aria-expanded', String(item.expanded));
        } else if (activePath !== null && item.path === activePath) {
          btn.setAttribute('aria-current', 'true');
        }

        if (focused !== null && focused.kind === item.kind && focused.relative === item.relative) {
          focusTarget = btn;
        }

        nodes.push(btn);
      }

      root.replaceChildren(...nodes);
      focusTarget?.focus();
    },
  };
}
