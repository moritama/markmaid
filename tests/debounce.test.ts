// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { debounce } from '../src/core/debounce';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('最後の呼び出しから待ち時間が過ぎたら、最後の引数で 1 回だけ実行する', () => {
  const fn = vi.fn();
  const run = debounce(fn, 400);
  run('a');
  vi.advanceTimersByTime(399);
  run('b');
  vi.advanceTimersByTime(399);
  expect(fn).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(fn.mock.calls).toEqual([['b']]);
});

it('取り消したら実行しない', () => {
  const fn = vi.fn();
  const run = debounce(fn, 400);
  run();
  run.cancel();
  vi.runAllTimers();
  expect(fn).not.toHaveBeenCalled();
});
