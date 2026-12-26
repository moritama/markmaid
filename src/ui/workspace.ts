import { debounce } from '../core/debounce';
import type { Mode } from '../core/state';
import type { Preview } from './preview';

/** 遅延初期化されるエディタの操作インターフェース。 */
export interface EditorHandle {
  setText(text: string): void;
  focus(): void;
  /** 履歴を残しつつ差分だけを同期する。onChange は呼ばない。 */
  sync?(text: string): void;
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
  /** 再描画や onEdit を起こさず、保持テキストと読み込み済みエディタの中身だけをそろえる。 */
  syncText(text: string): void;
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
  // 今のタブで図などの描き終わりを待っている間の目標位置と、実際に適用された scrollTop（描き終わったら null）
  let aim: { target: number; applied: number } | null = null;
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
      const sc = deps.scroller;
      // update を呼ぶ前に離れるタブのスクロール位置を保存する（呼ぶと新しい本文の高さで値が丸められるため）
      if (sc && tabId !== null) {
        const now = sc.scrollTop;
        scrolls.set(tabId, aim !== null && now === aim.applied ? aim.target : now);
      }
      aim = null;
      tabId = id;
      text = nextText;
      wanted = mode;

      if (editor !== null) {
        if (editor.show) editor.show(id, nextText);
        else editor.setText(nextText);
      }
      if (mode === 'view') editorPane.hidden = true;

      // 本文は同期的に挿入されるため、図の描き終わりを待たずにスクロール位置とエディタ表示を適用する
      const drawing = deps.preview.update(nextText);
      if (sc) {
        const target = scrolls.get(id) ?? 0;
        sc.scrollTop = target;
        aim = { target, applied: sc.scrollTop };
      }
      const editing = mode === 'edit' ? setMode('edit') : Promise.resolve();

      await Promise.all([
        drawing.then(() => {
          // 待機中に別タブへ切り替わっていたら古い処理でスクロールを上書きしない
          if (gen !== generation || !sc || aim === null) return;
          if (sc.scrollTop === aim.applied) sc.scrollTop = aim.target;
          aim = null;
        }),
        editing,
      ]);
    },

    forgetTab(id: number): void {
      scrolls.delete(id);
      editor?.forget?.(id);
    },

    syncText(nextText: string): void {
      text = nextText;
      if (editor !== null) {
        if (editor.sync) editor.sync(nextText);
        else editor.setText(nextText);
      }
    },
  };
}
