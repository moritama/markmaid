import { debounce } from '../core/debounce';
import type { Mode } from '../core/state';
import type { Preview } from './preview';

/** 遅延初期化されるエディタの操作インターフェース。 */
export interface EditorHandle {
  setText(text: string): void;
  focus(): void;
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
}

/** 閲覧・編集モードの切り替えとプレビュー更新を管理するワークスペース。 */
export interface Workspace {
  setText(text: string): Promise<void>;
  setMode(mode: Mode): Promise<void>;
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
        // 読み込み完了時点の最新テキストで初期化する
        editor = create(editorPane, text, onChange);
        return editor;
      } catch (err) {
        // 次回の切り替えで再試行できるよう、失敗時は読み込み状態を解除する
        loading = null;
        throw err;
      }
    })();
    return loading;
  };

  return {
    async setText(nextText: string): Promise<void> {
      render.cancel();
      pending = false;
      text = nextText;
      editor?.setText(nextText);
      await deps.preview.update(nextText);
    },

    async setMode(mode: Mode): Promise<void> {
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
    },
  };
}
