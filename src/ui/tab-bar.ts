import type { TabInfo } from '../core/tabs';

/** タブバーの操作コールバック。 */
export interface TabBarDeps {
  onActivate(id: number): void;
  onClose(id: number): void;
}

/** タブ一覧を描画する UI 部品。 */
export interface TabBar {
  render(tabs: TabInfo[], activeId: number): void;
}

/**
 * タブバーを生成する。生成直後は非表示（hidden）で、2 件以上あるときだけ表示する。
 * クリック・中クリックのイベント受け手はコンテナに 1 回だけ登録する。
 */
export function createTabBar(bar: HTMLElement, deps: TabBarDeps): TabBar {
  bar.hidden = true;

  const findTabId = (target: EventTarget | null): number | null => {
    if (!(target instanceof Element)) return null;
    const tabEl = target.closest<HTMLElement>('[data-tab-id]');
    if (tabEl === null) return null;
    const id = Number(tabEl.dataset.tabId);
    return Number.isFinite(id) ? id : null;
  };

  bar.addEventListener('click', (e) => {
    const id = findTabId(e.target);
    if (id === null || !(e.target instanceof Element)) return;
    if (e.target.closest('.tab-close') !== null) {
      deps.onClose(id);
    } else if (e.target.closest('.tab-label') !== null) {
      deps.onActivate(id);
    }
  });

  bar.addEventListener('auxclick', (e) => {
    if (e.button !== 1) return;
    const id = findTabId(e.target);
    if (id === null) return;
    e.preventDefault();
    deps.onClose(id);
  });

  bar.addEventListener('mousedown', (e) => {
    // Windows WebView2 で中クリック時に自動スクロールの印が出るのを防ぐ
    if (e.button === 1 && findTabId(e.target) !== null) {
      e.preventDefault();
    }
  });

  return {
    render(tabs: TabInfo[], activeId: number): void {
      bar.hidden = tabs.length < 2;
      let activeEl: HTMLElement | null = null;
      const items: HTMLElement[] = [];

      for (const tab of tabs) {
        const item = document.createElement('div');
        item.className = 'tab';
        item.dataset.tabId = String(tab.id);

        const label = document.createElement('button');
        label.type = 'button';
        label.className = 'tab-label';
        const isActive = tab.id === activeId;
        label.setAttribute('aria-pressed', String(isActive));
        label.textContent = `${tab.dirty ? '● ' : ''}${tab.name}`;
        if (tab.hint !== null) {
          const hint = document.createElement('span');
          hint.className = 'tab-hint';
          hint.textContent = tab.hint;
          label.append(' ', hint);
        }

        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'tab-close';
        close.setAttribute('aria-label', `${tab.name} を閉じる`);
        close.textContent = '×';

        item.append(label, close);
        items.push(item);
        if (isActive) activeEl = item;
      }

      bar.replaceChildren(...items);
      if (tabs.length >= 2) {
        activeEl?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
    },
  };
}
