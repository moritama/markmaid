import { debounce } from '../core/debounce';
import type { Mode } from '../core/state';
import type { Preview } from './preview';

/** 遅延初期化されるエディタの操作インターフェース。 */
export interface EditorHandle {
  setText(text: string): void;
  focus(): void;
  /** タブ id の内容を出す。保存済み状態の中身が text と同じなら履歴ごと戻す。onChange は呼ばない。 */
  show?(id: number, text: string): void;
  /** 閉じたタブの保存済み状態を破棄する。 */
  forget?(id: number): void;
}

/** エディタ生成関数の型。 */
export type CreateEditor = (
  parent: HTMLElement,
  text: string,
  onChange: (text: string) => void,
) => EditorHandle;

/** ワークスペースが利用する外部依存。 */
export interface WorkspaceDeps {
  preview: Preview;
  loadEditor(): Promise<CreateEditor>;
  onEdit(text: string): void;
  scroller?: HTMLElement;
}

/** 閲覧・編集モードの切り替えとプレビュー更新を管理するワークスペース。 */
export interface Workspace {
  setText(text: string): Promise<void>;
  setMode(mode: Mode): Promise<void>;
  showTab(id: number, text: string, mode: Mode): Promise<void>;
  forgetTab(id: number): void;
}

/** プレビュー再描画までのデバウンス待ち時間（ミリ秒）。 */
const RENDER_DELAY_MS = 400;

/**
 * エディタの遅延初期化、デバウンス付きプレビュー更新、および表示切り替えを行うワークスペースを作成する。
 */
export function createWorkspace(editorPane: HTMLElement, deps: WorkspaceDeps): Workspace {
  editorPane.hidden = true;

  let text = '';
  let wanted: Mode = 'view';
  let editor: EditorHandle | null = null;
  let loading: Promise<EditorHandle> | null = null;
  let pending = false;
  let tabId: number | null = null;
  let generation = 0;
  // スクロール位置を戻し終えたタブ ID（描画中に離れたタブの位置を上書きしないために使う）
  let restored: number | null = null;
  const scrolls = new Map<number, number>();

  const render = debounce(() => {
    pending = false;
    void deps.preview.update(text);
  }, RENDER_DELAY_MS);

  const onChange = (nextText: string): void => {
    text = nextText;
    pending = true;
    deps.onEdit(nextText);
    render();
  };

  const ensureEditor = (): Promise<EditorHandle> => {
    if (editor !== null) return Promise.resolve(editor);
    loading ??= (async () => {
      try {
        const create = await deps.loadEditor();
        // 読み込み完了時点の最新テキストで初期化し、現在のタブ ID を知らせる
        const ed = create(editorPane, text, onChange);
        if (tabId !== null) ed.show?.(tabId, text);
        editor = ed;
        return ed;
      } catch (err) {
        // 次回の切り替えで再試行できるよう、失敗時は読み込み状態を解除する
        loading = null;
        throw err;
      }
    })();
    return loading;
  };

  const setMode = async (mode: Mode): Promise<void> => {
    wanted = mode;
    if (mode === 'view') {
      editorPane.hidden = true;
      if (pending) {
        render.cancel();
        pending = false;
        await deps.preview.update(text);
      }
      return;
    }

    const ed = await ensureEditor();
    // 読み込み待機中に閲覧モードへ戻された場合は表示・フォーカスしない
    if (wanted !== 'edit') return;
    editorPane.hidden = false;
    ed.focus();
  };

  return {
    async setText(nextText: string): Promise<void> {
      render.cancel();
      pending = false;
      text = nextText;
      editor?.setText(nextText);
      await deps.preview.update(nextText);
    },

    setMode,

    async showTab(id: number, nextText: string, mode: Mode): Promise<void> {
      render.cancel();
      pending = false;
      const gen = ++generation;
      if (deps.scroller && tabId !== null && restored === tabId) {
        scrolls.set(tabId, deps.scroller.scrollTop);
      }
      restored = null;
      tabId = id;
      text = nextText;
      wanted = mode;

      if (editor !== null) {
        if (editor.show) editor.show(id, nextText);
        else editor.setText(nextText);
      }
      if (mode === 'view') editorPane.hidden = true;

      await deps.preview.update(nextText);
      // プレビュー描画を待つ間に別のタブへ切り替わった場合はスクロールや表示を更新しない
      if (gen !== generation) return;

      if (deps.scroller) {
        deps.scroller.scrollTop = scrolls.get(id) ?? 0;
        restored = id;
      }
      if (mode === 'edit') await setMode('edit');
    },

    forgetTab(id: number): void {
      scrolls.delete(id);
      editor?.forget?.(id);
    },
  };
}
