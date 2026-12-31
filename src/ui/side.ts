import { clampSplit } from '../core/side-layout';

/** 左側パネルの描画状態。 */
export interface SideState {
  visible: boolean;
  width: number;
  folderName: string | null;
  folderOpen: boolean;
  outlineOpen: boolean;
  split: number;
}

/** 左側パネルの操作コールバック。 */
export interface SideDeps {
  onToggleFolder(): void;
  onToggleOutline(): void;
  onOpenFolder(): void;
  onSplit(split: number, done: boolean): void;
}

/** 左側パネルの描画インターフェース。 */
export interface Side {
  render(state: SideState): void;
}

const NO_FOLDER_LABEL = 'フォルダが開かれていません';

/**
 * 左側の二段（フォルダ・目次）と上下の境目・開閉・幅の描画と操作を管理する。
 */
export function createSide(doc: Document, deps: SideDeps): Side {
  const sideEl = doc.querySelector<HTMLElement>('#side')!;
  const resizerEl = doc.querySelector<HTMLElement>('#sidebar-resizer')!;
  const folderSectionEl = doc.querySelector<HTMLElement>('#folder-section')!;
  const folderHeaderEl = doc.querySelector<HTMLButtonElement>('#folder-header')!;
  const sidebarEl = doc.querySelector<HTMLElement>('#sidebar')!;
  const folderEmptyEl = doc.querySelector<HTMLElement>('#folder-empty')!;
  const openFolderSideEl = doc.querySelector<HTMLButtonElement>('#open-folder-side')!;
  const dividerEl = doc.querySelector<HTMLElement>('#side-divider')!;
  const outlineSectionEl = doc.querySelector<HTMLElement>('#outline-section')!;
  const outlineHeaderEl = doc.querySelector<HTMLButtonElement>('#outline-header')!;

  const win = doc.defaultView ?? window;

  folderHeaderEl.addEventListener('click', () => deps.onToggleFolder());
  outlineHeaderEl.addEventListener('click', () => deps.onToggleOutline());
  openFolderSideEl.addEventListener('click', () => deps.onOpenFolder());

  let dividerDrag: { offsetY: number } | null = null;

  const computeSplit = (clientY: number, offsetY: number): number => {
    const rect = sideEl.getBoundingClientRect();
    return clampSplit((clientY - offsetY - rect.top) / rect.height, rect.height);
  };

  dividerEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const dividerTop = dividerEl.getBoundingClientRect().top;
    dividerDrag = { offsetY: e.clientY - dividerTop };
    try {
      dividerEl.setPointerCapture(e.pointerId);
    } catch {
      // 非接続要素やテスト環境で例外が出ても window リスナーで追従する
    }
  });

  win.addEventListener('pointermove', (e) => {
    if (dividerDrag === null) return;
    deps.onSplit(computeSplit(e.clientY, dividerDrag.offsetY), false);
  });

  const endDividerDrag = (e: PointerEvent): void => {
    if (dividerDrag === null) return;
    const { offsetY } = dividerDrag;
    dividerDrag = null;
    deps.onSplit(computeSplit(e.clientY, offsetY), true);
  };

  win.addEventListener('pointerup', endDividerDrag);
  win.addEventListener('pointercancel', endDividerDrag);

  let lastFolderFlex = '';
  let lastOutlineFlex = '';

  return {
    render(state: SideState): void {
      if (sideEl.hidden !== !state.visible) sideEl.hidden = !state.visible;
      if (resizerEl.hidden !== !state.visible) resizerEl.hidden = !state.visible;

      const widthPx = `${state.width}px`;
      if (sideEl.style.width !== widthPx) sideEl.style.width = widthPx;

      const label = state.folderName ?? NO_FOLDER_LABEL;
      if (folderHeaderEl.textContent !== label) folderHeaderEl.textContent = label;
      if (folderHeaderEl.title !== label) folderHeaderEl.title = label;

      const folderExpanded = String(state.folderOpen);
      if (folderHeaderEl.getAttribute('aria-expanded') !== folderExpanded) {
        folderHeaderEl.setAttribute('aria-expanded', folderExpanded);
      }
      const outlineExpanded = String(state.outlineOpen);
      if (outlineHeaderEl.getAttribute('aria-expanded') !== outlineExpanded) {
        outlineHeaderEl.setAttribute('aria-expanded', outlineExpanded);
      }

      // テストが #sidebar の変化を見張っているため、属性が変わるときだけ更新する
      const sidebarHidden = !(state.folderOpen && state.folderName !== null);
      if (sidebarEl.hidden !== sidebarHidden) sidebarEl.hidden = sidebarHidden;

      const folderEmptyHidden = !(state.folderOpen && state.folderName === null);
      if (folderEmptyEl.hidden !== folderEmptyHidden) folderEmptyEl.hidden = folderEmptyHidden;

      const dividerHidden = !(state.folderOpen && state.outlineOpen);
      if (dividerEl.hidden !== dividerHidden) dividerEl.hidden = dividerHidden;

      let folderFlex: string;
      let outlineFlex: string;
      if (state.folderOpen && state.outlineOpen) {
        folderFlex = `${state.split} 1 0px`;
        outlineFlex = `${1 - state.split} 1 0px`;
      } else if (state.folderOpen) {
        folderFlex = '1 1 0px';
        outlineFlex = '0 0 auto';
      } else if (state.outlineOpen) {
        folderFlex = '0 0 auto';
        outlineFlex = '1 1 0px';
      } else {
        folderFlex = '0 0 auto';
        outlineFlex = '0 0 auto';
      }

      if (lastFolderFlex !== folderFlex) {
        lastFolderFlex = folderFlex;
        folderSectionEl.style.flex = folderFlex;
      }
      if (lastOutlineFlex !== outlineFlex) {
        lastOutlineFlex = outlineFlex;
        outlineSectionEl.style.flex = outlineFlex;
      }
    },
  };
}
