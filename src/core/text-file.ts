export type Eol = 'lf' | 'crlf';

/** 保存のときに元へ戻すため、開いたファイルから覚えておくこと */
export interface TextFormat {
  eol: Eol;
  bom: boolean;
  /** 改行コードが混ざっていたか、CR だけの改行があったか（保存すると eol の方にそろう） */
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
  // BOM の無い UTF-16 など、UTF-8 として読めても NUL を含むものは開かない
  if (raw.includes('\0')) {
    return { ok: false, reason: 'not-utf8' };
  }

  const bom = raw.startsWith(BOM);
  if (bom) raw = raw.slice(1);

  const crlf = raw.match(/\r\n/g)?.length ?? 0;
  const cr = raw.match(/\r(?!\n)/g)?.length ?? 0;
  const lf = (raw.match(/\n/g)?.length ?? 0) - crlf;

  return {
    ok: true,
    // CR が CRLF の一部でもあるため、\r\n を先に 1 つの改行として置き換える
    text: raw.replace(/\r\n?/g, '\n'),
    format: {
      eol: crlf > lf ? 'crlf' : 'lf',
      bom,
      mixedEol: cr > 0 || (crlf > 0 && lf > 0),
    },
  };
}

/** ファイルを開けなかった理由を、利用者に知らせる文にする */
export function openFailureMessage(reason: 'not-utf8'): string {
  switch (reason) {
    case 'not-utf8':
      return 'UTF-8 のテキストではないため、開けません。';
  }
}

/** 改行コードが混ざっていて保存でそろう場合に、知らせる文を返す */
export function mixedEolNotice(format: TextFormat): string | null {
  if (!format.mixedEol) return null;
  const target = format.eol === 'crlf' ? 'CRLF' : 'LF';
  return `改行コードが混ざっていたため、${target} にそろえて保存します。`;
}

/** 覚えておいた形式に戻してバイト列にする */
export function encodeTextFile(text: string, format: TextFormat): Uint8Array {
  const lf = text.replaceAll('\r\n', '\n');
  const body = format.eol === 'crlf' ? lf.replaceAll('\n', '\r\n') : lf;
  return new TextEncoder().encode((format.bom ? BOM : '') + body);
}
