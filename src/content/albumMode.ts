/**
 * 元の画面がアルバムの選択モードかどうかを見る（DOM は読むだけで変えない）。
 * 選択モードは URL が /photos/all のままなので、ヘッダーのボタンで見分ける。
 *
 * - 新しいアルバムを作る：ボタンが「アルバムを作成する」
 * - 既存のアルバムに足す：ボタンが「アルバムに追加」、見出しが「写真とビデオを「{アルバム名}」に追加」
 *   （アルバムの画面の「写真を追加」から入る。アルバムIDは画面に出ないので、直前に開いたアルバムの画面の URL から取る）
 */
import { useEffect, useState } from 'preact/hooks';
import { ALBUM_SELECT_MODE, PAGE_URLS } from '../api/endpoints';

export type AlbumMode = { mode: 'create' } | { mode: 'add'; name: string | null } | null;

export function detectAlbumMode(doc: Document = document): AlbumMode {
  const btn = doc.querySelector<HTMLElement>(ALBUM_SELECT_MODE.actionButton);
  if (!btn) return null;
  const label = btn.textContent ?? '';
  if (label.includes(ALBUM_SELECT_MODE.newAlbumLabel)) return { mode: 'create' };
  if (label.includes(ALBUM_SELECT_MODE.addLabel)) {
    const header = btn.closest(ALBUM_SELECT_MODE.header) ?? doc.querySelector(ALBUM_SELECT_MODE.header);
    const m = ALBUM_SELECT_MODE.addTitlePattern.exec(header?.textContent ?? '');
    return { mode: 'add', name: m ? m[1] : null };
  }
  return null;
}

const sameMode = (a: AlbumMode, b: AlbumMode) => JSON.stringify(a) === JSON.stringify(b);

/** 元の画面の DOM の変化に合わせて、アルバムの選択モードを返す */
export function useAlbumMode(): AlbumMode {
  const [mode, setMode] = useState<AlbumMode>(() => detectAlbumMode());
  useEffect(() => {
    let timer: number | undefined;
    const check = () => {
      timer = undefined;
      const next = detectAlbumMode();
      setMode((cur) => (sameMode(cur, next) ? cur : next));
    };
    // 元の画面は頻繁に DOM を変えるので、まとめて 200ms ごとに確かめる
    const mo = new MutationObserver(() => {
      if (timer === undefined) timer = window.setTimeout(check, 200);
    });
    mo.observe(document.body, { childList: true, subtree: true });
    check();
    return () => {
      mo.disconnect();
      clearTimeout(timer);
    };
  }, []);
  return mode;
}

// ---------------------------------------------------------- 直前に開いたアルバム

let lastAlbumId: string | null = null;

/**
 * URL が変わるたびに呼ぶ。アルバムの画面ならそのIDを覚える。
 * 覚えたIDを使ってよいのは、アルバムの画面から写真タブ（「写真を追加」の選択画面）へ移ったときだけなので、
 * それ以外の画面へ移ったら忘れる（別のアルバムに取り違えて足さないため）。
 */
export function rememberAlbumFromUrl(href: string): void {
  const path = new URL(href, location.origin).pathname;
  const m = PAGE_URLS.albumPattern.exec(path);
  if (m) lastAlbumId = decodeURIComponent(m[1]);
  else if (!PAGE_URLS.photosTabPatterns.some((re) => re.test(path))) lastAlbumId = null;
}

export function lastVisitedAlbumId(): string | null {
  return lastAlbumId;
}

/** テスト用 */
export function forgetAlbum(): void {
  lastAlbumId = null;
}
