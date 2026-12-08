/**
 * 確認用ページの入口。内部APIとサムネイルをモックに差し替えてから、拡張の content script をそのまま読み込む。
 */
import { deps } from '../src/api/client';
import { THUMBNAIL } from '../src/api/endpoints';
import { mockFetch, seed } from './mockApi';

seed();
deps.fetch = mockFetch;
(THUMBNAIL as { origin: string }).origin = location.origin;

// 元の画面の「アルバムを作成する」の選択モードを真似る（ボタンを DOM に出し入れする）
const fakeAlbumButton = document.getElementById('fake-album-button')!;
const albumButtonParent = fakeAlbumButton.parentElement!;
fakeAlbumButton.remove();
fakeAlbumButton.hidden = false;
document.getElementById('toggle-album-mode')!.addEventListener('click', () => {
  if (fakeAlbumButton.isConnected) fakeAlbumButton.remove();
  else albumButtonParent.append(fakeAlbumButton);
});

await import('../src/content/index.ts');
