import { createSession, windowTitle } from './core/session';
import { shortcutFor } from './core/shortcuts';
import type { DocumentState } from './core/state';
import { tauriFileAccess } from './platform/tauri-file-access';
import { tauriLinkOpener } from './platform/tauri-link-opener';
import { tauriPrompts } from './platform/tauri-prompts';
import { createTauriWindow } from './platform/tauri-window';
import { attachLinkHandler } from './ui/links';
import { createPreview } from './ui/preview';
import { createWorkspace } from './ui/workspace';

const root = document.querySelector<HTMLElement>('#preview')!;
const editorPane = document.querySelector<HTMLElement>('#editor')!;
const toggleButton = document.querySelector<HTMLButtonElement>('#toggle-mode')!;
const openButton = document.querySelector<HTMLButtonElement>('#open')!;
const status = document.querySelector<HTMLElement>('.status')!;
// CodeMirror の keymap と同じ決め方で Mod が Cmd か Ctrl かを判定する
const isMac = /Mac/.test(navigator.platform);
const appWindow = createTauriWindow();

attachLinkHandler(root, tauriLinkOpener);
const preview = createPreview(root, {
  loadMermaid: async () => (await import('mermaid')).default,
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

const session = createSession({ files: tauriFileAccess, prompts: tauriPrompts, onChange });

/** 開く操作の後、別の文書になっていればエディタとプレビューを差し替える。 */
async function runOpen(open: () => Promise<void>): Promise<void> {
  const before = session.state();
  await open();
  const after = session.state();
  if (after.path !== before.path || after.text !== shownText) {
    shownText = after.text;
    await workspace.setText(after.text);
  }
}

/** 閲覧モードと編集モードを切り替える。読み込み失敗時は閲覧モードへ戻し通知する。 */
async function toggleMode(): Promise<void> {
  session.toggleMode();
  const next = session.state().mode;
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
    const shortcut = shortcutFor(
      {
        key: e.key,
        metaKey: e.metaKey,
        ctrlKey: e.ctrlKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        isComposing: e.isComposing || e.keyCode === 229,
      },
      isMac,
    );
    if (shortcut === null) return;
    e.preventDefault();
    if (shortcut === 'toggle-mode') void toggleMode();
    else if (shortcut === 'open') void runOpen(() => session.openWithDialog());
    else if (shortcut === 'save') void session.save();
  },
  { capture: true },
);
toggleButton.addEventListener('click', () => void toggleMode());
openButton.addEventListener('click', () => void runOpen(() => session.openWithDialog()));

appWindow.onDrop((paths) => void runOpen(() => session.openDropped(paths))).catch(() => {});
appWindow.guardClose(() => session.confirmClose()).catch(() => {
  status.textContent = '閉じる前の確かめを準備できませんでした。保存してから閉じてください。';
});

onChange(session.state());
void workspace.setText('');
