// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { localImagePath } from '../src/core/images';

// 指示書 §5.5 の localImagePath と、§6 T06 の受け入れ条件（画像のパス）を確かめる。
// 返すのは「文書のフォルダからの相対パス」（/ 区切り、./ は除く、%20 などは戻す、? と # の後は除く）。

describe('文書と同じフォルダより下の画像は、相対パスを返す（§6 T06 うまくいく場合）', () => {
  it.each([
    ['a.png', 'a.png'],
    ['img/a.png', 'img/a.png'],
    ['./a%20b.png', 'a b.png'],
    ['./img/a.png', 'img/a.png'],
    ['img/sub/a.png', 'img/sub/a.png'],
    ['%E7%94%BB%E5%83%8F.png', '画像.png'],
    ['画像/図.png', '画像/図.png'],
    ['a.png?v=1', 'a.png'],
    ['a.png#top', 'a.png'],
    ['./img/a%20b.JPG?x#y', 'img/a b.JPG'],
  ])('%s → %s', (src, expected) => {
    expect(localImagePath(src)).toBe(expected);
  });

  it.each(['a.png', 'a.jpg', 'a.jpeg', 'a.gif', 'a.webp', 'a.svg', 'A.PNG', 'a.JpEg', 'a.SVG'])(
    '画像の拡張子（大文字小文字は区別しない）: %s',
    (src) => {
      expect(localImagePath(src)).toBe(src);
    },
  );
});

describe('範囲の外・Web・画像でないものは null（§5.5・§6 T06 うまくいかない場合）', () => {
  it.each([
    // §6 T06 に書かれたもの
    ['親のフォルダ', '../a.png'],
    ['%2e%2e で書いた親のフォルダ', '%2e%2e/a.png'],
    ['Web の画像', 'https://example.com/a.png'],
    ['絶対パス', '/etc/a.png'],
    ['ドライブ名と \\', 'C:\\a.png'],
    // §5.5 の規則
    ['途中の ..', 'img/../../a.png'],
    ['途中の ..（戻っても中に収まる）', 'img/../a.png'],
    ['大文字の %2E%2E', '%2E%2E/a.png'],
    ['. と %2e', '.%2e/a.png'],
    ['%2f で書いた区切り', '%2e%2e%2fa.png'],
    ['http', 'http://example.com/a.png'],
    ['大文字の HTTPS', 'HTTPS://EXAMPLE.COM/A.PNG'],
    ['file:', 'file:///a.png'],
    ['data:', 'data:image/png;base64,AAAA'],
    ['javascript:', 'javascript:alert(1)//a.png'],
    ['ドライブ名と /', 'C:/a.png'],
    ['%3A で書いた :', 'C%3A/a.png'],
    ['// で始まる', '//example.com/a.png'],
    // テストレビューの指摘 2: ./ を除いた後に / で始まるもの（絶対パス）
    ['./ の後に /', './/etc/a.png'],
    ['./ を重ねた後に /', '././/etc/a.png'],
    ['%2f で書いた先頭の /', '%2fetc/a.png'],
    ['./ の後に %2f', './%2fetc/a.png'],
    ['\\ を含む', 'img\\a.png'],
    ['\\\\ で始まる（UNC）', '\\\\server\\share\\a.png'],
    ['%5C で書いた \\', 'img%5Ca.png'],
    ['.. と %5C', '..%5Ca.png'],
    // 画像の拡張子でない
    ['HTML', 'a.html'],
    ['Markdown', 'a.md'],
    ['拡張子なし', 'a'],
    ['画像の後ろに別の拡張子', 'a.png.exe'],
    ['似た拡張子', 'a.pngx'],
    ['フォルダ', 'img/'],
    // 空・読めない
    ['空', ''],
    ['./ だけ', './'],
    ['# だけ', '#a.png'],
    ['? だけ', '?a.png'],
    ['壊れた %', '%'],
    ['壊れた %XX', 'a%E3%81.png'],
  ])('%s: %s', (_name, src) => {
    expect(localImagePath(src)).toBeNull();
  });
});
