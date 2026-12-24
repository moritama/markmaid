// @vitest-environment node
import { expect, it } from 'vitest';
import { editText, initialState, isDirty, openedFile, savedFile, toggleMode } from '../src/core/state';
import { decodeTextFile, encodeTextFile } from '../src/core/text-file';
import type { FileAccess } from '../src/ports/file-access';

const crlf = { eol: 'crlf', bom: true, mixedEol: false } as const;

it('起動時は閲覧モードで、切り替えると編集モードになる', () => {
  expect(initialState.mode).toBe('view');
  expect(toggleMode(initialState).mode).toBe('edit');
  expect(toggleMode(toggleMode(initialState)).mode).toBe('view');
});

it('編集すると未保存になり、元に戻すか保存すると未保存でなくなる', () => {
  const opened = openedFile(initialState, { path: '/a.md', text: 'a', format: crlf });
  expect(isDirty(opened)).toBe(false);
  const edited = editText(opened, 'b');
  expect(isDirty(edited)).toBe(true);
  expect(isDirty(editText(edited, 'a'))).toBe(false);
  expect(isDirty(savedFile(edited, '/a.md', 'b'))).toBe(false);
});

it('保存の間に編集が進んでいたら、未保存のまま残る', () => {
  const edited = editText(initialState, 'b');
  expect(isDirty(savedFile(editText(edited, 'bc'), '/a.md', 'b'))).toBe(true);
});

it('ファイルの読み書きは、メモリ上の偽物に差し替えて通しで試せる', async () => {
  const files = new Map<string, Uint8Array>([['/a.md', new TextEncoder().encode('\uFEFFa\r\n')]]);
  const access: FileAccess = {
    pickOpenPath: async () => '/a.md',
    pickSavePath: async () => null,
    read: async (path) => files.get(path)!,
    write: async (path, bytes) => void files.set(path, bytes),
  };
  const path = (await access.pickOpenPath())!;
  const decoded = decodeTextFile(await access.read(path));
  if (!decoded.ok) throw new Error('読めなかった');
  const state = editText(openedFile(initialState, { path, ...decoded }), 'a\nb\n');
  await access.write(path, encodeTextFile(state.text, state.format));
  expect(files.get('/a.md')).toEqual(new TextEncoder().encode('\uFEFFa\r\nb\r\n'));
});
