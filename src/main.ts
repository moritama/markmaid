import { createCommandGate, type Command } from './core/commands';
import { dirtyMarks } from './core/dirty-marks';
import { createFolderTree } from './core/folder-tree';
import { outlineOverlays, parseOutlinePrefs, type OutlinePrefs } from './core/outline';
import { windowTitle } from './core/session';
import { fileKeyFor, isFindKey, isSidebarKey, shortcutFor, tabKeyFor } from './core/shortcuts';
import { clampSidebarWidth, parseSidebarPrefs, type SidebarPrefs } from './core/sidebar-layout';
import { createTabMemory, savedTabs } from './core/tab-memory';
import { createTabs } from './core/tabs';
import { toggleTask } from './core/tasks';
import { appVersion } from './platform/tauri-app-info';
import { onMenuCommand, setFolderMenu } from './platform/tauri-commands';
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
import { createTabBar } from './ui/tab-bar';
import { createWorkspace } from './ui/workspace';

const root = document.querySelector<HTMLElement>('#preview')!;
const findBarEl = document.querySelector<HTMLElement>('#find-bar')!;
const editorPane = document.querySelector<HTMLElement>('#editor')!;
const tabBarEl = document.querySelector<HTMLElement>('#tab-bar')!;
const scroller = document.querySelector<HTMLElement>('.preview-pane') ?? undefined;
const toggleButton = document.querySelector<HTMLButtonElement>('#toggle-mode')!;
const toggleOutlineButton = document.querySelector<HTMLButtonElement>('#toggle-outline')!;
const outlineEl = document.querySelector<HTMLElement>('#outline')!;
const openButton = document.querySelector<HTMLButtonElement>('#open')!;
const openFolderButton = document.querySelector<HTMLButtonElement>('#open-folder')!;
const toggleSidebarButton = document.querySelector<HTMLButtonElement>('#toggle-sidebar')!;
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

/** ウィンドウ幅・一覧幅・モードに応じて目次の重ね合わせ表示と上端位置を更新する。 */
function placeOutline(): void {
  if (!outlinePrefs.visible) return;
  const side = sidebarEl.hidden ? 0 : clampSidebarWidth(sidebarPrefs.width, window.innerWidth);
  const overlay = outlineOverlays(window.innerWidth, side, tabs.state().mode === 'edit');
  outlineEl.dataset['overlay'] = String(overlay);
  outlineEl.style.top = overlay ? `${tabBarEl.hidden ? 0 : tabBarEl.offsetHeight}px` : '';
}

/** 目次の表示状態と切り替えボタン・配置を同期する。 */
function applyOutline(): void {
  toggleOutlineButton.setAttribute('aria-pressed', String(outlinePrefs.visible));
  outline.setVisible(outlinePrefs.visible);
  placeOutline();
}

/** 目次の表示状態を変更して保存・反映する。 */
function setOutlineVisible(visible: boolean): void {
  outlinePrefs.visible = visible;
  saveOutlinePrefs(outlinePrefs);
  applyOutline();
}

const folderList = createFolderList(sidebarEl, {
  onToggle: (relative) => void tree.toggle(relative),
  onOpen: (relative) => openFromFolder(relative),
});

const tree = createFolderTree({
  folders: tauriFolders,
  onChange: () => renderSidebar(),
});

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
/** メニューの「一覧を出す・隠す」を有効化済みかどうか。 */
let folderMenuOn = false;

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

/** フォルダツリーの状態に合わせてサイドバーと切り替えボタンの表示を同期する。 */
function renderSidebar(): void {
  const active = tabs.state().path;
  const paths = dirtyPaths();
  lastSidebarKey = sidebarKey(active, paths);
  const folder = tree.folder();
  if (folder === null) {
    toggleSidebarButton.hidden = true;
    sidebarEl.hidden = true;
    sidebarResizerEl.hidden = true;
    placeOutline();
    return;
  }
  toggleSidebarButton.hidden = false;
  toggleSidebarButton.setAttribute('aria-pressed', String(sidebarPrefs.visible));
  sidebarEl.hidden = !sidebarPrefs.visible;
  sidebarResizerEl.hidden = !sidebarPrefs.visible;
  sidebarEl.style.width = `${clampSidebarWidth(sidebarPrefs.width, window.innerWidth)}px`;
  if (!folderMenuOn) {
    folderMenuOn = true;
    void setFolderMenu(true).catch(() => {});
  }
  const rows = tree.rows();
  folderList.render(folder.name, rows, active, dirtyMarks(rows, paths));
  placeOutline();
}

/** サイドバーの表示状態を変更して保存・再描画する。 */
function setSidebarVisible(visible: boolean): void {
  sidebarPrefs.visible = visible;
  saveSidebarPrefs(sidebarPrefs);
  renderSidebar();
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
  placeOutline();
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
      if (opened) setSidebarVisible(true);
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
      if (tree.folder() !== null) setSidebarVisible(!sidebarPrefs.visible);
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
    if (isSidebarKey(input, isMac)) {
      if (tree.folder() !== null) {
        e.preventDefault();
        if (gate('toggle-sidebar', 'key')) runCommand('toggle-sidebar');
      }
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
toggleOutlineButton.addEventListener('click', () => setOutlineVisible(!outlinePrefs.visible));
openButton.addEventListener('click', () => void tabs.openWithDialog());
openFolderButton.addEventListener('click', () => openFolder());
toggleSidebarButton.addEventListener('click', () => {
  if (tree.folder() === null) return;
  setSidebarVisible(!sidebarPrefs.visible);
});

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
  sidebarEl.style.width = `${sidebarPrefs.width}px`;
  placeOutline();
});
const endSidebarDrag = (): void => {
  if (sidebarDrag === null) return;
  sidebarDrag = null;
  saveSidebarPrefs(sidebarPrefs);
};
window.addEventListener('pointerup', endSidebarDrag);
window.addEventListener('pointercancel', endSidebarDrag);
window.addEventListener('resize', () => {
  placeOutline();
  if (tree.folder() === null) return;
  sidebarEl.style.width = `${clampSidebarWidth(sidebarPrefs.width, window.innerWidth)}px`;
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
      if (opened) setSidebarVisible(true);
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

applyOutline();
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
