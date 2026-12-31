import { debounce } from '../core/debounce';
import { lineAtTop, topOfLine, type LineMap } from '../core/line-map';
import type { Mode } from '../core/state';
import type { Preview } from './preview';
import { createScrollSync, type ScrollSync } from './scroll-sync';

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
  /** スクロールする要素（.cm-scroller）。 */
  scroller?: HTMLElement;
  /** スクロールする中身の上端からの px を 0 始まりの行番号（小数）へ変換する。 */
  lineAt?(top: number): number;
  /** 0 始まりの行番号（小数）をスクロールする中身の上端からの px へ変換する。 */
  topOf?(line: number): number;
  /** カーソルが見えていなければ、見えている先頭の行へ移す。 */
  revealCursor?(): void;
  /** エディタ内の検索パネルを開く。 */
  openFind?(): void;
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
  /** 編集モードでエディタが表示されていれば、エディタ内の検索パネルを開く。 */
  openFind(): void;
  /** 表示画面を指定の縦位置（px）へスクロールする。 */
  scrollPreviewTo(top: number): void;
}

/** プレビュー再描画までのデバウンス待ち時間（ミリ秒）。 */
const RENDER_DELAY_MS = 400;
/** 編集画面を表示した直後に両方のスクロール位置を合わせ直すフレーム数。 */
const SETTLE_FRAMES = 3;

/** 次のアニメーションフレームを予約する。requestAnimationFrame が無い環境では 16ms タイマーで代用する。 */
function scheduleFrame(cb: () => void): void {
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => cb());
  } else {
    setTimeout(cb, 16);
  }
}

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
  let syncGen = 0;
  // 今のタブで図などの描き終わりを待っている間の目標位置と、実際に適用された scrollTop（描き終わったら null）
  let aim: { target: number; applied: number } | null = null;
  const scrolls = new Map<number, number>();
  const editLines = new Map<number, number>();
  let sync: ScrollSync | null = null;
  let syncing = false;
  let resizeObserver: ResizeObserver | null = null;

  const setSyncing = (next: boolean): void => {
    syncing = next;
    sync?.setEnabled(next);
  };

  /**
   * 現在の表示画面における行番号と縦位置（px）の対応マップを作成する。
   * 要素の配置計測は必要になった点だけ行い、隠れた要素等で逆転した場合は前の点に揃える。
   */
  const previewMap = (): LineMap => {
    const sc = deps.scroller;
    const getLines = deps.preview.lines;
    if (!sc || !getLines) return { count: 0, line: () => 0, top: () => 0 };
    const { total, blocks } = getLines();
    const count = blocks.length + 2;
    const tops = new Array<number | undefined>(count);
    tops[0] = 0;
    let scMetrics: { rectTop: number; scrollTop: number; scrollHeight: number } | null = null;
    const metrics = () => {
      if (scMetrics === null) {
        scMetrics = {
          rectTop: sc.getBoundingClientRect().top,
          scrollTop: sc.scrollTop,
          scrollHeight: sc.scrollHeight,
        };
      }
      return scMetrics;
    };
    const topAt = (i: number): number => {
      if (i <= 0) return 0;
      const cached = tops[i];
      if (cached !== undefined) return cached;
      let val: number;
      if (i >= count - 1) {
        val = Math.max(0, metrics().scrollHeight);
      } else {
        const rect = blocks[i - 1]!.element.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) {
          val = topAt(i - 1);
        } else {
          const m = metrics();
          val = Math.max(0, rect.top - m.rectTop + m.scrollTop);
        }
      }
      for (let j = i - 1; j >= 0; j -= 1) {
        const prev = tops[j];
        if (prev !== undefined) {
          if (val < prev) val = prev;
          break;
        }
      }
      tops[i] = val;
      return val;
    };
    return {
      count,
      line(i: number): number {
        if (i <= 0) return 0;
        if (i >= count - 1) return total;
        return blocks[i - 1]!.line;
      },
      top: topAt,
    };
  };

  /**
   * 連動に必要な部品がすべて揃っていれば ScrollSync と ResizeObserver を 1 回だけ初期化する。
   */
  const initSync = (ed: EditorHandle): void => {
    if (sync !== null || !deps.scroller || !deps.preview.lines || !ed.scroller || !ed.lineAt || !ed.topOf) {
      return;
    }
    const edScroller = ed.scroller;
    const previewScroller = deps.scroller;
    sync = createScrollSync({
      editor: {
        scroller: edScroller,
        lineAt: (t) => ed.lineAt!(t),
        topOf: (l) => ed.topOf!(l),
      },
      preview: {
        scroller: previewScroller,
        lineAt: (t) => lineAtTop(previewMap(), t),
        topOf: (l) => topOfLine(previewMap(), l),
      },
    });
    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(() => {
        if (syncing) sync?.align('editor');
      });
      resizeObserver.observe(previewScroller);
      if (previewScroller.firstElementChild !== null) {
        resizeObserver.observe(previewScroller.firstElementChild);
      }
    }
  };

  const render = debounce(() => {
    pending = false;
    const mySyncGen = syncGen;
    void deps.preview.update(text).then(() => {
      if (mySyncGen === syncGen && syncing) sync?.align('editor');
    });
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
        initSync(ed);
        return ed;
      } catch (err) {
        // 次回の切り替えで再試行できるよう、失敗時は読み込み状態を解除する
        loading = null;
        throw err;
      }
    })();
    return loading;
  };

  /**
   * 編集画面を出してフォーカスし、両方の画面を指定行へ数フレーム続けて合わせた後に連動を開始する。
   */
  const startEditSync = (ed: EditorHandle, line: number, reveal: boolean, mySyncGen: number): void => {
    if (mySyncGen !== syncGen || wanted !== 'edit') return;
    editorPane.hidden = false;
    ed.focus();
    if (sync === null) return;
    sync.moveTo('editor', line);
    sync.moveTo('preview', line);
    let left = SETTLE_FRAMES;
    const step = (): void => {
      if (mySyncGen !== syncGen || wanted !== 'edit') return;
      sync!.moveTo('editor', line);
      sync!.moveTo('preview', line);
      left -= 1;
      if (left > 0) {
        scheduleFrame(step);
      } else {
        setSyncing(true);
        if (reveal) ed.revealCursor?.();
      }
    };
    scheduleFrame(step);
  };

  const setMode = async (mode: Mode): Promise<void> => {
    wanted = mode;
    const mySyncGen = ++syncGen;
    if (mode === 'view') {
      // 編集画面を隠す前に表示画面の現在行を取得し、隠した後の幅で合わせ直す
      const viewLine = sync !== null && syncing ? sync.lineOf('preview') : null;
      setSyncing(false);
      editorPane.hidden = true;
      if (viewLine !== null && sync !== null) {
        sync.moveTo('preview', viewLine);
      }
      if (pending) {
        render.cancel();
        pending = false;
        await deps.preview.update(text);
        if (mySyncGen === syncGen && viewLine !== null && sync !== null) {
          sync.moveTo('preview', viewLine);
        }
      }
      return;
    }

    const ed = await ensureEditor();
    // 読み込み待機中に閲覧モードへ戻された・別タブへ切り替わった場合は表示・合わせ直しを行わない
    if (mySyncGen !== syncGen || wanted !== 'edit') return;
    const line = sync !== null ? sync.lineOf('preview') : 0;
    startEditSync(ed, line, true, mySyncGen);
  };

  const enterEditTab = async (idForEdit: number, mySyncGen: number): Promise<void> => {
    const ed = await ensureEditor();
    if (mySyncGen !== syncGen || wanted !== 'edit') return;
    const line = sync !== null ? (editLines.get(idForEdit) ?? sync.lineOf('preview')) : 0;
    startEditSync(ed, line, false, mySyncGen);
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
      const mySyncGen = ++syncGen;
      const sc = deps.scroller;
      // update を呼ぶ前に離れるタブのスクロール位置または行番号を保存する
      if (tabId !== null) {
        if (sync !== null && syncing) {
          editLines.set(tabId, sync.lineOf('editor'));
          scrolls.delete(tabId);
        } else {
          editLines.delete(tabId);
          if (sc) {
            const now = sc.scrollTop;
            scrolls.set(tabId, aim !== null && now === aim.applied ? aim.target : now);
          }
        }
      }
      setSyncing(false);
      aim = null;
      tabId = id;
      text = nextText;
      wanted = mode;

      if (editor !== null) {
        if (editor.show) editor.show(id, nextText);
        else editor.setText(nextText);
      }
      // 閲覧モード、または連動モードで閲覧時の px から行を求める場合は広い幅で測るため隠す
      const needWidePreview = mode === 'edit' && sync !== null && !editLines.has(id) && scrolls.has(id);
      if (mode === 'view' || needWidePreview) editorPane.hidden = true;

      // 本文は同期的に挿入されるため、図の描き終わりを待たずにスクロール位置とエディタ表示を適用する
      const drawing = deps.preview.update(nextText);
      if (sc) {
        const target = scrolls.get(id) ?? 0;
        sc.scrollTop = target;
        aim = { target, applied: sc.scrollTop };
      }
      const editing = mode === 'edit' ? enterEditTab(id, mySyncGen) : Promise.resolve();

      await Promise.all([
        drawing.then(() => {
          // 待機中に別タブへ切り替わっていたら古い処理でスクロールを上書きしない
          if (gen !== generation) return;
          if (sync !== null && wanted === 'edit') {
            aim = null;
            if (syncing) sync.align('editor');
            return;
          }
          if (!sc || aim === null) return;
          if (sc.scrollTop === aim.applied) sc.scrollTop = aim.target;
          aim = null;
        }),
        editing,
      ]);
    },

    forgetTab(id: number): void {
      scrolls.delete(id);
      editLines.delete(id);
      if (tabId === id) tabId = null;
      editor?.forget?.(id);
    },

    syncText(nextText: string): void {
      text = nextText;
      if (editor !== null) {
        if (editor.sync) editor.sync(nextText);
        else editor.setText(nextText);
      }
    },

    openFind(): void {
      if (wanted === 'edit' && editor !== null && !editorPane.hidden) {
        editor.openFind?.();
      }
    },

    scrollPreviewTo(top: number): void {
      const sc = deps.scroller;
      if (!sc) return;
      // 図の描き終わりを待っている間に移動した位置が、完了後に前の目標へ戻されないようにする
      aim = null;
      if (sync !== null && syncing) {
        sync.jump(top, lineAtTop(previewMap(), top));
        return;
      }
      sc.scrollTop = top;
    },
  };
}
