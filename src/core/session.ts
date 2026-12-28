import type { ExternalChanges } from '../ports/external-changes';
import type { FileAccess } from '../ports/file-access';
import type { Prompts } from '../ports/prompts';
import {
  editText,
  initialState,
  isDirty,
  openedFile,
  savedFile,
  toggleMode,
  type DocumentState,
} from './state';
import {
  decodeTextFile,
  encodeTextFile,
  mixedEolNotice,
  openFailureMessage,
} from './text-file';

/** セッションが利用する外部依存。 */
export interface SessionDeps {
  files: FileAccess;
  prompts: Prompts;
  onChange(state: DocumentState): void;
  external?: ExternalChanges;
}

/** 文書の開閉・編集・保存・閉じる確認を管理するセッション。 */
export interface Session {
  state(): DocumentState;
  edit(text: string): void;
  toggleMode(): void;
  openWithDialog(): Promise<void>;
  openPath(path: string): Promise<void>;
  openDropped(paths: string[]): Promise<void>;
  save(): Promise<boolean>;
  saveAs(): Promise<boolean>;
  confirmClose(): Promise<boolean>;
  checkExternalChange(): Promise<void>;
}

const OPENABLE_EXT_RE = /\.(md|markdown|txt)$/i;

/** パスからファイル名（末尾の要素）を取り出す。区切り文字は / と \ の両方に対応する。 */
export function fileNameOf(path: string): string {
  return path.split(/[/\\]/).pop() ?? path;
}

/** 開ける拡張子（.md / .markdown / .txt、大小文字不問）かどうかを判定する。 */
export function isOpenablePath(path: string): boolean {
  return OPENABLE_EXT_RE.test(fileNameOf(path));
}

/** 例外値から利用者へ見せる理由文字列を取り出す。 */
function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 状態に応じた窓の題名を組み立てる。フォルダのパスは含めない。 */
export function windowTitle(state: DocumentState): string {
  const dirtyMark = isDirty(state) ? '● ' : '';
  const name = state.path === null ? '無題' : fileNameOf(state.path);
  return `${dirtyMark}${name} — Markmaid`;
}

/** ファイルの開閉・保存・未保存の変更の保護を行うセッションを作成する。 */
export function createSession(deps: SessionDeps): Session {
  let current: DocumentState = initialState;
  let queue: Promise<unknown> = Promise.resolve();
  let known: string | null = null;
  let declined: string | null = null;
  let failed: string | null = null;

  const set = (next: DocumentState): void => {
    current = next;
    deps.onChange(current);
  };

  // ファイル操作や確認ダイアログの競合を防ぐため、非同期操作を 1 つずつ直列に実行する
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = queue.then(fn, fn);
    queue = p.catch(() => undefined);
    return p;
  };

  const stampOf = async (path: string): Promise<string | null> => {
    if (!deps.external) return null;
    try {
      return await deps.external.stamp(path);
    } catch {
      return null;
    }
  };

  const handleExternal = async (forSave: boolean): Promise<'none' | 'reloaded' | 'failed'> => {
    if (!deps.external || current.path === null) return 'none';
    const path = current.path;
    const now = await stampOf(path);
    if (now === null || now === known || now === declined) return 'none';
    if (!forSave && now === failed) return 'none';
    if (current.path !== path) return 'none';

    const silent = current.mode === 'view' && !isDirty(current);
    if (!silent) {
      const reload = await deps.external.confirmReload(fileNameOf(path));
      if (current.path !== path) return 'none';
      if (!reload) {
        declined = now;
        return 'none';
      }
    }

    let bytes: Uint8Array;
    try {
      bytes = await deps.files.read(path);
    } catch (error) {
      failed = now;
      await deps.prompts.notify(`読み直せませんでした。${reasonOf(error)}`);
      return 'failed';
    }

    const decoded = decodeTextFile(bytes);
    if (!decoded.ok) {
      failed = now;
      await deps.prompts.notify(openFailureMessage(decoded.reason));
      return 'failed';
    }

    if (current.path !== path) return 'none';
    // 印取得や読み込みの待機中に編集モード・未保存になった場合は、黙って上書きせず利用者に確かめる
    if (silent && (current.mode !== 'view' || isDirty(current))) {
      const reload = await deps.external.confirmReload(fileNameOf(path));
      if (current.path !== path) return 'none';
      if (!reload) {
        declined = now;
        return 'none';
      }
    }

    set(openedFile(current, { path, text: decoded.text, format: decoded.format }));
    known = now;
    declined = null;
    failed = null;
    return 'reloaded';
  };

  /** 指定パスへ本文を書き込み、状態と外部変更の基準印を更新する。 */
  const writeAndCommit = async (path: string): Promise<boolean> => {
    const notice = mixedEolNotice(current.format);
    if (notice !== null) {
      await deps.prompts.notify(notice);
    }

    // 書き込み中に編集が進んだ場合でも、書いた時点の文字だけを savedText として記録する
    const text = current.text;
    try {
      await deps.files.write(path, encodeTextFile(text, current.format));
    } catch (error) {
      await deps.prompts.notify(`保存できませんでした。${reasonOf(error)}`);
      return false;
    }

    set(savedFile(current, path, text));
    // 自分の保存を外部変更と誤認しないよう、書き込み完了後の印を記録する
    known = await stampOf(path);
    declined = null;
    failed = null;
    return true;
  };

  const doSave = async (): Promise<boolean> => {
    if (current.path !== null) {
      if ((await handleExternal(true)) !== 'none') return false;
    }

    const path = current.path ?? (await deps.files.pickSavePath('無題.md'));
    if (path === null) return false;

    return writeAndCommit(path);
  };

  const doSaveAs = async (): Promise<boolean> => {
    const picked = await deps.files.pickSavePath(current.path ?? '無題.md');
    if (picked === null) return false;
    // 今と同じファイルを選んだ場合は外部変更の確かめを飛ばさず通常の保存と同じ経路を通す
    if (picked === current.path) return doSave();
    return writeAndCommit(picked);
  };

  const canLeave = async (): Promise<boolean> => {
    if (!isDirty(current)) return true;
    const fileName = current.path === null ? null : fileNameOf(current.path);
    const answer = await deps.prompts.confirmUnsaved(fileName);
    if (answer === 'cancel') return false;
    if (answer === 'discard') return true;
    return doSave();
  };

  const doOpen = async (path: string): Promise<void> => {
    // 対象外の拡張子は未保存確認や読み込みを行わずに知らせる
    if (!isOpenablePath(path)) {
      await deps.prompts.notify(
        `「${fileNameOf(path)}」は開けません。.md・.markdown・.txt のファイルを開けます。`,
      );
      return;
    }

    if (!(await canLeave())) return;

    // 読み込み中の外部変更を見落とさないよう、読む前に印を取る
    const stamp = await stampOf(path);

    let bytes: Uint8Array;
    try {
      bytes = await deps.files.read(path);
    } catch (error) {
      await deps.prompts.notify(`開けませんでした。${reasonOf(error)}`);
      return;
    }

    const decoded = decodeTextFile(bytes);
    if (!decoded.ok) {
      await deps.prompts.notify(openFailureMessage(decoded.reason));
      return;
    }

    set(openedFile(current, { path, text: decoded.text, format: decoded.format }));
    known = stamp;
    declined = null;
    failed = null;
  };

  return {
    state: () => current,

    edit(text: string): void {
      set(editText(current, text));
    },

    toggleMode(): void {
      set(toggleMode(current));
    },

    openWithDialog(): Promise<void> {
      return serial(async () => {
        const path = await deps.files.pickOpenPath();
        if (path !== null) {
          await doOpen(path);
        }
      });
    },

    openPath(path: string): Promise<void> {
      return serial(() => doOpen(path));
    },

    openDropped(paths: string[]): Promise<void> {
      return serial(async () => {
        if (paths.length === 0) return;
        const targetIndex = paths.findIndex(isOpenablePath);
        const target = targetIndex >= 0 ? paths[targetIndex] : undefined;
        const rest = paths.filter((_, i) => i !== targetIndex);

        if (rest.length > 0) {
          const restNames = rest.map(fileNameOf).join('、');
          if (target === undefined) {
            await deps.prompts.notify(
              `開けるファイルがありません（${restNames}）。.md・.markdown・.txt のファイルを開けます。`,
            );
          } else {
            await deps.prompts.notify(
              `「${fileNameOf(target)}」以外のファイル（${restNames}）は開いていません。`,
            );
          }
        }

        if (target !== undefined) {
          await doOpen(target);
        }
      });
    },

    save(): Promise<boolean> {
      return serial(doSave);
    },

    saveAs(): Promise<boolean> {
      return serial(doSaveAs);
    },

    confirmClose(): Promise<boolean> {
      return serial(canLeave);
    },

    checkExternalChange(): Promise<void> {
      return serial(async () => {
        await handleExternal(false);
      });
    },
  };
}
