import fs from 'node:fs';
import path from 'node:path';

/** 起動時に読み込む JS の合計サイズ上限（300 KB = 307,200 バイト） */
const MAX_STARTUP_BYTES = 307_200;

/**
 * HTML タグ文字列から指定した属性の値を取得する。
 * @param {string} tag HTML タグ文字列
 * @param {string} attrName 属性名
 * @returns {string | null} 属性値（見つからない場合は null）
 */
function getAttr(tag, attrName) {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null;
}

/**
 * 参照パス文字列を解決して絶対パスを返す（クエリ・ハッシュは除去し、外部スキームは除外する）。
 * @param {string} raw 元のパス文字列
 * @param {string} baseDir 相対パスの基準ディレクトリ
 * @param {string} root dist ルートディレクトリ
 * @returns {string | null} 解決済み絶対パス（対象外の場合は null）
 */
function resolveModulePath(raw, baseDir, root) {
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) return null;
  const clean = raw.split(/[?#]/)[0] ?? '';
  if (!clean) return null;
  if (clean.startsWith('/')) {
    return path.resolve(root, clean.slice(1));
  }
  return path.resolve(baseDir, clean);
}

/**
 * index.html から起動時に読み込まれる JS ファイル（script src と modulepreload link）を収集する。
 * @param {string} html index.html の内容
 * @param {string} root dist ルートディレクトリ
 * @returns {string[]} 起動時 JS ファイルの絶対パス配列
 */
function collectEntryScripts(html, root) {
  const entries = [];
  const seen = new Set();

  const addIfJs = (raw) => {
    if (!raw) return;
    const clean = raw.split(/[?#]/)[0] ?? '';
    if (!/\.m?js$/i.test(clean)) return;
    const resolved = resolveModulePath(raw, root, root);
    if (resolved && !seen.has(resolved)) {
      seen.add(resolved);
      entries.push(resolved);
    }
  };

  for (const m of html.matchAll(/<script\b[^>]*>/gi)) {
    addIfJs(getAttr(m[0], 'src'));
  }

  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = getAttr(m[0], 'rel');
    if (rel && rel.toLowerCase().split(/\s+/).includes('modulepreload')) {
      addIfJs(getAttr(m[0], 'href'));
    }
  }

  return entries;
}

/**
 * ビルド結果（dist）の起動時 JS に CodeMirror・mermaid が入っていないこと、
 * および合計バイト数が上限（307,200 バイト）以下であることを検査する。
 * @param {string} dist 検査対象のビルド出力ディレクトリ
 * @returns {{ total: number, problems: string[] }} 合計バイト数と検出された問題の配列
 */
export function checkBundle(dist) {
  const root = path.resolve(dist);
  const htmlPath = path.join(root, 'index.html');
  const problems = [];

  if (!fs.existsSync(htmlPath) || !fs.statSync(htmlPath).isFile()) {
    problems.push(`index.html が見つかりません: ${htmlPath}`);
    return { total: 0, problems };
  }

  const html = fs.readFileSync(htmlPath, 'utf-8');
  const queue = collectEntryScripts(html, root);

  if (queue.length === 0) {
    problems.push('起動時に読み込む JS が index.html に見つかりません');
    return { total: 0, problems };
  }

  const visited = new Set();
  const staticImportRe = /(?<![\w$.])(?:import|export)\s*(?:[^"'`;()]*?\bfrom\s*)?["']([^"']+)["']/g;
  let total = 0;

  while (queue.length > 0) {
    const file = queue.shift();
    if (!file || visited.has(file)) continue;
    visited.add(file);

    const relPath = path.relative(root, file).replace(/\\/g, '/');
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      problems.push(`起動時の JS ファイルが見つかりません: ${relPath}`);
      continue;
    }

    const buf = fs.readFileSync(file);
    total += buf.length;
    const code = buf.toString('utf-8');

    // 最小化しても残るライブラリ固有の文字列でバンドル混入を検出する
    if (code.includes('cm-gutterElement')) {
      problems.push(`起動時の JS に CodeMirror が入っています: ${relPath}`);
    }
    if (code.includes('aria-roledescription')) {
      problems.push(`起動時の JS に mermaid が入っています: ${relPath}`);
    }

    const dir = path.dirname(file);
    for (const m of code.matchAll(staticImportRe)) {
      const spec = m[1];
      if (!spec) continue;
      if (!spec.startsWith('./') && !spec.startsWith('../') && !spec.startsWith('/')) continue;
      const next = resolveModulePath(spec, dir, root);
      if (next && !visited.has(next)) {
        queue.push(next);
      }
    }
  }

  if (total > MAX_STARTUP_BYTES) {
    // 大きさの問題では重い部品名をメッセージに含めない
    problems.push(`起動時の JS の合計が大きすぎます: ${total} バイト（上限 ${MAX_STARTUP_BYTES} バイト）`);
  }

  return { total, problems };
}

if (import.meta.main) {
  const dist = path.resolve(process.argv[2] ?? 'dist');
  const { total, problems } = checkBundle(dist);
  if (problems.length > 0) {
    for (const p of problems) {
      console.error(p);
    }
    process.exitCode = 1;
  } else {
    console.log(`起動時の JS: ${total} バイト（上限 ${MAX_STARTUP_BYTES} バイト）`);
  }
}
