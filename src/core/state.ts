import { NEW_FILE_FORMAT, type TextFormat } from './text-file';

export type Mode = 'view' | 'edit';

export interface DocumentState {
  mode: Mode;
  /** まだ保存していない新規の文書は null */
  path: string | null;
  text: string;
  /** 最後に開いた・保存した時点の text */
  savedText: string;
  format: TextFormat;
}

export const initialState: DocumentState = {
  mode: 'view',
  path: null,
  text: '',
  savedText: '',
  format: NEW_FILE_FORMAT,
};

export const isDirty = (s: DocumentState): boolean => s.text !== s.savedText;

export const toggleMode = (s: DocumentState): DocumentState => ({
  ...s,
  mode: s.mode === 'view' ? 'edit' : 'view',
});

export const editText = (s: DocumentState, text: string): DocumentState => ({ ...s, text });

export const openedFile = (
  s: DocumentState,
  file: { path: string; text: string; format: TextFormat },
): DocumentState => ({ ...s, ...file, savedText: file.text });

/** 保存に成功した。savedText は書き込んだ内容（保存中に編集が進んでいれば、未保存のまま残る） */
export const savedFile = (s: DocumentState, path: string, savedText: string): DocumentState => ({
  ...s,
  path,
  savedText,
  format: { ...s.format, mixedEol: false },
});
