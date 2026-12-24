export interface Debounced<A extends unknown[]> {
  (...args: A): void;
  cancel(): void;
}

/** 最後の呼び出しから waitMs の間、次の呼び出しが無ければ、最後の引数で 1 回だけ実行する */
export function debounce<A extends unknown[]>(fn: (...args: A) => void, waitMs: number): Debounced<A> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const debounced = (...args: A): void => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), waitMs);
  };
  return Object.assign(debounced, { cancel: () => clearTimeout(timer) });
}
