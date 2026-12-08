/**
 * 拡張の UI はすべて Shadow DOM の中に描く。ページに足す DOM はルート要素1つだけ。
 */
import { render, type VNode } from 'preact';
import { HEADER_SELECTORS } from '../api/endpoints';
import styles from '../ui/styles.css?inline';

const HOST_ID = 'amazon-photos-ext-root';
let shadow: ShadowRoot | null = null;
let ownHost: HTMLElement | null = null;
let container: HTMLElement | null = null;

function ensureHost(): HTMLElement {
  if (container && container.isConnected) return container;
  let host = document.getElementById(HOST_ID);
  // 拡張を読み込み直したあとなど、この実行で作っていないルートが残っていれば作り直す（閉じたルートには入れないため）
  if (host && host !== ownHost) {
    host.remove();
    host = null;
  }
  if (!host || !shadow) {
    host = document.createElement('div');
    host.id = HOST_ID;
    // 本番では閉じたルートにして、ページ側のスクリプトから UI に触れにくくする（確認用ページでは中を見られるよう開く）
    shadow = host.attachShadow({ mode: import.meta.env.PROD ? 'closed' : 'open' });
    ownHost = host;
  }
  if (!host.isConnected) document.body.appendChild(host);
  shadow.innerHTML = '';
  const style = document.createElement('style');
  style.textContent = styles;
  shadow.appendChild(style);
  container = document.createElement('div');
  container.className = 'ap-root';
  shadow.appendChild(container);
  return container;
}

export function mountApp(vnode: VNode<any>): void {
  render(vnode, ensureHost());
}

export function unmountApp(): void {
  if (container) render(null, container);
}

/** 元の画面のヘッダーの下端（UI を置く位置）。見つからなければ 64px */
export function headerBottom(): number {
  for (const sel of HEADER_SELECTORS) {
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      if (el.closest(`#${HOST_ID}`)) continue;
      const r = el.getBoundingClientRect();
      if (r.height > 0 && r.top < 10 && r.bottom > 0 && r.bottom < 240) return Math.round(r.bottom);
    }
  }
  return 64;
}
