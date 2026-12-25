import { createSession, windowTitle } from './core/session';
import { isFindKey, shortcutFor } from './core/shortcuts';
import type { DocumentState } from './core/state';
import { appVersion } from './platform/tauri-app-info';
import { tauriExternalChanges } from './platform/tauri-external-changes';
import { tauriFileAccess } from './platform/tauri-file-access';
import { createTauriImageLoader } from './platform/tauri-images';
import { onOpenFiles } from './platform/tauri-launch';
import { tauriLinkOpener } from './platform/tauri-link-opener';
import { tauriPrompts } from './platform/tauri-prompts';
import { createTauriWindow } from './platform/tauri-window';
import { createFindBar, createFinder } from './ui/find';
import { attachLinkHandler } from './ui/links';
import { createPreview } from './ui/preview';
import { createWorkspace } from './ui/workspace';

const root = document.querySelector<HTMLElement>('#preview')!;
const findBarEl = document.querySelector<HTMLElement>('#find-bar')!;
const editorPane = document.querySelector<HTMLElement>('#editor')!;
const toggleButton = document.querySelector<HTMLButtonElement>('#toggle-mode')!;
const openButton = document.querySelector<HTMLButtonElement>('#open')!;
const status = document.querySelector<HTMLElement>('.status')!;
const versionLabel = document.querySelector<HTMLElement>('#version')!;
// CodeMirror の keymap と同じ決め方で Mod が Cmd か Ctrl かを判定する
const isMac = /Mac/.test(navigator.platform);
const appWindow = createTauriWindow();

const findBar = createFindBar(findBarEl, createFinder(root));
attachLinkHandler(root, tauriLinkOpener);
const images = createTauriImageLoader(() => session.state().path);
const preview = createPreview(root, {
  loadMermaid: async () => (await import('mermaid')).default,
  loadImage: (p) => images.load(p),
  onRender: () => findBar.refresh(),
});

/** エディタとプレビューに出している文字。編集で来た文字は、エディタへ戻さない。 */
let shownText = '';
let shownTitle = '';

const workspace = createWorkspace(editorPane, {
  preview,
  loadEditor: async () => (await import('./ui/editor')).createEditor,
  onEdit: (text) => {
    shownText = text;
    session.edit(text);
  },
});

/** セッション状態の変更を窓の題名とモードボタンの表示に反映する。 */
function onChange(state: DocumentState): void {
  const title = windowTitle(state);
  if (title !== shownTitle) {
    shownTitle = title;
    appWindow.setTitle(title).catch(() => {});
  }
  toggleButton.setAttribute('aria-pressed', String(state.mode === 'edit'));
}

const session = createSession({
  files: tauriFileAccess,
  prompts: tauriPrompts,
  onChange,
  external: tauriExternalChanges,
});

/** 開く・再読み込み操作の後、別の文書や内容になっていれば画像をリセットしエディタとプレビューを差し替える。 */
async function runOpen(open: () => Promise<void>): Promise<void> {
  const before = session.state();
  await open();
  const after = session.state();
  if (after.path !== before.path || after.text !== shownText) {
    images.clear();
    shownText = after.text;
    await workspace.setText(after.text);
  }
}

/** 閲覧モードと編集モードを切り替える。読み込み失敗時は閲覧モードへ戻し通知する。 */
async function toggleMode(): Promise<void> {
  session.toggleMode();
  const next = session.state().mode;
  if (next === 'edit') findBar.close();
  status.textContent = '';
  try {
    await workspace.setMode(next);
  } catch {
    // 待機中に別の切り替え操作が行われた場合は上書きしない
    if (session.state().mode !== next) return;
    session.toggleMode();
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
      if (session.state().mode === 'view') {
        e.preventDefault();
        findBar.open();
      }
      return;
    }
    const shortcut = shortcutFor(input, isMac);
    if (shortcut === null) return;
    e.preventDefault();
    if (shortcut === 'toggle-mode') void toggleMode();
    else if (shortcut === 'open') void runOpen(() => session.openWithDialog());
    else if (shortcut === 'save') void runOpen(async () => { await session.save(); });
  },
  { capture: true },
);
toggleButton.addEventListener('click', () => void toggleMode());
openButton.addEventListener('click', () => void runOpen(() => session.openWithDialog()));

appWindow.onDrop((paths) => void runOpen(() => session.openDropped(paths))).catch(() => {});
appWindow.guardClose(() => session.confirmClose()).catch(() => {
  status.textContent = '閉じる前の確かめを準備できませんでした。保存してから閉じてください。';
});

let checking = false;
const checkExternal = (): void => {
  if (checking) return;
  checking = true;
  void runOpen(() => session.checkExternalChange()).finally(() => {
    checking = false;
  });
};
window.addEventListener('focus', checkExternal);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') checkExternal();
});
setInterval(() => {
  if (document.visibilityState === 'visible') checkExternal();
}, 2000);

onChange(session.state());
// 版を取れなくても、空のまま使える
appVersion().then((v) => {
  versionLabel.textContent = `v${v}`;
}).catch(() => {});
void workspace.setText('');
void onOpenFiles((paths) =>
  void runOpen(() => (paths.length === 1 ? session.openPath(paths[0]!) : session.openDropped(paths))),
).catch(() => {});
