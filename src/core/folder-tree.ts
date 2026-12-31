import type { FolderEntry, FolderInfo, Folders } from '../ports/folders';

/** ツリー上のフォルダまたはファイル 1 行を表すデータ。 */
export interface TreeRow {
  name: string;
  relative: string;
  path: string;
  kind: 'folder' | 'file';
  depth: number;
  expanded: boolean;
}

/** 読み取りエラーや件数上限超過など、一覧内に差し込む注記。 */
export interface TreeNote {
  relative: string;
  depth: number;
  message: string;
}

/** フォルダ階層の状態管理と非同期読み込みを提供するインターフェース。 */
export interface FolderTree {
  folder(): FolderInfo | null;
  rows(): (TreeRow | TreeNote)[];
  choose(): Promise<boolean>;
  restore(): Promise<boolean>;
  openFrom(pick: () => Promise<FolderInfo | null>): Promise<boolean>;
  toggle(relative: string): Promise<void>;
  refresh(): Promise<void>;
}

interface FolderContent {
  entries: FolderEntry[];
  truncated: boolean;
  error: string | null;
}

const collator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' });

/** フォルダを先、ファイルを後にし、同じ種別内は自然な日本語・数値順で並べる。 */
function compareEntries(a: FolderEntry, b: FolderEntry): number {
  if (a.kind !== b.kind) {
    return a.kind === 'folder' ? -1 : 1;
  }
  return collator.compare(a.name, b.name);
}

/** 読み取り失敗時の例外・文字列から表示用の理由を取り出す。 */
function formatErrorMessage(err: unknown): string {
  if (typeof err === 'string' && err.trim() !== '') return err;
  if (err instanceof Error && err.message.trim() !== '') return err.message;
  return 'フォルダを読み込めませんでした。';
}

/** フォルダツリーの展開状態と非同期結果の競合制御を行うモデルを生成する。 */
export function createFolderTree(deps: { folders: Folders; onChange(): void }): FolderTree {
  let current: FolderInfo | null = null;
  const contents = new Map<string, FolderContent>();
  const expanded = new Set<string>();
  const latest = new Map<string, number>();
  let generation = 0;
  let counter = 0;
  let openSeq = 0;
  let appliedSeq = 0;

  /** 指定パスの 1 段分を読み込み、世代と依頼順が最新であれば状態を反映する。 */
  async function load(relative: string): Promise<void> {
    if (current === null) return;
    const folderId = current.id;
    const gen = generation;
    const seq = ++counter;
    latest.set(relative, seq);

    try {
      const listing = await deps.folders.list(folderId, relative);
      if (gen !== generation || latest.get(relative) !== seq) return;
      const sorted = [...listing.entries].sort(compareEntries);
      contents.set(relative, {
        entries: sorted,
        truncated: listing.truncated,
        error: null,
      });
      deps.onChange();
    } catch (err) {
      if (gen !== generation || latest.get(relative) !== seq) return;
      contents.set(relative, {
        entries: [],
        truncated: false,
        error: formatErrorMessage(err),
      });
      deps.onChange();
    }
  }

  /** 選択または復元でフォルダを開き、後発の操作が先発を上書きするように管理する。 */
  async function open(pick: () => Promise<FolderInfo | null>): Promise<boolean> {
    const seq = ++openSeq;
    const info = await pick();
    if (info === null || seq < appliedSeq) return false;

    appliedSeq = seq;
    current = info;
    generation += 1;
    contents.clear();
    expanded.clear();
    latest.clear();
    deps.onChange();
    await load('');
    return true;
  }

  /** 見えている範囲をルートから再帰的に走査し、表示用の行配列を組み立てる。 */
  function collectRows(relative: string, depth: number, out: (TreeRow | TreeNote)[]): void {
    const item = contents.get(relative);
    if (item === undefined) return;
    if (item.error !== null) {
      out.push({ relative, depth, message: item.error });
      return;
    }

    for (const entry of item.entries) {
      const isExpanded = entry.kind === 'folder' && expanded.has(entry.relative);
      out.push({
        name: entry.name,
        relative: entry.relative,
        path: entry.path,
        kind: entry.kind,
        depth,
        expanded: isExpanded,
      });
      if (isExpanded) {
        collectRows(entry.relative, depth + 1, out);
      }
    }

    if (item.truncated) {
      out.push({
        relative,
        depth,
        message: '項目が多いため、一部だけを表示しています。',
      });
    }
  }

  /** ルートから展開状態をたどり、現在画面に見えている展開済みフォルダを収集する。 */
  function collectVisibleExpanded(relative: string, targets: string[]): void {
    const item = contents.get(relative);
    if (item === undefined || item.error !== null) return;
    for (const entry of item.entries) {
      if (entry.kind === 'folder' && expanded.has(entry.relative)) {
        targets.push(entry.relative);
        collectVisibleExpanded(entry.relative, targets);
      }
    }
  }

  return {
    folder(): FolderInfo | null {
      return current;
    },

    rows(): (TreeRow | TreeNote)[] {
      if (current === null) return [];
      const result: (TreeRow | TreeNote)[] = [];
      collectRows('', 0, result);
      return result;
    },

    choose(): Promise<boolean> {
      return open(() => deps.folders.choose());
    },

    restore(): Promise<boolean> {
      return open(() => deps.folders.restore());
    },

    openFrom(pick: () => Promise<FolderInfo | null>): Promise<boolean> {
      return open(pick);
    },

    async toggle(relative: string): Promise<void> {
      if (current === null) return;
      if (expanded.has(relative)) {
        expanded.delete(relative);
        deps.onChange();
        return;
      }
      expanded.add(relative);
      deps.onChange();
      await load(relative);
    },

    async refresh(): Promise<void> {
      if (current === null) return;
      const targets = [''];
      collectVisibleExpanded('', targets);
      await Promise.all(targets.map((relative) => load(relative)));
    },
  };
}
