import { describe, expect, it } from 'vitest';
import { baseNameOf, categoryOf, countCategories, extensionOf, findPairedIds, hasPairIn, matchesPairFilter } from '../src/core/classify';

describe('classify', () => {
  it('拡張子を小文字で取り出す', () => {
    expect(extensionOf('DSC_0001.NEF')).toBe('nef');
    expect(extensionOf('a.b.JPeG')).toBe('jpeg');
    expect(extensionOf('noext')).toBe('');
    expect(extensionOf('.hidden')).toBe('');
    expect(extensionOf('trailing.')).toBe('');
  });

  it('RAW / JPG / その他に分ける', () => {
    expect(categoryOf('a.CR3')).toBe('raw');
    expect(categoryOf('a.3fr')).toBe('raw');
    expect(categoryOf('a.IIQ')).toBe('raw');
    expect(categoryOf('a.jpg')).toBe('jpg');
    expect(categoryOf('a.JPEG')).toBe('jpg');
    expect(categoryOf('a.heic')).toBe('other');
    expect(categoryOf('a.mp4')).toBe('other');
    expect(categoryOf('noext')).toBe('other');
  });

  it('拡張子を除いた名前は大文字小文字を区別しない', () => {
    expect(baseNameOf('IMG_1.NEF')).toBe(baseNameOf('img_1.jpg'));
    expect(baseNameOf('a.b.c')).toBe('a.b');
  });

  it('同じ名前の RAW と JPG をペアにする', () => {
    const items = [
      { id: '1', name: 'DSC_1.NEF' },
      { id: '2', name: 'dsc_1.JPG' },
      { id: '3', name: 'DSC_2.NEF' },
      { id: '4', name: 'DSC_3.jpg' },
      { id: '5', name: 'DSC_1.heic' },
    ];
    expect([...findPairedIds(items)].sort()).toEqual(['1', '2']);
  });

  it('索引を使ったペア判定', () => {
    const raw = new Set(['a']);
    const jpg = new Set(['b']);
    expect(hasPairIn('A.jpg', raw, jpg)).toBe(true);
    expect(hasPairIn('B.nef', raw, jpg)).toBe(true);
    expect(hasPairIn('c.jpg', raw, jpg)).toBe(false);
    expect(hasPairIn('a.png', raw, jpg)).toBe(false);
    expect(matchesPairFilter(true, 'single')).toBe(false);
    expect(matchesPairFilter(false, 'single')).toBe(true);
    expect(matchesPairFilter(false, 'all')).toBe(true);
  });

  it('件数を数える', () => {
    expect(countCategories([{ name: 'a.nef' }, { name: 'b.jpg' }, { name: 'c.png' }, { name: 'd.dng' }])).toEqual({ raw: 2, jpg: 1, other: 1 });
  });
});
