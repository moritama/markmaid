import { classifyLink } from '../core/links';
import type { LinkOpener } from '../ports/link-opener';

/**
 * プレビュー内のリンククリックを捕捉し、外部 URL だけを OS の既定アプリで開く。
 * 再描画で中身が入れ替わっても動くよう、root にイベント委譲リスナーを 1 回だけ付ける。
 */
export function attachLinkHandler(root: HTMLElement, opener: LinkOpener): void {
  const handle = (event: MouseEvent): void => {
    // auxclick は中ボタン（button === 1）だけを扱い、右クリックなどでは開かない
    if (event.type === 'auxclick' && event.button !== 1) {
      return;
    }
    if (!(event.target instanceof Element)) {
      return;
    }
    const link = event.target.closest('a, area');
    // root の外にある祖先要素や、リンクでない場所のクリックには干渉しない
    if (!link || !root.contains(link)) {
      return;
    }

    // 許可しないリンクでも WebView が遷移しないよう、必ず既定の動作を止める
    event.preventDefault();

    // 解決済みの a.href ではなく、HTML に書かれたままの href 属性値で判定する
    const action = classifyLink(link.getAttribute('href') ?? '');
    if (action.kind !== 'external') {
      return;
    }

    try {
      void opener.open(action.url).catch((error: unknown) => {
        console.error('外部リンクを開けませんでした:', error);
      });
    } catch (error: unknown) {
      console.error('外部リンクを開けませんでした:', error);
    }
  };

  root.addEventListener('click', handle);
  root.addEventListener('auxclick', handle);
}
