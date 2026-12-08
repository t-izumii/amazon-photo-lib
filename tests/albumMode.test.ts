import { beforeEach, describe, expect, it } from 'vitest';
import { detectAlbumMode, forgetAlbum, lastVisitedAlbumId, rememberAlbumFromUrl } from '../src/content/albumMode';

describe('アルバムの選択モードの見分け', () => {
  it('「アルバムを作成する」のボタンがあれば新しいアルバムの選択モード', () => {
    document.body.innerHTML = '<header class="selection-header"><button name="add-selected-to-album">アルバムを作成する</button></header>';
    expect(detectAlbumMode()).toEqual({ mode: 'create' });
  });

  it('「アルバムに追加」なら既存のアルバムへの追加で、見出しからアルバム名を取る', () => {
    document.body.innerHTML =
      '<header class="selection-header"><div>選択済み</div><h2>写真とビデオを「2025.10.18谷川岳」に追加</h2><button name="add-selected-to-album">アルバムに追加</button></header>';
    expect(detectAlbumMode()).toEqual({ mode: 'add', name: '2025.10.18谷川岳' });
  });

  it('見出しが読めなくても追加のモードとは分かる（名前は null）', () => {
    document.body.innerHTML = '<header class="selection-header"><button name="add-selected-to-album">アルバムに追加</button></header>';
    expect(detectAlbumMode()).toEqual({ mode: 'add', name: null });
  });

  it('ボタンがなければ通常の写真タブ', () => {
    document.body.innerHTML = '<header id="primary-header"></header>';
    expect(detectAlbumMode()).toBeNull();
  });
});

describe('直前に開いたアルバム', () => {
  beforeEach(() => forgetAlbum());

  it('アルバムの画面の URL からIDを覚え、ほかの画面に移っても残す', () => {
    rememberAlbumFromUrl('https://www.amazon.co.jp/photos/album/AbCdEfGhIjKlMnOpQrStUv');
    rememberAlbumFromUrl('https://www.amazon.co.jp/photos/all');
    expect(lastVisitedAlbumId()).toBe('AbCdEfGhIjKlMnOpQrStUv');
  });

  it('別のアルバムを開けばそちらに替わる', () => {
    rememberAlbumFromUrl('/photos/album/AbCdEfGhIjKlMnOpQrStUv');
    rememberAlbumFromUrl('/photos/album/ZzZzZzZzZzZzZzZzZzZzZz/gallery/x1');
    expect(lastVisitedAlbumId()).toBe('ZzZzZzZzZzZzZzZzZzZzZz');
  });

  it('フォルダの画面では何も覚えない', () => {
    rememberAlbumFromUrl('/photos/folders/abcdefgh123');
    expect(lastVisitedAlbumId()).toBeNull();
  });
});

describe('直前に開いたアルバムを忘れるとき', () => {
  beforeEach(() => forgetAlbum());

  it('写真タブ（「写真を追加」の選択画面）の中で URL が変わっても覚えたまま', () => {
    rememberAlbumFromUrl('/photos/album/AbCdEfGhIjKlMnOpQrStUv');
    rememberAlbumFromUrl('/photos/all');
    rememberAlbumFromUrl('/photos/all?timeYear=2025&lcf=time');
    expect(lastVisitedAlbumId()).toBe('AbCdEfGhIjKlMnOpQrStUv');
  });

  it('アルバムと写真タブ以外の画面へ移ったら忘れる', () => {
    rememberAlbumFromUrl('/photos/album/AbCdEfGhIjKlMnOpQrStUv');
    rememberAlbumFromUrl('/photos/albums');
    rememberAlbumFromUrl('/photos/all');
    expect(lastVisitedAlbumId()).toBeNull();
  });
});
