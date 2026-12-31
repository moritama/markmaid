/** 保存対象のタブ状態 */
export interface SavedTabs {
  paths: string[];
  active: string | null;
}

/**
 * 開いているタブ一覧から、保存対象（無題を除いたパス列とアクティブなパス）を抽出する。
 * アクティブなタブが無題または一覧に見つからない場合、active は null とする。
 */
export function savedTabs(
  tabs: readonly { id: number; path: string | null }[],
  activeId: number,
): SavedTabs {
  const paths: string[] = [];
  let active: string | null = null;
  for (const tab of tabs) {
    if (tab.path === null) continue;
    paths.push(tab.path);
    if (tab.id === activeId) active = tab.path;
  }
  return { paths, active };
}

/** タブ状態の記録を直列化して管理するコントローラ */
export interface TabMemory {
  update(tabs: SavedTabs): void;
  start(): void;
  settled(): Promise<void>;
}

/** 保存内容が等しいかを要素単位で比較する */
function sameSavedTabs(a: SavedTabs | null, b: SavedTabs | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.active !== b.active || a.paths.length !== b.paths.length) return false;
  for (let i = 0; i < a.paths.length; i += 1) {
    if (a.paths[i] !== b.paths[i]) return false;
  }
  return true;
}

/** 保存中に外部から渡された配列が書き換えられないよう複製する */
function cloneSavedTabs(tabs: SavedTabs): SavedTabs {
  return { paths: [...tabs.paths], active: tabs.active };
}

/**
 * タブ状態の保存を 1 つずつ順に行うメモリ管理を作成する。
 * start() が呼ばれるまでは最新の値のみを保持し、save() は呼ばない。
 */
export function createTabMemory(save: (tabs: SavedTabs) => Promise<void>): TabMemory {
  let started = false;
  let running = false;
  let latest: SavedTabs | null = null;
  let saved: SavedTabs | null = null;
  const waiters: (() => void)[] = [];

  const flushWaiters = (): void => {
    while (waiters.length > 0) {
      waiters.shift()?.();
    }
  };

  const pump = (): void => {
    if (!started || running) return;
    if (latest === null || sameSavedTabs(latest, saved)) {
      flushWaiters();
      return;
    }

    const target = latest;
    running = true;

    let promise: Promise<void>;
    try {
      promise = Promise.resolve(save(cloneSavedTabs(target)));
    } catch (err) {
      promise = Promise.reject(err);
    }

    promise
      .then(
        () => {
          saved = target;
        },
        () => {
          // 失敗時は直前の成功状態を忘れるが、待機中の新しい更新が無ければ自ら再試行しない
          saved = null;
          if (sameSavedTabs(latest, target)) {
            latest = null;
          }
        },
      )
      .then(() => {
        running = false;
        pump();
      });
  };

  return {
    update(tabs: SavedTabs): void {
      latest = cloneSavedTabs(tabs);
      pump();
    },
    start(): void {
      started = true;
      pump();
    },
    settled(): Promise<void> {
      if (!running) return Promise.resolve();
      return new Promise<void>((resolve) => {
        waiters.push(resolve);
      });
    },
  };
}
