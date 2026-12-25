import fs from 'node:fs';
import path from 'node:path';

/** 生成するファイルの目標サイズ（1 MiB = 1,048,576 バイト） */
const TARGET_BYTES = 1_048_576;

/**
 * 指定された番号のセクション（見出し・段落・表・コードブロックを含む）を生成する。
 * @param {number} index セクション番号（1 始まり）
 * @returns {string} Markdown セクション文字列（LF 改行）
 */
function buildSection(index) {
  return [
    `## セクション ${index}: 大きな文書の見本`,
    '',
    `これは約 1 MB の Markdown ファイルを生成するための見本段落（第 ${index} 節）です。**太字の強調**や \`inlineCode_${index}\` を含み、日本語と ASCII テキスト（Markmaid performance check）が混在した表示と編集の動作確認に使います。`,
    '',
    '| 項目 | 値 | 説明 |',
    '| --- | --- | --- |',
    `| 番号 | ${index} | セクションの連番 |`,
    `| 状態 | OK | UTF-8 テキスト・LF 改行 |`,
    `| 記号 | \`item-${index}\` | 表セル内のインラインコード |`,
    '',
    '```ts',
    `export function sampleSection${index}(value: number): string {`,
    `  const label = 'section-${index}';`,
    '  return `${label}:${value * 2}`;',
    '}',
    '```',
    '',
  ].join('\n');
}

/**
 * 約 1 MB の Markdown ファイルを指定されたパスに書き出す。
 * @param {string} outPath 出力先ファイルパス
 */
function generateLargeMarkdown(outPath) {
  const header = '# Markmaid 大規模文書テスト用見本\n\nこのファイルは動作確認用の約 1 MB の Markdown 文書です。\n\n';
  const parts = [header];
  let totalBytes = Buffer.byteLength(header, 'utf-8');
  let index = 1;

  while (totalBytes < TARGET_BYTES) {
    const section = buildSection(index++);
    parts.push(section);
    totalBytes += Buffer.byteLength(section, 'utf-8');
  }

  const resolved = path.resolve(outPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, parts.join(''), 'utf-8');
}

const targetArg = process.argv[2];
if (!targetArg) {
  console.error('使い方: node scripts/make-large-md.mjs <出力ファイルパス>');
  process.exit(1);
}

generateLargeMarkdown(targetArg);
