import { createCommandGate, type Command } from './core/commands';
import { dirtyMarks } from './core/dirty-marks';
import { createFolderTree } from './core/folder-tree';
import { parseOutlinePrefs, type OutlinePrefs } from './core/outline';
import { windowTitle } from './core/session';
import { fileKeyFor, isFindKey, isOutlineKey, isSidebarKey, shortcutFor, tabKeyFor } from './core/shortcuts';
import { parseSidePrefs, type SidePrefs } from './core/side-layout';
import { clampSidebarWidth, parseSidebarPrefs, type SidebarPrefs } from './core/sidebar-layout';
import { createTabMemory, savedTabs } from './core/tab-memory';
import { createTabs } from './core/tabs';
import { toggleTask } from './core/tasks';
import { appVersion } from './platform/tauri-app-info';
import { onMenuCommand } from './platform/tauri-commands';
import { tauriExternalChanges } from './platform/tauri-external-changes';
import { tauriFileAccess } from './platform/tauri-file-access';
import { tauriFileKey } from './platform/tauri-file-key';
import { tauriFolders } from './platform/tauri-folders';
import { tauriHistory } from './platform/tauri-history';
import { createTauriImageLoader } from './platform/tauri-images';
import { onOpenFiles } from './platform/tauri-launch';
import { tauriLinkOpener } from './platform/tauri-link-opener';
import { onCloseTab } from './platform/tauri-menu';
import { tauriPrompts } from './platform/tauri-prompts';
import { tauriRecent } from './platform/tauri-recent';
import { createTauriWindow } from './platform/tauri-window';
import { createFindBar, createFinder } from './ui/find';
import { createFolderList } from './ui/folder-list';
import { attachLinkHandler } from './ui/links';
import { createOutline } from './ui/outline';
import { createPreview } from './ui/preview';
import { createSide } from './ui/side';
import { createTabBar } from './ui/tab-bar';
import { createWorkspace } from './ui/workspace';

const root = document.querySelector<HTMLElement>('#preview')!;
const findBarEl = document.querySelector<HTMLElement>('#find-bar')!;
const editorPane = document.querySelector<HTMLElement>('#editor')!;
const tabBarEl = document.querySelector<HTMLElement>('#tab-bar')!;
const scroller = document.querySelector<HTMLElement>('.preview-pane') ?? undefined;
const toggleButton = document.querySelector<HTMLButtonElement>('#toggle-mode')!;
const outlineEl = document.querySelector<HTMLElement>('#outline')!;
const openButton = document.querySelector<HTMLButtonElement>('#open')!;
const openFolderButton = document.querySelector<HTMLButtonElement>('#open-folder')!;
const sidebarEl = document.querySelector<HTMLElement>('#sidebar')!;
const sidebarResizerEl = document.querySelector<HTMLElement>('#sidebar-resizer')!;
const status = document.querySelector<HTMLElement>('.status')!;
const versionLabel = document.querySelector<HTMLElement>('#version')!;
// CodeMirror の keymap と同じ決め方で Mod が Cmd か Ctrl かを判定する
const isMac = /Mac/.test(navigator.platform);
const appWindow = createTauriWindow();
/** 前回のタブの記録。start() までは保存しない（復元の前の「無題」だけの状態で前回の記録を消さないため）。 */
const tabMemory = createTabMemory((t) => tauriHistory.rememberTabs(t.paths, t.active));
/**
 * 指定の Promise が完了するか、指定ミリ秒が経過するまで待機する。
 * 先に Promise が終わった場合は不要になったタイマーを解除する。
 */
async function raceTimeout(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

const findBar = createFindBar(findBarEl, createFinder(root));
attachLinkHandler(root, tauriLinkOpener);
const images = createTauriImageLoader(() => tabs.state().path);
const preview = createPreview(root, {
  loadMermaid: async () => (await import('mermaid')).default,
  loadImage: (p) => images.load(p),
  onRender: () => {
    findBar.refresh();
    outline.refresh();
  },
  onToggleTask: (index, checked) => {
    if (tabs.state().mode !== 'view') return false;
    const next = toggleTask(tabs.state().text, index, checked);
    if (next === null) {
      status.textContent = 'チェックを付け外しできませんでした。編集モードで直してください。';
      return false;
    }
    status.textContent = '';
    // sync() 内でプレビューを再描画させないため、tabs.edit より先に shownText を更新する
    shownText = next;
    workspace.syncText(next);
    tabs.edit(next);
    return true;
  },
});

/** 現在画面に出しているタブ ID と文字。編集で来た文字はエディタへ戻さない。 */
let shownId: number | null = null;
let shownText = '';
let shownTitle = '';
let shownPath: string | null = null;
let knownIds = new Set<number>();

const workspace = createWorkspace(editorPane, {
  preview,
  loadEditor: async () => (await import('./ui/editor')).createEditor,
  onEdit: (text) => {
    shownText = text;
    tabs.edit(text);
  },
  ...(scroller ? { scroller } : {}),
});

const outline = createOutline(outlineEl, {
  preview: root,
  scroller: scroller ?? root,
  onJump: (top) => workspace.scrollPreviewTo(top),
});

const tabBar = createTabBar(tabBarEl, {
  onActivate: (id) => tabs.activate(id),
  onClose: (id) => void tabs.close(id),
});

const SIDEBAR_STORAGE_KEY = 'markmaid.sidebar';

/** 保存されたサイドバー設定を読み取る。読み取り失敗時は既定値を返す。 */
function loadSidebarPrefs(): SidebarPrefs {
  try {
    return parseSidebarPrefs(localStorage.getItem(SIDEBAR_STORAGE_KEY));
  } catch {
    return parseSidebarPrefs(null);
  }
}

/** サイドバー設定を保存する。保存できない環境でも例外を出さずに続ける。 */
function saveSidebarPrefs(prefs: SidebarPrefs): void {
  try {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, JSON.stringify({ visible: prefs.visible, width: prefs.width }));
  } catch {
    // ストレージ無効時や容量超過時も表示操作自体は続行する
  }
}

const sidebarPrefs = loadSidebarPrefs();

const OUTLINE_STORAGE_KEY = 'markmaid.outline';

/** 保存された目次の表示設定を読み取る。読み取り失敗時は既定値（非表示）を返す。 */
function loadOutlinePrefs(): OutlinePrefs {
  try {
    return parseOutlinePrefs(localStorage.getItem(OUTLINE_STORAGE_KEY));
  } catch {
    return parseOutlinePrefs(null);
  }
}

/** 目次の表示設定を保存する。保存できない環境でも例外を出さずに続ける。 */
function saveOutlinePrefs(prefs: OutlinePrefs): void {
  try {
    localStorage.setItem(OUTLINE_STORAGE_KEY, JSON.stringify({ visible: prefs.visible }));
  } catch {
    // ストレージ無効時や容量超過時も表示操作自体は続行する
  }
}

const outlinePrefs = loadOutlinePrefs();

const SIDE_STORAGE_KEY = 'markmaid.side';

/** 保存された左側の段の設定を読み取る。読み取り失敗時は既定値を返す。 */
function loadSidePrefs(): SidePrefs {
  try {
    return parseSidePrefs(localStorage.getItem(SIDE_STORAGE_KEY));
  } catch {
    return parseSidePrefs(null);
  }
}

/** 左側の段の設定を保存する。保存できない環境でも例外を出さずに続ける。 */
function saveSidePrefs(prefs: SidePrefs): void {
  try {
    localStorage.setItem(SIDE_STORAGE_KEY, JSON.stringify({ folderOpen: prefs.folderOpen, split: prefs.split }));
  } catch {
    // ストレージ無効時や容量超過時も表示操作自体は続行する
  }
}

const sidePrefs = loadSidePrefs();

const folderList = createFolderList(sidebarEl, {
  onToggle: (relative) => void tree.toggle(relative),
  onOpen: (relative) => openFromFolder(relative),
});

const tree = createFolderTree({
  folders: tauriFolders,
  onChange: () => renderSidebar(),
});

const side = createSide(document, {
  onToggleFolder: () => {
    sidePrefs.folderOpen = !sidePrefs.folderOpen;
    saveSidePrefs(sidePrefs);
    layoutSide();
  },
  onToggleOutline: () => {
    outlinePrefs.visible = !outlinePrefs.visible;
    saveOutlinePrefs(outlinePrefs);
    layoutSide();
  },
  onOpenFolder: () => openFolder(),
  onSplit: (split, done) => {
    sidePrefs.split = split;
    if (done) saveSidePrefs(sidePrefs);
    layoutSide();
  },
});

let shownOutlineVisible: boolean | null = null;

/** 左側の二段と幅を描画し、目次の表示状態が変わったときだけ目次本体を更新する。 */
function layoutSide(): void {
  const folder = tree.folder();
  side.render({
    visible: sidebarPrefs.visible,
    width: clampSidebarWidth(sidebarPrefs.width, window.innerWidth),
    folderName: folder === null ? null : folder.name,
    folderOpen: sidePrefs.folderOpen,
    outlineOpen: outlinePrefs.visible,
    split: sidePrefs.split,
  });
  const nextOutlineVisible = sidebarPrefs.visible && outlinePrefs.visible;
  if (shownOutlineVisible !== nextOutlineVisible) {
    shownOutlineVisible = nextOutlineVisible;
    outline.setVisible(nextOutlineVisible);
  }
}

/** フォルダを開けたときに左側全体とフォルダの段を開いて保存・反映する。 */
function revealFolderSection(): void {
  sidebarPrefs.visible = true;
  sidePrefs.folderOpen = true;
  saveSidebarPrefs(sidebarPrefs);
  saveSidePrefs(sidePrefs);
  layoutSide();
}

/** フォルダ一覧からファイルを開き、許可失敗時は通知して一覧を読み直す。 */
function openFromFolder(relative: string): void {
  const folder = tree.folder();
  if (folder === null) return;
  void tauriFolders
    .allowFile(folder.id, relative)
    .then((filePath) => tabs.openPaths([filePath]))
    .catch(() => {
      status.textContent = 'ファイルを開けませんでした。一覧を読み直します。';
      void tree.refresh().catch(() => {});
    });
}

/** 最後にサイドバーを描画したときの「見ているパスと未保存パス集合」を表す鍵。 */
let lastSidebarKey: string | null = null;

/** タブ一覧から、ファイルパスを持つ未保存ドキュメントのパス一覧を返す。 */
function dirtyPaths(): string[] {
  return tabs
    .list()
    .filter((t): t is typeof t & { path: string } => t.dirty && t.path !== null)
    .map((t) => t.path);
}

/** 見ているパスと未保存パスの集合（順不同）から再描画判定用の鍵を作る。 */
function sidebarKey(activePath: string | null, paths: readonly string[]): string {
  return JSON.stringify([activePath, [...paths].sort()]);
}

/** フォルダツリーの状態に合わせてサイドバーの一覧と左側の表示を同期する。 */
function renderSidebar(): void {
  const active = tabs.state().path;
  const paths = dirtyPaths();
  lastSidebarKey = sidebarKey(active, paths);
  const folder = tree.folder();
  if (folder !== null) {
    const rows = tree.rows();
    folderList.render('', rows, active, dirtyMarks(rows, paths));
  }
  layoutSide();
}

let checking = false;
let recheck = false;
const checkExternal = (): void => {
  if (checking) {
    recheck = true;
    return;
  }
  checking = true;
  void tabs
    .checkExternalChange()
    .catch(() => {})
    .finally(() => {
      checking = false;
      if (recheck) {
        recheck = false;
        checkExternal();
      }
    });
};

/** タブ管理の状態をタブバー・窓の題名・編集ボタン・ワークスペース表示に同期する。 */
function sync(): void {
  const list = tabs.list();
  const id = tabs.activeId();
  const state = tabs.state();
  tabMemory.update(savedTabs(list, id));

  tabBar.render(list, id);
  if (sidebarKey(state.path, dirtyPaths()) !== lastSidebarKey) {
    renderSidebar();
  }

  const title = windowTitle(state);
  if (title !== shownTitle) {
    shownTitle = title;
    appWindow.setTitle(title).catch(() => {});
  }
  toggleButton.setAttribute('aria-pressed', String(state.mode === 'edit'));
  preview.setTasksEnabled?.(state.mode === 'view');

  const ids = new Set(list.map((t) => t.id));
  for (const old of knownIds) {
    if (!ids.has(old)) workspace.forgetTab(old);
  }
  knownIds = ids;

  const pathChanged = id === shownId && state.path !== shownPath;
  shownPath = state.path;
  if (pathChanged) {
    void tree.refresh().catch(() => {});
    // 文字も変わっている場合は、下の showTab 内で画像キャッシュ破棄と再描画が行われる
    if (state.text === shownText) {
      images.clear();
      void preview.update(state.text);
    }
  }

  if (id === shownId && state.text === shownText) return;

  const switched = id !== shownId;
  shownId = id;
  shownText = state.text;
  images.clear();
  if (switched) {
    status.textContent = '';
    if (state.mode === 'edit') findBar.close();
  }
  workspace.showTab(id, state.text, state.mode).catch(() => {
    // 待機中に別のタブへ切り替わった場合は現在のタブのモードを変更しない
    if (tabs.activeId() !== id || tabs.state().mode !== 'edit') return;
    tabs.toggleMode();
    void workspace.setMode('view');
    status.textContent = 'エディタを読み込めませんでした。もう一度お試しください。';
  });
  if (switched) checkExternal();
}

/** 最近使ったファイルへ 1 件ずつ呼んだ順に記録する列。 */
let remembering: Promise<void> = Promise.resolve();

/** 開いたまたは別名保存したファイルを最近使ったファイルへ順次記録する。失敗しても継続する。 */
function rememberFile(path: string): void {
  remembering = remembering.then(() => tauriRecent.rememberFile(path)).catch(() => {});
}

const tabs = createTabs({
  files: tauriFileAccess,
  prompts: tauriPrompts,
  fileKey: tauriFileKey,
  onChange: () => sync(),
  external: tauriExternalChanges,
  onOpened: (path) => rememberFile(path),
});

/** 空の「無題」を編集モードで出し、エディタにフォーカスする。 */
function newFile(): void {
  const before = tabs.activeId();
  tabs.newTab();
  findBar.close();
  status.textContent = '';
  // 別のタブへ移ったときは sync 内の showTab がエディタ表示とフォーカスを行うため不要
  if (tabs.activeId() !== before) return;
  // 同じタブのまま編集モードへ変わった場合、sync は「同一 ID・同一本文」で早期復帰するためここで切り替える
  const id = before;
  workspace.setMode('edit').catch(() => {
    if (tabs.activeId() !== id || tabs.state().mode !== 'edit') return;
    tabs.toggleMode();
    void workspace.setMode('view');
    status.textContent = 'エディタを読み込めませんでした。もう一度お試しください。';
  });
}

/** 閲覧モードと編集モードを切り替える。読み込み失敗時は閲覧モードへ戻し通知する。 */
async function toggleMode(): Promise<void> {
  const id = tabs.activeId();
  tabs.toggleMode();
  const next = tabs.state().mode;
  if (next === 'edit') findBar.close();
  status.textContent = '';
  try {
    await workspace.setMode(next);
  } catch {
    // 待機中に別タブへ切り替わった、または別の切り替え操作が走った場合は上書きしない
    if (tabs.activeId() !== id || tabs.state().mode !== next) return;
    tabs.toggleMode();
    void workspace.setMode('view');
    status.textContent = 'エディタを読み込めませんでした。もう一度お試しください。';
  }
}

/** キーとメニューからの二重実行を抑止するゲート。 */
const gate = createCommandGate(() => performance.now());

/** フォルダ選択ダイアログを開き、選ばれた場合は一覧を表示する。 */
function openFolder(): void {
  void tree
    .choose()
    .then((opened) => {
      if (opened) revealFolderSection();
    })
    .catch(() => {
      status.textContent = 'フォルダを開けませんでした。';
    });
}

/** 操作コマンドをキー・メニュー共通の経路で実行する。 */
function runCommand(command: Command): void {
  switch (command) {
    case 'new':
      newFile();
      break;
    case 'open':
      void tabs.openWithDialog();
      break;
    case 'open-folder':
      openFolder();
      break;
    case 'save':
      void tabs.save();
      break;
    case 'save-as':
      void tabs.saveAs();
      break;
    case 'find':
      if (tabs.state().mode === 'view') findBar.open();
      else workspace.openFind();
      break;
    case 'toggle-mode':
      void toggleMode();
      break;
    case 'toggle-sidebar':
      sidebarPrefs.visible = !sidebarPrefs.visible;
      saveSidebarPrefs(sidebarPrefs);
      layoutSide();
      break;
    case 'toggle-outline':
      if (sidebarPrefs.visible && outlinePrefs.visible) {
        outlinePrefs.visible = false;
        saveOutlinePrefs(outlinePrefs);
      } else {
        if (!sidebarPrefs.visible) {
          sidebarPrefs.visible = true;
          saveSidebarPrefs(sidebarPrefs);
        }
        outlinePrefs.visible = true;
        saveOutlinePrefs(outlinePrefs);
      }
      layoutSide();
      break;
    case 'next-tab':
      tabs.next();
      break;
    case 'previous-tab':
      tabs.previous();
      break;
    default:
      break;
  }
}

window.addEventListener(
  'keydown',
  (e) => {
    const input = {
      key: e.key,
      metaKey: e.metaKey,
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      isComposing: e.isComposing || e.keyCode === 229,
    };
    if (isFindKey(input, isMac)) {
      if (tabs.state().mode === 'view') {
        e.preventDefault();
        if (gate('find', 'key')) runCommand('find');
      }
      return;
    }
    if (isOutlineKey(input, isMac)) {
      e.preventDefault();
      if (gate('toggle-outline', 'key')) runCommand('toggle-outline');
      return;
    }
    if (isSidebarKey(input, isMac)) {
      e.preventDefault();
      if (gate('toggle-sidebar', 'key')) runCommand('toggle-sidebar');
      return;
    }
    const tabKey = tabKeyFor(input, isMac);
    if (tabKey !== null) {
      e.preventDefault();
      if (tabKey === 'close-tab') void tabs.close(tabs.activeId());
      else if (gate(tabKey, 'key')) runCommand(tabKey);
      return;
    }
    const fileKey = fileKeyFor(input, isMac);
    if (fileKey !== null) {
      e.preventDefault();
      if (gate(fileKey, 'key')) runCommand(fileKey);
      return;
    }
    const shortcut = shortcutFor(input, isMac);
    if (shortcut === null) return;
    e.preventDefault();
    if (gate(shortcut, 'key')) runCommand(shortcut);
  },
  { capture: true },
);
toggleButton.addEventListener('click', () => void toggleMode());
openButton.addEventListener('click', () => void tabs.openWithDialog());
openFolderButton.addEventListener('click', () => openFolder());

let sidebarDrag: { startX: number; startWidth: number } | null = null;
sidebarResizerEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  sidebarDrag = {
    startX: e.clientX,
    startWidth: clampSidebarWidth(sidebarPrefs.width, window.innerWidth),
  };
  try {
    sidebarResizerEl.setPointerCapture(e.pointerId);
  } catch {
    // 非接続要素やテスト環境で例外が出ても window リスナーで追従する
  }
});
window.addEventListener('pointermove', (e) => {
  if (sidebarDrag === null) return;
  sidebarPrefs.width = clampSidebarWidth(
    sidebarDrag.startWidth + (e.clientX - sidebarDrag.startX),
    window.innerWidth,
  );
  layoutSide();
});
const endSidebarDrag = (): void => {
  if (sidebarDrag === null) return;
  sidebarDrag = null;
  saveSidebarPrefs(sidebarPrefs);
};
window.addEventListener('pointerup', endSidebarDrag);
window.addEventListener('pointercancel', endSidebarDrag);
window.addEventListener('resize', () => {
  layoutSide();
});

appWindow.onDrop((paths) => void tabs.openPaths(paths)).catch(() => {});
appWindow
  .guardClose(async () => {
    const ok = await tabs.confirmCloseAll();
    // 前回のタブと最近使ったファイルの記録を合わせて最長 1 秒待ち、失敗しても閉じる
    if (ok) await raceTimeout(Promise.all([tabMemory.settled(), remembering]), 1000).catch(() => {});
    return ok;
  })
  .catch(() => {
    status.textContent = '閉じる前の確かめを準備できませんでした。保存してから閉じてください。';
  });
void onCloseTab(() => void tabs.close(tabs.activeId())).catch(() => {});
void onMenuCommand((command) => {
  if (gate(command, 'menu')) runCommand(command);
}).catch(() => {});

/** 最近使ったフォルダのメニューから選ばれたフォルダを開く。 */
function openRecentFolder(): void {
  void tree
    .openFrom(() => tauriRecent.takeFolder())
    .then((opened) => {
      if (opened) revealFolderSection();
    })
    .catch(() => {
      status.textContent = 'フォルダを開けませんでした。';
    });
}

try {
  void tauriRecent.onFolder(() => openRecentFolder()).catch(() => {});
  void tauriRecent
    .onMissing((item) => {
      const list = item.kind === 'folder' ? '最近使ったフォルダ' : '最近使ったファイル';
      void tauriPrompts
        .notify(`「${item.name}」が見つかりません。${list}の一覧から外しました。`)
        .catch(() => {});
    })
    .catch(() => {});
} catch {
  // 通知の購読に失敗してもアプリ自体は利用を続ける
}

window.addEventListener('focus', () => {
  checkExternal();
  void tree.refresh().catch(() => {});
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') checkExternal();
});
setInterval(() => {
  if (document.visibilityState === 'visible') checkExternal();
}, 2000);

layoutSide();
sync();
// 版を取れなくても、空のまま使える
appVersion().then((v) => {
  versionLabel.textContent = `v${v}`;
}).catch(() => {});

/** 起動の引数などで渡されたファイルを開く処理（最後のもの）。 */
let launchedOpen: Promise<void> = Promise.resolve();

/** 前回のタブを戻し、渡されたファイルを開き、開けなかった数を出す。 */
async function startup(): Promise<void> {
  let failed = 0;
  const restoring = (async () => {
    try {
      const restored = await tauriHistory.restoreTabs();
      failed = restored.missing + (await tabs.restore(restored.paths, restored.active));
    } catch {
      // 記録を読めなくても、空の「無題」のまま使える（知らせない）
    } finally {
      tabMemory.start();
    }
  })();
  // つながらないネットワークの場所があっても、ダブルクリックしたファイルを待たせない
  await raceTimeout(restoring, 1500);
  try {
    await onOpenFiles((paths) => {
      launchedOpen = tabs.openPaths(paths);
    });
  } catch {
    // 受け取れなくても続ける
  }
  await restoring;
  await launchedOpen.catch(() => {});
  // 渡されたファイルへの切り替えで .status は消えるので、その後に出す
  if (failed > 0) status.textContent = `前回のファイルのうち ${failed} 件を開けませんでした。`;
}
void startup();
void tree.restore().catch(() => false);
