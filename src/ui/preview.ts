import { localImagePath } from '../core/images';
import { renderMarkdown } from '../core/markdown';

/**
 * 遅延読み込みする mermaid ライブラリの最小インターフェース。
 * mermaid 本体の型を静的に import せず、必要な API のみを定義する。
 */
export interface MermaidApi {
  initialize(config: Record<string, unknown>): void;
  run(options: { nodes: HTMLElement[] }): Promise<unknown>;
}

/** プレビュー生成に必要な外部依存。 */
export interface PreviewDeps {
  loadMermaid(): Promise<MermaidApi>;
  loadImage?(relativePath: string): Promise<string | null>;
  onRender?(): void;
  onToggleTask?(index: number, checked: boolean): boolean;
}

/** プレビュー画面の更新インターフェース。 */
export interface Preview {
  update(source: string): Promise<void>;
  setTasksEnabled?(enabled: boolean): void;
}

/**
 * OS の外観設定（prefers-color-scheme）に応じて mermaid のテーマを返す。
 * matchMedia が利用できない環境や例外発生時は 'default' にフォールバックする。
 */
function detectTheme(): 'dark' | 'default' {
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'default';
    }
  } catch {
    // matchMedia が例外を投げた場合でもプレビュー更新を失敗させない
  }
  return 'default';
}

/**
 * 描画に失敗した図の要素を、安全なテキスト表示のエラー要素で置き換える。
 * エラーメッセージには図の一部が含まれるため、必ず textContent を使用する。
 */
function replaceWithError(node: HTMLElement, err: unknown): void {
  const el = document.createElement('div');
  el.className = 'mermaid-error';
  el.setAttribute('role', 'alert');
  const reason = err instanceof Error ? err.message : String(err);
  el.textContent = `図を描けません: ${reason}`;
  node.replaceWith(el);
}

/**
 * 読み込めない画像・許可外の画像を、安全な代わりの文字要素で置き換える。
 * alt 属性は HTML として解釈されないよう必ず textContent で入れる。
 */
function replaceImageWithBlocked(img: HTMLImageElement): void {
  const el = document.createElement('span');
  el.className = 'image-blocked';
  el.textContent = img.getAttribute('alt') || '画像';
  img.replaceWith(el);
}

/**
 * 安全でないコンテキストでも利用可能な getRandomValues を用いて、推測困難なトークンを生成する。
 */
function createTaskToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * data-task 属性が現在のトークンに一致し、0 以上の整数番号を持つ場合にその番号を返す。
 * 文書に直接書かれた input や古いトークン・不正な形式の場合は null を返す。
 */
function parseTaskIndex(input: HTMLInputElement, token: string | null): number | null {
  if (token === null) return null;
  const raw = input.getAttribute('data-task');
  if (raw === null) return null;
  const prefix = `${token}:`;
  if (!raw.startsWith(prefix)) return null;
  const rest = raw.slice(prefix.length);
  if (!/^(?:0|[1-9]\d*)$/.test(rest)) return null;
  return Number(rest);
}

/**
 * Markdown の描画と mermaid 図の遅延読み込み・逐次描画、ローカル画像の安全な読み込みを行うプレビューを作成する。
 */
export function createPreview(root: HTMLElement, deps: PreviewDeps): Preview {
  let generation = 0;
  let loading: Promise<MermaidApi> | null = null;
  let tasksEnabled = false;
  let currentTaskToken: string | null = null;

  const applyTaskState = (): void => {
    const canToggle = tasksEnabled && deps.onToggleTask !== undefined;
    for (const input of root.querySelectorAll<HTMLInputElement>('input')) {
      const index = parseTaskIndex(input, currentTaskToken);
      // 文書が直接持つ input は常に操作不可とし、marked が生成したチェックボックスのみ状態を切り替える
      input.disabled = index === null ? true : !canToggle;
    }
  };

  root.addEventListener('change', (e) => {
    const target = e.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (!tasksEnabled || !deps.onToggleTask) return;
    const index = parseTaskIndex(target, currentTaskToken);
    if (index === null) return;

    let ok = false;
    try {
      ok = deps.onToggleTask(index, target.checked);
    } catch {
      ok = false;
    }
    if (!ok) {
      target.checked = !target.checked;
    }
  });

  const getMermaid = (): Promise<MermaidApi> => {
    if (loading === null) {
      loading = (async () => {
        try {
          const api = await deps.loadMermaid();
          api.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            theme: detectTheme(),
          });
          return api;
        } catch (err) {
          // 読み込みまたは初期化に失敗した場合は、次の update で再試行できるよう破棄する
          loading = null;
          throw err;
        }
      })();
    }
    return loading;
  };

  return {
    setTasksEnabled(enabled: boolean): void {
      tasksEnabled = enabled;
      applyTaskState();
    },

    async update(source: string): Promise<void> {
      const gen = ++generation;
      const taskToken = createTaskToken();
      // 画面に入れる前に画像の src・srcset を外すため、一度 template 内で処理する
      const tpl = document.createElement('template');
      tpl.innerHTML = renderMarkdown(source, { taskToken });

      const pendingImages: { img: HTMLImageElement; path: string }[] = [];
      for (const img of [...tpl.content.querySelectorAll('img')]) {
        const src = img.getAttribute('src');
        img.removeAttribute('src');
        img.removeAttribute('srcset');

        if (src !== null && /^data:image\//i.test(src)) {
          img.setAttribute('src', src);
          continue;
        }
        const path = src === null ? null : localImagePath(src);
        if (path === null || !deps.loadImage) {
          replaceImageWithBlocked(img);
          continue;
        }
        pendingImages.push({ img, path });
      }

      root.replaceChildren(tpl.content);
      currentTaskToken = taskToken;
      applyTaskState();
      deps.onRender?.();

      const loadImages = async (): Promise<void> => {
        if (pendingImages.length === 0 || !deps.loadImage) return;
        const loadImage = deps.loadImage;
        await Promise.all(
          pendingImages.map(async ({ img, path }) => {
            let url: string | null = null;
            try {
              url = await loadImage(path);
            } catch {
              url = null;
            }
            if (gen !== generation) return;
            if (url !== null && /^data:image\//i.test(url)) {
              img.setAttribute('src', url);
            } else {
              replaceImageWithBlocked(img);
            }
          }),
        );
      };

      const drawMermaid = async (): Promise<void> => {
        const nodes = [...root.querySelectorAll<HTMLElement>('div.mermaid')];
        if (nodes.length === 0) return;

        let api: MermaidApi;
        try {
          api = await getMermaid();
        } catch (err) {
          if (gen === generation) {
            for (const node of nodes) {
              replaceWithError(node, err);
            }
          }
          return;
        }

        for (const node of nodes) {
          if (gen !== generation) return;
          try {
            await api.run({ nodes: [node] });
          } catch (err) {
            if (gen === generation) {
              replaceWithError(node, err);
            }
          }
        }
      };

      await Promise.all([loadImages(), drawMermaid()]);
    },
  };
}
