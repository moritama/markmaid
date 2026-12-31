import type { ExternalChanges } from '../ports/external-changes';
import type { FileAccess } from '../ports/file-access';
import type { Prompts } from '../ports/prompts';
import {
  createSession,
  fileNameOf,
  isOpenablePath,
  type Session,
  type SessionDeps,
} from './session';
import { isDirty, type DocumentState } from './state';

/** タブ管理が利用する外部依存。 */
export interface TabsDeps {
  files: FileAccess;
  prompts: Prompts;
  /** 同じファイルなら同じ文字列。分からなければ null */
  fileKey(path: string): Promise<string | null>;
  onChange(): void;
  external?: ExternalChanges;
  onOpened?(path: string): void;
}

/** 画面に表示するタブの情報。 */
export interface TabInfo {
  id: number;
  name: string;
  hint: string | null;
  path: string | null;
  dirty: boolean;
}

/** 複数の文書（タブ）を開閉・切り替え・保存する管理機能。 */
export interface Tabs {
  list(): TabInfo[];
  activeId(): number;
  state(): DocumentState;
  edit(text: string): void;
  toggleMode(): void;
  newTab(): void;
  activate(id: number): void;
  next(): void;
  previous(): void;
  openWithDialog(): Promise<void>;
  openPaths(paths: string[]): Promise<void>;
  close(id: number): Promise<boolean>;
  save(): Promise<boolean>;
  saveAs(): Promise<boolean>;
  confirmCloseAll(): Promise<boolean>;
  checkExternalChange(): Promise<void>;
  /** 前回のタブを復元し、開けなかった件数を返す。 */
  restore(paths: string[], active: string | null): Promise<number>;
}

interface Tab {
  id: number;
  session: Session;
}

/** パスからファイル名と空要素を除いたフォルダの並びを取り出す。 */
function dirsOf(path: string): string[] {
  const parts = path.split(/[/\\]/).filter((p) => p.length > 0);
  parts.pop();
  return parts;
}

/** フォルダの並びの末尾 k 個を / でつないだ文字列を返す。 */
function tailKey(dirs: string[], k: number): string {
  return dirs.slice(-k).join('/');
}

/** 同じ名前のタブを区別するための最短のフォルダ並び（hint）をタブ ID ごとに計算する。 */
function computeHints(tabs: readonly Tab[]): Map<number, string | null> {
  const hints = new Map<number, string | null>();
  const byName = new Map<string, { id: number; dirs: string[] }[]>();

  for (const tab of tabs) {
    const path = tab.session.state().path;
    if (path === null) {
      hints.set(tab.id, null);
      continue;
    }
    const name = fileNameOf(path);
    const list = byName.get(name) ?? [];
    list.push({ id: tab.id, dirs: dirsOf(path) });
    byName.set(name, list);
  }

  for (const group of byName.values()) {
    if (group.length < 2) {
      for (const item of group) {
        hints.set(item.id, null);
      }
      continue;
    }
    const maxLen = Math.max(...group.map((item) => item.dirs.length));
    for (const item of group) {
      let chosen: string | null = null;
      for (let k = 1; k <= maxLen; k++) {
        const candidate = tailKey(item.dirs, k);
        const collides = group.some(
          (other) => other !== item && tailKey(other.dirs, k) === candidate,
        );
        if (!collides) {
          chosen = candidate;
          break;
        }
      }
      hints.set(item.id, chosen ?? item.dirs.join('/'));
    }
  }

  return hints;
}

/** 複数の文書タブを管理するオブジェクトを作成する。 */
export function createTabs(deps: TabsDeps): Tabs {
  let nextId = 1;
  let tabs: Tab[] = [];
  let currentId = 0;
  let queue: Promise<unknown> = Promise.resolve();

  // 開く・閉じる・保存・外での変更の確認を 1 つずつ順に行う
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = queue.then(fn, fn);
    queue = p.catch(() => undefined);
    return p;
  };

  /** ファイルを開いた・新しい場所へ保存した通知を送る（例外が出ても処理は止めない）。 */
  const opened = (path: string | null): void => {
    if (path === null) return;
    try {
      deps.onOpened?.(path);
    } catch {
      // 記録処理が失敗しても開く・保存の動作自体は継続する
    }
  };

  /** 操作の前後でタブのパスが新しい場所へ変わった場合だけ onOpened を呼ぶ。 */
  const watchPath = async <T>(tab: Tab, fn: () => Promise<T>): Promise<T> => {
    const before = tab.session.state().path;
    const result = await fn();
    const after = tab.session.state().path;
    if (after !== null && after !== before) opened(after);
    return result;
  };

  const keyOf = async (path: string): Promise<string | null> => {
    try {
      return (await deps.fileKey(path)) ?? null;
    } catch {
      return null;
    }
  };

  const findOpen = async (path: string, exceptId?: number): Promise<Tab | undefined> => {
    const byPath = tabs.find((t) => t.id !== exceptId && t.session.state().path === path);
    if (byPath !== undefined) return byPath;

    const targetKey = await keyOf(path);
    if (targetKey === null) return undefined;

    for (const tab of tabs) {
      if (tab.id === exceptId) continue;
      const tabPath = tab.session.state().path;
      if (tabPath === null) continue;
      const tabKey = await keyOf(tabPath);
      if (tabKey !== null && tabKey === targetKey) {
        return tab;
      }
    }
    return undefined;
  };

  const makeTab = (quiet?: { on: boolean }): Tab => {
    const id = nextId++;
    const files: FileAccess = {
      pickOpenPath: () => deps.files.pickOpenPath(),
      pickSavePath: async (suggestedName: string) => {
        const picked = await deps.files.pickSavePath(suggestedName);
        if (picked === null) return null;
        // 別タブで既に開いているファイルへの上書き保存を防ぐ
        const conflict = await findOpen(picked, id);
        if (conflict !== undefined) {
          await deps.prompts.notify(
            `「${fileNameOf(picked)}」は別のタブで開いています。別の名前で保存してください。`,
          );
          return null;
        }
        // 別表記の同一ファイル（大文字小文字やリンク）を選んだ場合は、現パスを返して通常保存と同じ扱いにする
        const own = tabs.find((t) => t.id === id)?.session.state().path ?? null;
        if (own !== null && own !== picked) {
          const ownKey = await keyOf(own);
          if (ownKey !== null && ownKey === (await keyOf(picked))) return own;
        }
        return picked;
      },
      read: (path: string) => deps.files.read(path),
      write: (path: string, bytes: Uint8Array) => deps.files.write(path, bytes),
    };

    const prompts: Prompts =
      quiet === undefined
        ? deps.prompts
        : {
            confirmUnsaved: (name) => deps.prompts.confirmUnsaved(name),
            notify: async (message) => {
              // 復元で開く間だけ知らせを出さず、戻した後は通常のタブと同じく知らせる
              if (quiet.on) return;
              await deps.prompts.notify(message);
            },
          };

    const sessionDeps: SessionDeps = {
      files,
      prompts,
      onChange: () => {
        // タブ配列へ組み込む前のセッション初期化中は通知しない
        if (tabs.some((t) => t.id === id)) {
          deps.onChange();
        }
      },
    };
    if (deps.external !== undefined) {
      sessionDeps.external = deps.external;
    }

    return { id, session: createSession(sessionDeps) };
  };

  const initial = makeTab();
  tabs = [initial];
  currentId = initial.id;

  const activeTab = (): Tab => tabs.find((t) => t.id === currentId) ?? tabs[0]!;

  const openOne = async (path: string): Promise<void> => {
    const existing = await findOpen(path);
    if (existing !== undefined) {
      currentId = existing.id;
      deps.onChange();
      opened(existing.session.state().path);
      return;
    }

    // 既存タブのセッションを使うと未保存の確認が出るため、開くたびに新しいセッションを使う
    const tab = makeTab();
    await tab.session.openPath(path);
    if (tab.session.state().path !== path) {
      return;
    }

    const only = tabs.length === 1 ? tabs[0] : undefined;
    const onlyState = only?.session.state();
    const isPristineUntitled =
      only !== undefined &&
      onlyState !== undefined &&
      onlyState.path === null &&
      onlyState.text === '';

    if (isPristineUntitled) {
      tabs = [tab];
    } else {
      tabs.push(tab);
    }
    currentId = tab.id;
    deps.onChange();
    opened(path);
  };

  const openList = async (paths: string[]): Promise<void> => {
    if (paths.length === 0) return;

    const invalid: string[] = [];
    const valid: string[] = [];
    for (const p of paths) {
      if (isOpenablePath(p)) {
        valid.push(p);
      } else {
        invalid.push(p);
      }
    }

    if (invalid.length > 0) {
      const names = invalid.map(fileNameOf).join('、');
      await deps.prompts.notify(
        `開けないファイルがあります（${names}）。.md・.markdown・.txt のファイルを開けます。`,
      );
    }

    for (const p of valid) {
      await openOne(p);
    }
  };

  return {
    list(): TabInfo[] {
      const hints = computeHints(tabs);
      return tabs.map((tab) => {
        const s = tab.session.state();
        return {
          id: tab.id,
          name: s.path === null ? '無題' : fileNameOf(s.path),
          hint: hints.get(tab.id) ?? null,
          path: s.path,
          dirty: isDirty(s),
        };
      });
    },

    activeId: () => currentId,

    state: () => activeTab().session.state(),

    edit(text: string): void {
      activeTab().session.edit(text);
    },

    toggleMode(): void {
      activeTab().session.toggleMode();
    },

    newTab(): void {
      const pristine = tabs.find((t) => {
        const s = t.session.state();
        return s.path === null && s.text === '';
      });
      const target = pristine ?? makeTab();
      // 配列へ追加した後に toggleMode を呼ぶことでセッション変更通知を漏れなく届ける
      if (pristine === undefined) {
        tabs.push(target);
      }
      currentId = target.id;
      if (target.session.state().mode !== 'edit') {
        target.session.toggleMode();
      }
      deps.onChange();
    },

    activate(id: number): void {
      if (id === currentId) return;
      if (!tabs.some((t) => t.id === id)) return;
      currentId = id;
      deps.onChange();
    },

    next(): void {
      if (tabs.length <= 1) return;
      const idx = tabs.findIndex((t) => t.id === currentId);
      const nextIdx = (idx + 1) % tabs.length;
      currentId = tabs[nextIdx]!.id;
      deps.onChange();
    },

    previous(): void {
      if (tabs.length <= 1) return;
      const idx = tabs.findIndex((t) => t.id === currentId);
      const prevIdx = (idx - 1 + tabs.length) % tabs.length;
      currentId = tabs[prevIdx]!.id;
      deps.onChange();
    },

    openWithDialog(): Promise<void> {
      return serial(async () => {
        const path = await deps.files.pickOpenPath();
        if (path !== null) {
          await openList([path]);
        }
      });
    },

    openPaths(paths: string[]): Promise<void> {
      return serial(() => openList(paths));
    },

    close(id: number): Promise<boolean> {
      return serial(async () => {
        const idx = tabs.findIndex((t) => t.id === id);
        if (idx < 0) return false;
        const tab = tabs[idx]!;

        if (isDirty(tab.session.state())) {
          if (currentId !== tab.id) {
            currentId = tab.id;
            deps.onChange();
          }
          const ok = await watchPath(tab, () => tab.session.confirmClose());
          if (!ok) return false;
        }

        const closeIdx = tabs.findIndex((t) => t.id === id);
        if (closeIdx < 0) return false;
        const wasActive = currentId === id;
        tabs.splice(closeIdx, 1);

        if (tabs.length === 0) {
          const fresh = makeTab();
          tabs = [fresh];
          currentId = fresh.id;
        } else if (wasActive) {
          const nextTab = tabs[closeIdx] ?? tabs[closeIdx - 1];
          if (nextTab !== undefined) {
            currentId = nextTab.id;
          }
        }
        deps.onChange();
        return true;
      });
    },

    save(): Promise<boolean> {
      // 待機中にアクティブタブが切り替わっても、呼び出し時点のタブを保存対象にする
      const target = activeTab();
      return serial(() => watchPath(target, () => target.session.save()));
    },

    saveAs(): Promise<boolean> {
      // 待機中にアクティブタブが切り替わっても、呼び出し時点のタブを保存対象にする
      const target = activeTab();
      return serial(() => watchPath(target, () => target.session.saveAs()));
    },

    confirmCloseAll(): Promise<boolean> {
      return serial(async () => {
        for (const tab of [...tabs]) {
          if (!isDirty(tab.session.state())) continue;
          if (currentId !== tab.id) {
            currentId = tab.id;
            deps.onChange();
          }
          const ok = await watchPath(tab, () => tab.session.confirmClose());
          if (!ok) return false;
        }
        return true;
      });
    },

    checkExternalChange(): Promise<void> {
      const target = activeTab();
      return serial(() => target.session.checkExternalChange());
    },

    restore(paths: string[], active: string | null): Promise<number> {
      return serial(async () => {
        const first = active === null ? -1 : paths.indexOf(active);
        const order: number[] = first >= 0 ? [first] : [];
        for (let i = paths.length - 1; i >= 0; i--) {
          if (i !== first) order.push(i);
        }

        // すでにタブ列に入れた復元タブの paths 内での位置
        const placed: number[] = [];
        let failed = 0;

        for (const i of order) {
          const path = paths[i]!;
          if (!isOpenablePath(path)) {
            failed++;
            continue;
          }
          if ((await findOpen(path)) !== undefined) continue;

          const quiet = { on: true };
          const tab = makeTab(quiet);
          try {
            await tab.session.openPath(path);
          } finally {
            quiet.on = false;
          }
          if (tab.session.state().path !== path) {
            failed++;
            continue;
          }

          // 入れる時点で閲覧モードの手つかずの無題だけが表示されていれば置き換える
          const only = tabs.length === 1 ? tabs[0] : undefined;
          const s = only?.session.state();
          const replace =
            placed.length === 0 &&
            only !== undefined &&
            s !== undefined &&
            only.id === currentId &&
            s.path === null &&
            s.text === '' &&
            s.mode === 'view';

          if (replace) {
            tabs = [tab];
            currentId = tab.id;
          } else {
            const insertAt = placed.filter((p) => p < i).length;
            tabs.splice(insertAt, 0, tab);
          }
          placed.push(i);
          deps.onChange();
        }

        return failed;
      });
    },
  };
}
