import { tauriLinkOpener } from './platform/tauri-link-opener';
import sample from './sample.md?raw';
import { attachLinkHandler } from './ui/links';
import { createPreview } from './ui/preview';

const root = document.querySelector<HTMLElement>('#preview')!;

attachLinkHandler(root, tauriLinkOpener);
const preview = createPreview(root, {
  loadMermaid: async () => (await import('mermaid')).default,
});
void preview.update(sample);
