import { describe, expect, it } from 'vitest';
import { thumbnailUrl } from '../src/api/thumbnail';
import { parseRoute } from '../src/content/router';
import { blockedReason } from '../src/ui/FolderPicker';

describe('parseRoute（2026-12-08 に確かめた URL の形）', () => {
  it('フォルダ画面とフォルダID', () => {
    expect(parseRoute('https://www.amazon.co.jp/photos/folders/MlhBofWATiSzIsMkjzwlSg')).toEqual({ kind: 'folder', folderId: 'MlhBofWATiSzIsMkjzwlSg' });
    expect(parseRoute('https://www.amazon.co.jp/photos/folders')).toEqual({ kind: 'folder', folderId: null });
    expect(parseRoute('https://www.amazon.co.jp/photos/folders/')).toEqual({ kind: 'folder', folderId: null });
  });
  it('1枚を開いている画面では UI を出さない', () => {
    expect(parseRoute('https://www.amazon.co.jp/photos/folders/MlhBofWATiSzIsMkjzwlSg/gallery/CFXuVY3PREKOLDpqW8kkeg')).toEqual({ kind: 'other' });
    expect(parseRoute('https://www.amazon.co.jp/photos/all/gallery/EC8SlVpOTKyhdWS85PUJNQ')).toEqual({ kind: 'other' });
  });
  it('写真タブ', () => {
    expect(parseRoute('https://www.amazon.co.jp/photos/all')).toEqual({ kind: 'photos' });
    expect(parseRoute('https://www.amazon.co.jp/photos/')).toEqual({ kind: 'photos' });
  });
  it('それ以外', () => {
    expect(parseRoute('https://www.amazon.co.jp/photos/albums')).toEqual({ kind: 'other' });
    expect(parseRoute('https://www.amazon.co.jp/photos/trash')).toEqual({ kind: 'other' });
  });
});

describe('thumbnailUrl', () => {
  it('viewBox と ownerId を付ける', () => {
    const u = new URL(thumbnailUrl('id1', 240, 'OWNER'));
    expect(u.origin).toBe('https://thumbnails-photos.amazon.co.jp');
    expect(u.pathname).toBe('/v1/thumbnail/id1');
    expect(u.searchParams.get('viewBox')).toBe('240');
    expect(u.searchParams.get('ownerId')).toBe('OWNER');
  });
});

describe('移動先の制限', () => {
  const moving = new Set(['F']);
  it('自分自身・自分の下・今のフォルダは選べない', () => {
    expect(blockedReason({ id: 'F', pathIds: ['root'] }, moving, 'cur')).toMatch('自身');
    expect(blockedReason({ id: 'G', pathIds: ['root', 'F'] }, moving, 'cur')).toMatch('中');
    expect(blockedReason({ id: 'cur', pathIds: ['root'] }, moving, 'cur')).toMatch('今の');
    expect(blockedReason({ id: 'H', pathIds: ['root'] }, moving, 'cur')).toBeNull();
  });
});
