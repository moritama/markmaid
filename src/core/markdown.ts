import DOMPurify from 'dompurify';
import { Marked } from 'marked';

const escapeHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const marked = new Marked({
  gfm: true,
  async: false,
  renderer: {
    code({ text, lang }) {
      // info string の先頭語が mermaid の場合のみ図用の div に変換し、それ以外は既定の描画に委ねる
      const first = (lang ?? '').trim().match(/^\S*/)?.[0] ?? '';
      if (first !== 'mermaid') return false;
      return `<div class="mermaid">${escapeHtml(text)}</div>\n`;
    },
  },
});

/**
 * Markdown を、画面に入れてよい HTML に変換する。
 * 画面に HTML を入れる道はこの関数だけにする（marked の出力は無害化されていない）。
 */
export function renderMarkdown(source: string): string {
  const html = marked.parse(source) as string;
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form'],
    FORBID_ATTR: ['style'],
    SANITIZE_NAMED_PROPS: true,
  });
}
