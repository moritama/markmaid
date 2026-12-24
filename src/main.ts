import { shortcutFor } from './core/shortcuts';
import type { Mode } from './core/state';
import { tauriLinkOpener } from './platform/tauri-link-opener';
import sample from './sample.md?raw';
import { attachLinkHandler } from './ui/links';
import { createPreview } from './ui/preview';
import { createWorkspace } from './ui/workspace';

const root = document.querySelector<HTMLElement>('#preview')!;
const editorPane = document.querySelector<HTMLElement>('#editor')!;
const toggleButton = document.querySelector<HTMLButtonElement>('#toggle-mode')!;
const status = document.querySelector<HTMLElement>('.status')!;
// CodeMirror の keymap と同じ決め方で Mod が Cmd か Ctrl かを判定する
const isMac = /Mac/.test(navigator.platform);

attachLinkHandler(root, tauriLinkOpener);
const preview = createPreview(root, {
  loadMermaid: async () => (await import('mermaid')).default,
});
const workspace = createWorkspace(editorPane, {
  preview,
  loadEditor: async () => (await import('./ui/editor')).createEditor,
  onEdit: () => {}, // T05 で session.edit に接続する
});

let mode: Mode = 'view';
const showMode = (m: Mode): void => toggleButton.setAttribute('aria-pressed', String(m === 'edit'));

/** 閲覧モードと編集モードを切り替える。読み込み失敗時は閲覧モードへ戻し通知する。 */
async function toggleMode(): Promise<void> {
  const next: Mode = mode === 'view' ? 'edit' : 'view';
  mode = next;
  showMode(next);
  status.textContent = '';
  try {
    await workspace.setMode(next);
  } catch {
    // 待機中に別の切り替え操作が行われた場合は上書きしない
    if (mode !== next) return;
    mode = 'view';
    showMode('view');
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
    // 'save' と 'open' は T05 で接続する
  },
  { capture: true },
);
toggleButton.addEventListener('click', () => void toggleMode());

void workspace.setText(sample);
