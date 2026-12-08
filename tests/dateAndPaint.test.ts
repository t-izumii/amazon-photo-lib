import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deps, getTimeBuckets, resetClientState, searchByCategory, withDateFilter } from '../src/api/client';
import { buildJustifiedRows, groupByDay } from '../src/core/layout';
import { emptySelection, paintRange, toggleMany, type SelectionState } from '../src/core/selection';

function mockFetch(handler: (u: URL) => unknown) {
  const calls: URL[] = [];
  deps.fetch = vi.fn(async (input: string) => {
    const u = new URL(input);
    calls.push(u);
    return new Response(JSON.stringify(handler(u)), { status: 200 });
  }) as typeof deps.fetch;
  return calls;
}

beforeEach(() => resetClientState());

describe('年・月の絞り込み', () => {
  it('年だけ、年と月の条件を後ろに足す。年がなければ何もしない', () => {
    expect(withDateFilter('type:(PHOTOS)', {})).toBe('type:(PHOTOS)');
    expect(withDateFilter('type:(PHOTOS)', { year: 2025 })).toBe('type:(PHOTOS) AND timeYear:(2025)');
    expect(withDateFilter('type:(PHOTOS)', { year: 2025, month: 10 })).toBe('type:(PHOTOS) AND timeYear:(2025) AND timeMonth:(10)');
    expect(withDateFilter('type:(PHOTOS)', { month: 10 })).toBe('type:(PHOTOS)');
  });

  it('手元で絞り込む方式でも、写真の検索に年・月の条件と日本時間を付けて送る', async () => {
    resetClientState(false);
    const calls = mockFetch(() => ({ count: 0, data: [] }));
    await searchByCategory('raw', undefined, undefined, { year: 2024, month: 8 });
    expect(calls[0].searchParams.get('filters')).toBe('type:(PHOTOS) AND timeYear:(2024) AND timeMonth:(8)');
    expect(calls[0].searchParams.get('timeZone')).toBe('Asia/Tokyo');
  });

  it('サーバーで拡張子を絞れる方式では、拡張子の条件の後ろに年・月を足す', async () => {
    resetClientState(null);
    const calls = mockFetch(() => ({ count: 0, data: [] }));
    await searchByCategory('raw', undefined, undefined, { year: 2024 });
    const f = calls[0].searchParams.get('filters')!;
    expect(f).toContain('extension:(');
    expect(f).toMatch(/AND timeYear:\(2024\)$/);
  });

  it('年・月ごとの件数を新しい順に返し、撮影日なし（1000年）は除く', async () => {
    const calls = mockFetch(() => ({
      count: 10,
      data: [],
      aggregations: { time: [{ match: '1000-01', count: 8 }, { match: '2024-07', count: 3 }, { match: '2025-10', count: 5 }, { match: 'x', count: 1 }] },
    }));
    expect(await getTimeBuckets()).toEqual([
      { year: 2025, month: 10, count: 5 },
      { year: 2024, month: 7, count: 3 },
    ]);
    expect(calls[0].searchParams.get('groupByForTime')).toBe('month');
    expect(calls[0].searchParams.get('limit')).toBe('1');
  });

  it('件数の形が違えば警告して空を返す', async () => {
    mockFetch(() => ({ count: 1, data: [] }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await getTimeBuckets()).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe('日ごとのまとまり', () => {
  const at = (s: string) => ({ d: s });
  it('撮影日の日ごとに分け、見出しは「YYYY年M月D日」', () => {
    const secs = groupByDay([at('2025-11-29T10:00:00'), at('2025-11-29T08:00:00'), at('2025-11-28T23:00:00'), { d: undefined }], (x) => x.d);
    expect(secs.map((s) => [s.label, s.items.length])).toEqual([
      ['2025年11月29日', 2],
      ['2025年11月28日', 1],
      ['撮影日なし', 1],
    ]);
  });

  it('見出し行にセクションの番号を持たせる（空のセクションを飛ばしてもずれない）', () => {
    const rows = buildJustifiedRows(
      [
        { key: 'a', label: 'A', items: [1] },
        { key: 'b', label: 'B', items: [] },
        { key: 'c', label: 'C', items: [1] },
      ],
      500,
      100,
      () => 1,
    );
    expect(rows.filter((r) => r.kind === 'header').map((r) => (r.kind === 'header' ? r.section : -1))).toEqual([0, 2]);
  });
});

describe('まとめて選ぶ', () => {
  it('見出しのチェック：一部だけ選ばれていれば全部選び、全部選ばれていれば外す', () => {
    let s: SelectionState = { ids: new Set(['a', 'x']), anchor: 'x' };
    s = toggleMany(s, ['a', 'b']);
    expect([...s.ids].sort()).toEqual(['a', 'b', 'x']);
    s = toggleMany(s, ['a', 'b']);
    expect([...s.ids]).toEqual(['x']);
    expect(toggleMany(emptySelection, [])).toBe(emptySelection);
  });

  it('ドラッグ：起点から今の位置までを足し、戻せば元の選択に戻る（逆方向も）', () => {
    const order = ['a', 'b', 'c', 'd', 'e'];
    const base = new Set(['e']);
    expect([...paintRange(base, order, 1, 3, true)].sort()).toEqual(['b', 'c', 'd', 'e']);
    expect([...paintRange(base, order, 3, 1, true)].sort()).toEqual(['b', 'c', 'd', 'e']);
    expect([...paintRange(base, order, 1, 1, true)].sort()).toEqual(['b', 'e']);
    expect(base.size).toBe(1);
  });

  it('ドラッグ：選択済みのマスから始めたら範囲を外す', () => {
    const order = ['a', 'b', 'c', 'd'];
    expect([...paintRange(new Set(order), order, 2, 0, false)]).toEqual(['d']);
  });
});
