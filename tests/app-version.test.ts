import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ツールバーの右端に、アプリの設定から取った版を出す（画面のつなぎは main.ts を本物のまま動かして確かめる）

const getVersion = vi.hoisted(() => vi.fn<() => Promise<string>>());
vi.mock('@tauri-apps/api/app', () => ({ getVersion }));
vi.mock('../src/platform/tauri-window', () => ({
  createTauriWindow: () => ({
    setTitle: async () => {},
    onDrop: async () => {},
    guardClose: async () => {},
  }),
}));
vi.mock('../src/platform/tauri-launch', () => ({ onOpenFiles: async () => {} }));

const html = readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
const label = (): HTMLElement => document.querySelector<HTMLElement>('.toolbar #version')!;

describe('版の表示', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ['setInterval'] });
    getVersion.mockReset();
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  });

  it('アプリの設定の版を v 付きで出す', async () => {
    getVersion.mockResolvedValue('9.8.7');
    await import('../src/main');
    await vi.waitFor(() => expect(label().textContent).toBe('v9.8.7'));
  });

  it('版を取れないときは空のままで、ほかの部品は使える', async () => {
    getVersion.mockRejectedValue(new Error('だめ'));
    await import('../src/main');
    await vi.waitFor(() => expect(getVersion).toHaveBeenCalled());
    expect(label().textContent).toBe('');
    expect(document.querySelector('#toggle-mode')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('index.html に版を手で書いていない', () => {
    expect(html).not.toMatch(/\d+\.\d+\.\d+/);
  });
});
