/**
 * 元の画面が「アルバムを作成する」の選択モードかどうかを見る（DOM は読むだけで変えない）。
 * 選択モードは URL が /photos/all のままなので、ヘッダーのボタンで見分ける。
 */
import { useEffect, useState } from 'preact/hooks';
import { ALBUM_SELECT_MODE } from '../api/endpoints';

/** 新しいアルバムを作る選択モードか */
export function isAlbumCreateMode(doc: Document = document): boolean {
  const btn = doc.querySelector<HTMLElement>(ALBUM_SELECT_MODE.actionButton);
  return !!btn && (btn.textContent ?? '').includes(ALBUM_SELECT_MODE.newAlbumLabel);
}

/** 元の画面の DOM の変化に合わせて、アルバム作成の選択モードかどうかを返す */
export function useAlbumCreateMode(): boolean {
  const [active, setActive] = useState(() => isAlbumCreateMode());
  useEffect(() => {
    let timer: number | undefined;
    const check = () => {
      timer = undefined;
      setActive(isAlbumCreateMode());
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
  return active;
}
