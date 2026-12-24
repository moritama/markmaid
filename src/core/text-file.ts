export type Eol = 'lf' | 'crlf';

/** 保存のときに元へ戻すため、開いたファイルから覚えておくこと */
export interface TextFormat {
  eol: Eol;
  bom: boolean;
  /** CRLF と LF が混ざっていたか（保存すると eol の方にそろう） */
  mixedEol: boolean;
}

export type DecodeResult =
  | { ok: true; text: string; format: TextFormat }
  | { ok: false; reason: 'not-utf8' };

export const NEW_FILE_FORMAT: TextFormat = { eol: 'lf', bom: false, mixedEol: false };

const BOM = '\uFEFF';

/** バイト列を読む。返す text の改行は LF にそろえる */
export function decodeTextFile(bytes: Uint8Array): DecodeResult {
  let raw: string;
  try {
    raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return { ok: false, reason: 'not-utf8' };
  }
  const bom = raw.startsWith(BOM);
  if (bom) raw = raw.slice(1);

  const crlf = raw.match(/\r\n/g)?.length ?? 0;
  const lf = (raw.match(/\n/g)?.length ?? 0) - crlf;
  return {
    ok: true,
    text: raw.replaceAll('\r\n', '\n'),
    format: { eol: crlf > lf ? 'crlf' : 'lf', bom, mixedEol: crlf > 0 && lf > 0 },
  };
}

/** 覚えておいた形式に戻してバイト列にする */
export function encodeTextFile(text: string, format: TextFormat): Uint8Array {
  const lf = text.replaceAll('\r\n', '\n');
  const body = format.eol === 'crlf' ? lf.replaceAll('\n', '\r\n') : lf;
  return new TextEncoder().encode((format.bom ? BOM : '') + body);
}
