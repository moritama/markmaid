import { vi } from 'vitest';

/** 途中で変えられる OS の外観（prefers-color-scheme）。T07 のテストで使う */
export interface Appearance {
  /** 外観を変え、prefers-color-scheme の change を受けている全員に知らせる。同じ値でも知らせる（余分な知らせ） */
  set(dark: boolean): void;
}

type Listener = (e: { matches: boolean; media: string }) => void;

const DARK = /prefers-color-scheme:\s*dark/;
const LIGHT = /prefers-color-scheme:\s*light/;

/**
 * window.matchMedia を、prefers-color-scheme に答える偽物に差し替える。
 * change は addEventListener('change', …) で受けたものだけに知らせる（指示書 T07 の「change を受けて」）。
 * 知らせた時点の matches を読んでも、知らせた値と同じになる。
 * prefers-color-scheme でない問い合わせ（CodeMirror が自分で使う "print" など）には、いつも false と答え、知らせない。
 */
export function stubAppearance(first: boolean): Appearance {
  let dark = first;
  const heard = new Set<{ query: string; f: Listener }>();
  const valueOf = (query: string): boolean => (DARK.test(query) ? dark : LIGHT.test(query) ? !dark : false);
  vi.stubGlobal('matchMedia', (query: string) => {
    const mine = new Map<Listener, { query: string; f: Listener }>();
    return {
      media: query,
      get matches(): boolean {
        return valueOf(query);
      },
      onchange: null,
      addEventListener: (type: string, f: Listener) => {
        if (type !== 'change' || mine.has(f)) return;
        const entry = { query, f };
        mine.set(f, entry);
        heard.add(entry);
      },
      removeEventListener: (type: string, f: Listener) => {
        const entry = mine.get(f);
        if (type !== 'change' || entry === undefined) return;
        mine.delete(f);
        heard.delete(entry);
      },
      dispatchEvent: () => false,
    };
  });
  return {
    set(next: boolean): void {
      dark = next;
      for (const { query, f } of [...heard]) {
        if (DARK.test(query) || LIGHT.test(query)) f({ matches: valueOf(query), media: query });
      }
    },
  };
}
