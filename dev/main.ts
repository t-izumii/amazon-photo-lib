/**
 * 確認用ページの入口。内部APIとサムネイルをモックに差し替えてから、拡張の content script をそのまま読み込む。
 */
import { deps } from '../src/api/client';
import { PAGE_URLS, THUMBNAIL } from '../src/api/endpoints';
import { MOCK_ALBUM_NAME, mockAlbumId, mockFetch, seed } from './mockApi';

seed();
deps.fetch = mockFetch;
(THUMBNAIL as { origin: string }).origin = location.origin;

/** 元の画面と同じく、ページを読み直さずに URL を変える */
function go(path: string): void {
  history.pushState(null, '', path);
  dispatchEvent(new PopStateEvent('popstate'));
}

// 元の画面のアルバムの選択モードを真似る（ヘッダーを DOM に出し入れする）
const header = document.getElementById('fake-selection-header')!;
const title = document.getElementById('fake-title')!;
const button = document.getElementById('fake-album-button')!;
const parent = header.parentElement!;
header.remove();
header.hidden = false;
const showSelectMode = (mode: 'create' | 'add' | null) => {
  if (!mode) return header.remove();
  title.textContent = mode === 'create' ? '新しいアルバムに追加する写真を選択' : `写真とビデオを「${MOCK_ALBUM_NAME}」に追加`;
  button.textContent = mode === 'create' ? 'アルバムを作成する' : 'アルバムに追加';
  parent.insertBefore(header, parent.querySelector('main'));
};

document.getElementById('toggle-album-mode')!.addEventListener('click', () => {
  showSelectMode(header.isConnected && button.textContent === 'アルバムを作成する' ? null : 'create');
});

const albumLink = document.getElementById('album-link') as HTMLAnchorElement;
albumLink.href = PAGE_URLS.albumUrl(mockAlbumId);
albumLink.addEventListener('click', (e) => {
  e.preventDefault();
  showSelectMode(null);
  go(albumLink.pathname);
});

// アルバムの画面の「写真を追加」：写真タブに移り、既存のアルバムへの追加モードになる
document.getElementById('add-photos')!.addEventListener('click', () => {
  go('/photos/all');
  showSelectMode('add');
});

await import('../src/content/index.ts');
