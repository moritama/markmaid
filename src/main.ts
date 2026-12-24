import { renderMarkdown } from './core/markdown';
import sample from './sample.md?raw';

const preview = document.querySelector<HTMLElement>('#preview')!;

// リンクでアプリの画面が切り替わらないようにする。OS のブラウザで開く処理は T01 で足す
for (const type of ['click', 'auxclick']) {
  preview.addEventListener(type, (event) => {
    if ((event.target as Element).closest('a, area')) event.preventDefault();
  });
}

preview.innerHTML = renderMarkdown(sample);
