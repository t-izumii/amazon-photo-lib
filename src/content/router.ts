/**
 * SPA の URL 変化を監視し、画面ごとに UI を付け外しする。
 * content script は別の実行環境にいるので、ページ側の pushState を直接は捕まえられない。
 * popstate、Navigation API（あれば）、MutationObserver の3つで URL の変化を拾う。
 */
import { PAGE_URLS } from '../api/endpoints';

export type Route =
  | { kind: 'folder'; folderId: string | null } // null はフォルダ一覧のトップ（ルート）
  | { kind: 'photos' }
  | { kind: 'other' };

export function parseRoute(url: string): Route {
  const path = new URL(url, location.origin).pathname;
  // 1枚を開いている画面では UI を出さない（元の画面のプレビューを隠さないため）
  if (PAGE_URLS.galleryPattern.test(path)) return { kind: 'other' };
  for (const re of PAGE_URLS.folderPatterns) {
    const m = re.exec(path);
    if (m) return { kind: 'folder', folderId: decodeURIComponent(m[1]) };
  }
  if (PAGE_URLS.folderRootPatterns.some((re) => re.test(path))) return { kind: 'folder', folderId: null };
  if (PAGE_URLS.photosTabPatterns.some((re) => re.test(path))) return { kind: 'photos' };
  return { kind: 'other' };
}

export function sameRoute(a: Route, b: Route): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'folder' && b.kind === 'folder') return a.folderId === b.folderId;
  return true;
}

/** onUrl は URL が変わるたびに呼ぶ（画面の種類が同じままでも） */
export function watchRoute(onChange: (r: Route) => void, onUrl?: (href: string) => void): { check: () => void; stop: () => void } {
  let lastHref = '';
  let current: Route = { kind: 'other' };
  let scheduled = false;

  const check = () => {
    scheduled = false;
    if (location.href === lastHref) return;
    lastHref = location.href;
    onUrl?.(lastHref);
    const next = parseRoute(location.href);
    if (sameRoute(next, current)) return;
    current = next;
    onChange(next);
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(check);
  };

  window.addEventListener('popstate', schedule);
  const nav = (window as unknown as { navigation?: EventTarget }).navigation;
  nav?.addEventListener('navigatesuccess', schedule);
  const mo = new MutationObserver(schedule);
  mo.observe(document.body, { childList: true, subtree: true });
  check();

  return {
    check,
    stop: () => {
      window.removeEventListener('popstate', schedule);
      nav?.removeEventListener('navigatesuccess', schedule);
      mo.disconnect();
    },
  };
}
