import { describe, expect, it } from 'vitest';
import { isAlbumCreateMode } from '../src/content/albumMode';

describe('アルバム作成の選択モードの見分け', () => {
  it('「アルバムを作成する」のボタンがあれば新しいアルバムの選択モード', () => {
    document.body.innerHTML = '<header class="selection-header"><button name="add-selected-to-album">アルバムを作成する</button></header>';
    expect(isAlbumCreateMode()).toBe(true);
  });

  it('既存のアルバムへ追加するときのボタンには反応しない', () => {
    document.body.innerHTML = '<header class="selection-header"><button name="add-selected-to-album">アルバムに追加</button></header>';
    expect(isAlbumCreateMode()).toBe(false);
  });

  it('ボタンがなければ通常の写真タブ', () => {
    document.body.innerHTML = '<header id="primary-header"></header>';
    expect(isAlbumCreateMode()).toBe(false);
  });
});
