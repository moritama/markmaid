import { windowTitle } from './core/session';
import { isFindKey, shortcutFor, tabKeyFor } from './core/shortcuts';
import { createTabs } from './core/tabs';
import { appVersion } from './platform/tauri-app-info';
import { tauriExternalChanges } from './platform/tauri-external-changes';
import { tauriFileAccess } from './platform/tauri-file-access';
import { tauriFileKey } from './platform/tauri-file-key';
import { createTauriImageLoader } from './platform/tauri-images';
import { onOpenFiles } from './platform/tauri-launch';
import { tauriLinkOpener } from './platform/tauri-link-opener';
import { onCloseTab } from './platform/tauri-menu';
import { tauriPrompts } from './platform/tauri-prompts';
import { createTauriWindow } from './platform/tauri-window';
import { createFindBar, createFinder } from './ui/find';
import { attachLinkHandler } from './ui/links';
import { createPreview } from './ui/preview';
import { createTabBar } from './ui/tab-bar';
import { createWorkspace } from './ui/workspace';

const root = document.querySelector<HTMLElement>('#preview')!;
const findBarEl = document.querySelector<HTMLElement>('#find-bar')!;
const editorPane = document.querySelector<HTMLElement>('#editor')!;
const tabBarEl = document.querySelector<HTMLElement>('#tab-bar')!;
const scroller = document.querySelector<HTMLElement>('.preview-pane') ?? undefined;
const toggleButton = document.querySelector<HTMLButtonElement>('#toggle-mode')!;
const openButton = document.querySelector<HTMLButtonElement>('#open')!;
const status = document.querySelector<HTMLElement>('.status')!;
const versionLabel = document.querySelector<HTMLElement>('#version')!;
// CodeMirror の keymap と同じ決め方で Mod が Cmd か Ctrl かを判定する
const isMac = /Mac/.test(navigator.platform);
const appWindow = createTauriWindow();

const findBar = createFindBar(findBarEl, createFinder(root));
attachLinkHandler(root, tauriLinkOpener);
const images = createTauriImageLoader(() => tabs.state().path);
const preview = createPreview(root, {
  loadMermaid: async () => (await import('mermaid')).default,
  loadImage: (p) => images.load(p),
  onRender: () => findBar.refresh(),
});

/** 現在画面に出しているタブ ID と文字。編集で来た文字はエディタへ戻さない。 */
let shownId: number | null = null;
let shownText = '';
let shownTitle = '';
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

const tabBar = createTabBar(tabBarEl, {
  onActivate: (id) => tabs.activate(id),
  onClose: (id) => void tabs.close(id),
});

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

  tabBar.render(list, id);

  const title = windowTitle(state);
  if (title !== shownTitle) {
    shownTitle = title;
    appWindow.setTitle(title).catch(() => {});
  }
  toggleButton.setAttribute('aria-pressed', String(state.mode === 'edit'));

  const ids = new Set(list.map((t) => t.id));
  for (const old of knownIds) {
    if (!ids.has(old)) workspace.forgetTab(old);
  }
  knownIds = ids;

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

const tabs = createTabs({
  files: tauriFileAccess,
  prompts: tauriPrompts,
  fileKey: tauriFileKey,
  onChange: () => sync(),
  external: tauriExternalChanges,
});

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
        findBar.open();
      }
      return;
    }
    const tabKey = tabKeyFor(input, isMac);
    if (tabKey !== null) {
      e.preventDefault();
      if (tabKey === 'next-tab') tabs.next();
      else if (tabKey === 'previous-tab') tabs.previous();
      else if (tabKey === 'close-tab') void tabs.close(tabs.activeId());
      return;
    }
    const shortcut = shortcutFor(input, isMac);
    if (shortcut === null) return;
    e.preventDefault();
    if (shortcut === 'toggle-mode') void toggleMode();
    else if (shortcut === 'open') void tabs.openWithDialog();
    else if (shortcut === 'save') void tabs.save();
  },
  { capture: true },
);
toggleButton.addEventListener('click', () => void toggleMode());
openButton.addEventListener('click', () => void tabs.openWithDialog());

appWindow.onDrop((paths) => void tabs.openPaths(paths)).catch(() => {});
appWindow.guardClose(() => tabs.confirmCloseAll()).catch(() => {
  status.textContent = '閉じる前の確かめを準備できませんでした。保存してから閉じてください。';
});
void onCloseTab(() => void tabs.close(tabs.activeId())).catch(() => {});

window.addEventListener('focus', checkExternal);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') checkExternal();
});
setInterval(() => {
  if (document.visibilityState === 'visible') checkExternal();
}, 2000);

sync();
// 版を取れなくても、空のまま使える
appVersion().then((v) => {
  versionLabel.textContent = `v${v}`;
}).catch(() => {});
void onOpenFiles((paths) => void tabs.openPaths(paths)).catch(() => {});
