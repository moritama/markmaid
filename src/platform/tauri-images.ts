import { invoke } from '@tauri-apps/api/core';

/** ローカル画像を読み込むインターフェース。 */
export interface ImageLoader {
  load(relativePath: string): Promise<string | null>;
  /** 別の文書を出した・読み直したときに、覚えた画像を捨てる。 */
  clear(): void;
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
};

function mimeOf(relativePath: string): string | null {
  const ext = relativePath.split('.').pop()?.toLowerCase() ?? '';
  return MIME_BY_EXT[ext] ?? null;
}

function toBytes(raw: unknown): Uint8Array | null {
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (ArrayBuffer.isView(raw)) return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  if (Array.isArray(raw)) return Uint8Array.from(raw);
  return null;
}

function toBase64(bytes: Uint8Array): string {
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * 開いている文書のフォルダ配下の画像を Tauri コマンド経由で読み込むローダーを生成する。
 */
export function createTauriImageLoader(documentPath: () => string | null): ImageLoader {
  const cache = new Map<string, Promise<string | null>>();

  const fetchImage = async (document: string, relativePath: string, mime: string): Promise<string | null> => {
    try {
      const raw = await invoke<unknown>('read_image', { document, relative: relativePath });
      const bytes = toBytes(raw);
      if (bytes === null) return null;
      return `data:${mime};base64,${toBase64(bytes)}`;
    } catch {
      return null;
    }
  };

  return {
    load(relativePath) {
      const document = documentPath();
      if (document === null) return Promise.resolve(null);
      const mime = mimeOf(relativePath);
      if (mime === null) return Promise.resolve(null);

      const key = `${document}\n${relativePath}`;
      const hit = cache.get(key);
      if (hit) return hit;

      const promise = fetchImage(document, relativePath, mime);
      cache.set(key, promise);
      return promise;
    },

    clear() {
      cache.clear();
    },
  };
}
