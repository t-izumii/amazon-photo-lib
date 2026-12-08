import { describe, expect, it } from 'vitest';
import { emptySelection, handleClick, retain, selectAll, selectJpgsWithRaw, toggle } from '../src/core/selection';

const order = ['a', 'b', 'c', 'd', 'e'];

describe('selection', () => {
  it('クリックで切り替える', () => {
    let s = toggle(emptySelection, 'a');
    expect([...s.ids]).toEqual(['a']);
    s = toggle(s, 'a');
    expect(s.ids.size).toBe(0);
  });

  it('Shift+クリックで範囲選択する（逆方向も）', () => {
    let s = handleClick(emptySelection, 'b', false, order);
    s = handleClick(s, 'd', true, order);
    expect([...s.ids].sort()).toEqual(['b', 'c', 'd']);
    let t = handleClick(emptySelection, 'e', false, order);
    t = handleClick(t, 'c', true, order);
    expect([...t.ids].sort()).toEqual(['c', 'd', 'e']);
  });

  it('起点がないときの Shift+クリックは普通の切り替え', () => {
    const s = handleClick(emptySelection, 'c', true, order);
    expect([...s.ids]).toEqual(['c']);
  });

  it('表示中をすべて選ぶ・消えたものを外す', () => {
    const s = selectAll(['a', 'b', 'c']);
    expect(s.ids.size).toBe(3);
    const r = retain(s, new Set(['a', 'c']));
    expect([...r.ids].sort()).toEqual(['a', 'c']);
    expect(retain(r, new Set(['a', 'c']))).toBe(r);
  });

  it('RAW とペアの JPG だけを選ぶ', () => {
    const items = [
      { id: '1', name: 'x.NEF' },
      { id: '2', name: 'X.jpg' },
      { id: '3', name: 'y.jpg' },
      { id: '4', name: 'z.cr3' },
    ];
    expect([...selectJpgsWithRaw(items).ids]).toEqual(['2']);
    expect([...selectJpgsWithRaw(items, new Set(['y'])).ids]).toEqual(['3']);
  });
});
