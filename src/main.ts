import { renderMarkdown } from './core/markdown';
import { tauriLinkOpener } from './platform/tauri-link-opener';
import sample from './sample.md?raw';
import { attachLinkHandler } from './ui/links';

const preview = document.querySelector<HTMLElement>('#preview')!;

attachLinkHandler(preview, tauriLinkOpener);
preview.innerHTML = renderMarkdown(sample);
