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
}

/** プレビュー画面の更新インターフェース。 */
export interface Preview {
  update(source: string): Promise<void>;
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
 * Markdown の描画と mermaid 図の遅延読み込み・逐次描画を行うプレビューを作成する。
 */
export function createPreview(root: HTMLElement, deps: PreviewDeps): Preview {
  let generation = 0;
  let loading: Promise<MermaidApi> | null = null;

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
    async update(source: string): Promise<void> {
      const gen = ++generation;
      root.innerHTML = renderMarkdown(source);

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
    },
  };
}
