import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// T01（指示書 §3.4・H6）: opener の権限は http・https・mailto の 3 つの範囲だけ。
// 後のタスク（T05・T06）が足す行は §3.4 の表にあるので、ここでは表の外のものが無いことだけを確かめる

// jsdom の環境では import.meta.url が file: でないので、リポジトリ直下（Vitest の実行場所）から数える
const file = path.resolve(process.cwd(), 'src-tauri', 'capabilities', 'default.json');

/** §3.4 の表にある、文字列で書く権限（opener:allow-open-url は範囲付きの形で書く） */
const ALLOWED_STRINGS = [
  'core:default',
  'dialog:allow-open',
  'dialog:allow-save',
  'fs:allow-read-file',
  'fs:allow-write-file',
  'core:window:allow-set-title',
  'core:window:allow-destroy',
  'dialog:allow-message',
  'fs:allow-stat',
];

type Entry = string | { identifier?: unknown; allow?: unknown; deny?: unknown };

const permissions = (): Entry[] => {
  const json: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (typeof json !== 'object' || json === null || !('permissions' in json) || !Array.isArray(json.permissions)) {
    throw new Error('permissions の配列が無い');
  }
  return json.permissions as Entry[];
};

const identifierOf = (entry: Entry): unknown => (typeof entry === 'string' ? entry : entry.identifier);

describe('capabilities/default.json', () => {
  it('opener:allow-open-url が、http://*・https://*・mailto:* の 3 つの allow だけで 1 回書かれている', () => {
    const openUrl = permissions().filter((p) => identifierOf(p) === 'opener:allow-open-url');
    expect(openUrl).toHaveLength(1);
    const entry = openUrl[0];
    if (entry === undefined || typeof entry === 'string') throw new Error('範囲の無い opener:allow-open-url は、どの URL でも開けてしまう');
    expect(Array.isArray(entry.allow)).toBe(true);
    const urls = (entry.allow as unknown[]).map((a) => (typeof a === 'object' && a !== null && 'url' in a ? a.url : a));
    expect([...urls].sort()).toEqual(['http://*', 'https://*', 'mailto:*']);
    // allow の各項目は url だけを持つ（app を指定して別のアプリで開かせない）
    for (const a of entry.allow as unknown[]) {
      expect(typeof a === 'object' && a !== null ? Object.keys(a) : a).toEqual(['url']);
    }
  });

  it('opener の権限は opener:allow-open-url だけ（opener:default などで範囲を広げない）', () => {
    const opener = permissions()
      .map(identifierOf)
      .filter((id) => typeof id === 'string' && id.startsWith('opener:'));
    expect(opener).toEqual(['opener:allow-open-url']);
  });

  it('§3.4 の表に無い権限が無い', () => {
    for (const p of permissions()) {
      if (identifierOf(p) === 'opener:allow-open-url') continue;
      expect(typeof p, JSON.stringify(p)).toBe('string');
      expect(ALLOWED_STRINGS, JSON.stringify(p)).toContain(p);
    }
  });
});
