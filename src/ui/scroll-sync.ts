import { referenceTop, scrollTopFor } from '../core/line-map';

/** 同期対象となる片方の画面（編集画面または表示画面）のインターフェース。 */
export interface SyncSide {
  scroller: HTMLElement;
  lineAt(top: number): number;
  topOf(line: number): number;
}

/** 画面の識別子。 */
export type SideName = 'editor' | 'preview';

/** 両方向のスクロール同期コントローラ。 */
export interface ScrollSync {
  setEnabled(enabled: boolean): void;
  align(from: SideName): void;
  lineOf(side: SideName): number;
  moveTo(side: SideName, line: number): void;
  jump(top: number, line: number): void;
}

/** プログラムで動かした画面に対する跳ね返り抑制の記録。 */
interface ScrollGuard {
  /** 動かした直後に読み戻した scrollTop。最初の 1 回だけ比較し、その後 null にする。 */
  value: number | null;
  /** 動かした時刻（ms）。 */
  at: number;
}

/** プログラムによるスクロール後の跳ね返り無視期間（ミリ秒）。 */
const GUARD_MS = 150;
/** 表示画面から編集画面へ合わせた後に再調整するフレーム数。 */
const REALIGN_FRAMES = 3;
/** 末尾到達とみなす残りスクロール量のしきい値（px）。 */
const END_THRESHOLD_PX = 1;
/** 読み戻した値との一致とみなす許容誤差（px）。 */
const ECHO_TOLERANCE_PX = 1;

/** 要素の最大スクロール可能量（px）を返す。 */
function maxScroll(el: HTMLElement): number {
  return Math.max(0, el.scrollHeight - el.clientHeight);
}

/** 次のアニメーションフレームを予約する。requestAnimationFrame が無い環境では 16ms タイマーで代用する。 */
function scheduleFrame(cb: () => void): void {
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => cb());
  } else {
    setTimeout(cb, 16);
  }
}

/**
 * 編集画面と表示画面の間で、両方向のスクロール位置を連動させるコントローラを作成する。
 * プログラムで動かした側の跳ね返りイベントを抑制し、利用者の操作を優先する。
 */
export function createScrollSync(
  sides: Record<SideName, SyncSide>,
  now: () => number = () => performance.now(),
): ScrollSync {
  let enabled = false;
  let run = 0;
  const guard: Record<SideName, ScrollGuard | null> = {
    editor: null,
    preview: null,
  };

  /** 指定側をプログラムでスクロールし、読み戻した値と時刻を跳ね返り防止用に記録する。 */
  const put = (side: SideName, top: number): void => {
    const sc = sides[side].scroller;
    sc.scrollTop = top;
    guard[side] = { value: sc.scrollTop, at: now() };
  };

  const setEnabled = (next: boolean): void => {
    run += 1;
    enabled = next;
  };

  const lineOf = (side: SideName): number => {
    const s = sides[side];
    return s.lineAt(referenceTop(s.scroller));
  };

  const moveTo = (side: SideName, line: number): void => {
    run += 1;
    const s = sides[side];
    put(side, scrollTopFor(s.topOf(line), s.scroller));
  };

  const jump = (top: number, line: number): void => {
    run += 1;
    const myRun = run;
    const ed = sides.editor;
    put('preview', top);
    put('editor', scrollTopFor(ed.topOf(line), ed.scroller));
    // CodeMirror が未描画行の高さを再計測するため、align('preview') と同じく 3 フレーム続けて合わせ直す
    let left = REALIGN_FRAMES;
    const tick = (): void => {
      if (myRun !== run) return;
      put('preview', top);
      put('editor', scrollTopFor(ed.topOf(line), ed.scroller));
      left -= 1;
      if (left > 0) scheduleFrame(tick);
    };
    scheduleFrame(tick);
  };

  const align = (from: SideName): void => {
    run += 1;
    if (!enabled) return;

    const to: SideName = from === 'editor' ? 'preview' : 'editor';
    const fromSide = sides[from];
    const toSide = sides[to];
    const fromMax = maxScroll(fromSide.scroller);
    const toMax = maxScroll(toSide.scroller);
    if (fromMax <= 0 || toMax <= 0) return;

    const atEnd = fromMax - fromSide.scroller.scrollTop <= END_THRESHOLD_PX;
    const line = atEnd ? 0 : fromSide.lineAt(referenceTop(fromSide.scroller));
    put(to, atEnd ? toMax : scrollTopFor(toSide.topOf(line), toSide.scroller));

    // 表示画面から編集画面へ合わせた直後は、CodeMirror が未描画行の高さを再計測するため 3 フレーム追従する
    if (from === 'preview') {
      const myRun = run;
      let left = REALIGN_FRAMES;
      const tick = (): void => {
        if (myRun !== run || !enabled) return;
        const curToMax = maxScroll(toSide.scroller);
        if (curToMax <= 0) return;
        put(to, atEnd ? curToMax : scrollTopFor(toSide.topOf(line), toSide.scroller));
        left -= 1;
        if (left > 0) scheduleFrame(tick);
      };
      scheduleFrame(tick);
    }
  };

  const attach = (name: SideName): void => {
    const sc = sides[name].scroller;
    sc.addEventListener('scroll', () => {
      if (!enabled) return;
      const g = guard[name];
      if (g !== null) {
        if (g.value !== null) {
          const diff = Math.abs(sc.scrollTop - g.value);
          g.value = null;
          if (diff <= ECHO_TOLERANCE_PX) return;
        }
        if (now() - g.at < GUARD_MS) return;
        guard[name] = null;
      }
      align(name);
    });

    // 利用者が直接触れた場合は、直前の跳ね返り抑制とフレーム追従を即座に解除する
    for (const type of ['wheel', 'pointerdown', 'touchmove', 'keydown'] as const) {
      sc.addEventListener(type, () => {
        guard[name] = null;
        run += 1;
      });
    }
  };

  attach('editor');
  attach('preview');

  return { setEnabled, align, lineOf, moveTo, jump };
}
