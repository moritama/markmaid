/** 目次部品が利用する外部依存。 */
export interface OutlineDeps {
  /** 見出しを抽出するプレビュー要素（#preview）。 */
  preview: HTMLElement;
  /** 表示領域のスクロール要素（.preview-pane）。 */
  scroller: HTMLElement;
  /** 見出し押下時に、スクロールする中身の上端からの位置（px）で呼ばれる。 */
  onJump(top: number): void;
}

/** 目次パネルの操作インターフェース。 */
export interface Outline {
  refresh(): void;
  setVisible(visible: boolean): void;
}

/** 空白文字の並びを 1 つの半角スペースにまとめ、前後の空白を除く。 */
function normalizeLabel(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** 見出し要素から目次用の表示文字を取り出す。文字が無ければ画像の alt、それも無ければ代替文を返す。 */
function headingLabel(heading: Element): string {
  const text = normalizeLabel(heading.textContent ?? '');
  if (text !== '') return text;

  for (const img of heading.querySelectorAll('img')) {
    const alt = normalizeLabel(img.alt);
    if (alt !== '') return alt;
  }
  return '（文字の無い見出し）';
}

/** 閉じた祖先の details 要素を外側まで開く。 */
function openAncestorDetails(heading: Element): void {
  for (let d = heading.parentElement?.closest('details'); d; d = d.parentElement?.closest('details')) {
    d.open = true;
  }
}

/**
 * プレビューの見出しから目次を生成・更新し、押下時に見出し位置へ跳ぶ部品を作成する。
 */
export function createOutline(root: HTMLElement, deps: OutlineDeps): Outline {
  let visible = false;
  let headings: Element[] = [];
  const rows: HTMLButtonElement[] = [];

  const note = document.createElement('p');
  note.className = 'outline-note';
  note.textContent = '見出しがありません';

  const build = (): void => {
    headings = [...deps.preview.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter(
      (h) => h.closest('.mermaid') === null,
    );

    if (headings.length === 0) {
      rows.length = 0;
      root.replaceChildren(note);
      return;
    }

    note.remove();

    while (rows.length > headings.length) {
      rows.pop()?.remove();
    }
    while (rows.length < headings.length) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'outline-row';
      rows.push(btn);
      root.append(btn);
    }

    for (let i = 0; i < headings.length; i += 1) {
      const heading = headings[i]!;
      const row = rows[i]!;
      const label = headingLabel(heading);
      const level = heading.tagName.slice(1);
      // 変化した項目だけ更新して、使い回し時のテキスト選択などを崩さないようにする
      if (row.textContent !== label) row.textContent = label;
      if (row.title !== label) row.title = label;
      if (row.dataset['level'] !== level) row.dataset['level'] = level;
    }
  };

  root.addEventListener('click', (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const btn = target.closest<HTMLButtonElement>('button.outline-row');
    if (btn === null) return;

    const index = rows.indexOf(btn);
    if (index === -1) return;
    const heading = headings[index];
    if (!heading) return;

    openAncestorDetails(heading);
    const top =
      heading.getBoundingClientRect().top -
      deps.scroller.getBoundingClientRect().top +
      deps.scroller.scrollTop;
    deps.onJump(top);
  });

  return {
    refresh(): void {
      if (!visible) return;
      build();
    },
    setVisible(nextVisible: boolean): void {
      visible = nextVisible;
      root.hidden = !nextVisible;
      if (nextVisible) build();
    },
  };
}
