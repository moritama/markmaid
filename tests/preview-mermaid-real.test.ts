import mermaid from 'mermaid';
import { beforeEach, describe, expect, it } from 'vitest';
import { createPreview, type MermaidApi } from '../src/ui/preview';

// 指示書 §3.3 の最後:「文書側の指定（%%{init}%%、frontmatter）で securityLevel を緩められないことを、
// 本物の mermaid で確かめる」。§7.1 のとおり、mermaid 13 は jsdom でも run() が動く。
// 本物の mermaid は、型の上でもそのまま MermaidApi として渡せる（main.ts の import() の結果を渡せること）。

const block = (code: string): string => `\`\`\`mermaid\n${code}\n\`\`\`\n`;
const loadMermaid = async (): Promise<MermaidApi> => mermaid;
const TIMEOUT = 30_000;

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement('main');
  document.body.replaceChildren(root);
});

const show = async (source: string): Promise<void> => {
  await createPreview(root, { loadMermaid }).update(source);
};

/** 一番外側の svg（描けた図 1 つにつき 1 つ） */
const outerSvgs = (el: HTMLElement): Element[] => [...el.querySelectorAll('svg')].filter((s) => !s.parentElement?.closest('svg'));
const alerts = (el: HTMLElement): HTMLElement[] => [...el.querySelectorAll<HTMLElement>('.mermaid-error[role="alert"]')];

/** 画面に、スクリプトを動かせる形が無いこと */
const expectNoScript = (el: HTMLElement): void => {
  expect(el.querySelector('script, iframe, object, embed, img')).toBeNull();
  for (const node of el.querySelectorAll('*')) {
    for (const attr of node.attributes) {
      expect(attr.name, `${node.tagName} の ${attr.name}`).not.toMatch(/^on/i);
      if (/(href|src|action)$/i.test(attr.name)) expect(attr.value.replace(/\s/g, '')).not.toMatch(/^(javascript|vbscript|data:text\/html)/i);
    }
  }
};

describe('本物の mermaid 13', () => {
  it(
    '図が描かれ、エラーの表示は出ない。図が 2 つなら 2 つ描かれる',
    async () => {
      await show(`前\n\n${block('graph TD\nA["一行目<br>二行目"]-->B')}\n後`);
      expect(outerSvgs(root)).toHaveLength(1);
      expect(alerts(root)).toHaveLength(0);
      expect(root.textContent).toContain('前');
      expect(root.textContent).toContain('後');
      await show(`${block('graph TD\nA-->B')}\n${block('sequenceDiagram\nA->>B: こんにちは')}`);
      expect(outerSvgs(root)).toHaveLength(2);
      expect(alerts(root)).toHaveLength(0);
    },
    TIMEOUT,
  );

  it(
    '構文エラーの図だけがエラーの表示になり、エラーの文の <img …> は要素にならない',
    async () => {
      // mermaid 13 のエラーの文には、誤りのある行がそのまま入る（§7.1）
      await show(`前\n\n${block('graph TD\nA-->B')}\n${block('graph TD\nA --> <img src=x onerror=alert(1)>')}\n${block('graph TD\nC-->D')}\n後`);
      const errors = alerts(root);
      expect(errors).toHaveLength(1);
      expect(errors[0]!.textContent).toContain('<img src=x onerror=alert(1)>');
      // mermaid がその要素に入れた自分の絵は残さず、理由は文字として出す
      expect(errors[0]!.querySelector('svg')).toBeNull();
      expect(root.querySelector('svg.mermaid-error')).toBeNull();
      expect(outerSvgs(root)).toHaveLength(2);
      expect(root.textContent).toContain('前');
      expect(root.textContent).toContain('後');
      expectNoScript(root);
    },
    TIMEOUT,
  );

  it(
    '文書の %%{init}%% と frontmatter で securityLevel: loose を指定しても、緩まない',
    async () => {
      const evil = [
        'A["<img src=x onerror=alert(1)><script>alert(2)</script>"]-->B',
        'click B href "javascript:alert(3)"',
        'click A call alert(4)',
      ].join('\n');
      await show(
        [
          block(`%%{init: {"securityLevel": "loose"}}%%\ngraph TD\n${evil}`),
          block(`%%{init: {"securityLevel": "loose", "secure": [], "htmlLabels": true, "flowchart": {"htmlLabels": true}}}%%\ngraph TD\n${evil}`),
          block(`---\nconfig:\n  securityLevel: loose\n  secure: []\n  htmlLabels: true\n---\ngraph TD\n${evil}`),
        ].join('\n'),
      );
      // どの図も、描けたかエラーの表示かのどちらかになり、update は失敗しない
      expect(outerSvgs(root).length + alerts(root).length).toBe(3);
      expect(outerSvgs(root).length).toBeGreaterThan(0);
      expectNoScript(root);
      for (const a of root.querySelectorAll('a')) {
        expect(`${a.getAttribute('href')} ${a.getAttribute('xlink:href')}`).not.toMatch(/javascript:/i);
      }
    },
    TIMEOUT,
  );
});
