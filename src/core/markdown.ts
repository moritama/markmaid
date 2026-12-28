import DOMPurify from 'dompurify';
import { Marked, type Token, type TokensList } from 'marked';

const escapeHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

let activeTaskToken: string | null = null;
let activeTaskIndex = 0;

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
    checkbox({ checked }) {
      // taskToken が指定されていない場合は既定のチェックボックス描画をそのまま使う
      if (activeTaskToken === null) return false;
      const index = activeTaskIndex++;
      const attr = escapeHtml(`${activeTaskToken}:${index}`);
      return `<input ${checked ? 'checked="" ' : ''}disabled="" type="checkbox" data-task="${attr}"> `;
    },
  },
});

/** 文字列に含まれる改行（LF）の数を数える。 */
function countNewlines(s: string): number {
  let count = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) === 10) count++;
  }
  return count;
}

/** トークン先頭にある空白のみの行数を数える。 */
function leadingBlankLines(raw: string): number {
  const m = raw.match(/^(?:[ \t]*\r?\n)*/);
  return m ? countNewlines(m[0]) : 0;
}

/**
 * 最上位トークン列のうち space・def 以外の直前に、元の開始行を表す目印トークンを挿入する。
 * 参照リンク解決のため、元の TokensList が持つ links を維持する。
 */
function insertLineMarkers(tokens: TokensList, lineToken: string): TokensList {
  let line = 0;
  const out: Token[] = [];
  for (const token of tokens) {
    if (token.type !== 'space' && token.type !== 'def') {
      const startLine = line + leadingBlankLines(token.raw);
      const attr = escapeHtml(`${lineToken}:${startLine}`);
      out.push({
        type: 'html',
        block: true,
        pre: false,
        raw: '',
        text: `<i data-line="${attr}"></i>`,
      });
    }
    out.push(token);
    line += countNewlines(token.raw);
  }
  return Object.assign(out, { links: tokens.links });
}

/**
 * Markdown を、画面に入れてよい HTML に変換する。
 * 画面に HTML を入れる道はこの関数だけにする（marked の出力は無害化されていない）。
 */
export function renderMarkdown(source: string, options?: { taskToken?: string; lineToken?: string }): string {
  const token = options?.taskToken;
  const lineToken = options?.lineToken;
  activeTaskToken = token !== undefined ? token : null;
  activeTaskIndex = 0;
  let html: string;
  try {
    if (lineToken === undefined) {
      html = marked.parse(source) as string;
    } else {
      const tokens = marked.lexer(source);
      html = marked.parser(insertLineMarkers(tokens, lineToken));
    }
  } finally {
    activeTaskToken = null;
    activeTaskIndex = 0;
  }
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form'],
    FORBID_ATTR: ['style'],
    SANITIZE_NAMED_PROPS: true,
  });
}
