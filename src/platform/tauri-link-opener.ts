import { openUrl } from '@tauri-apps/plugin-opener';
import type { LinkOpener } from '../ports/link-opener';

/** http・https・mailto を OS の既定のアプリで開く。範囲は capabilities の opener:allow-open-url でも絞る */
export const tauriLinkOpener: LinkOpener = {
  open: (url) => openUrl(url),
};
