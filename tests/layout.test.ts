import { describe, expect, it } from 'vitest';
import { buildJustifiedRows, groupByMonth, MAX_ASPECT, parseDate, rowOffsets, verticalNeighbor, visibleRange } from '../src/core/layout';

describe('layout', () => {
  it('見出し行と写真の行を作り、空のセクションは飛ばす', () => {
    const rows = buildJustifiedRows(
      [
        { key: 'a', label: 'A', items: [1, 1, 1, 1, 1] },
        { key: 'b', label: 'B', items: [] },
        { key: 'c', items: [1] },
      ],
      500,
      240,
      (a) => a,
      6,
    );
    // 正方形 240 は1行に2枚まで（2*240+6=486、3枚目で 732 > 500）
    expect(rows.map((r) => r.kind)).toEqual(['header', 'items', 'items', 'items', 'items']);
    const last = rows[rows.length - 1];
    expect(last.kind === 'items' && last.firstIndex).toBe(5);
  });

  it('1,000枚でも見える範囲の行だけ返す', () => {
    const items = Array.from({ length: 1000 }, () => 1);
    // 幅 1194・目安 240 の正方形は1行5枚（高さ 234）になる
    const rows = buildJustifiedRows([{ key: 'x', items }], 1194, 240, (a) => a, 6);
    expect(rows.length).toBe(200);
    const offsets = rowOffsets(rows, 240, 6, 40);
    const rowH = (rows[0] as { height: number }).height + 6;
    const [s, e] = visibleRange(offsets, rowH * 50, 800, 2);
    expect(s).toBe(48);
    expect(e - s).toBeLessThan(10);
  });

  it('月ごとに分ける', () => {
    const secs = groupByMonth(['2024-05-02T00:00:00Z', '2024-05-01T00:00:00Z', '2024:04:30 10:00:00', undefined], (x) => x);
    expect(secs.map((s) => s.items.length)).toEqual([2, 1, 1]);
    expect(secs[2].label).toBe('撮影日なし');
    expect(parseDate('2024:04:30 10:00:00')?.getMonth()).toBe(3);
  });
});

describe('元の縦横比で並べる', () => {
  it('行を横幅いっぱいに広げ、最後の行は目安の高さのまま', () => {
    // 横長 3:2 を5枚。幅 1000、目安の高さ 240、間隔 6
    const items = [1.5, 1.5, 1.5, 1.5, 1.5];
    const rows = buildJustifiedRows([{ key: 's', items }], 1000, 240, (a) => a, 6);
    expect(rows.length).toBe(2);
    const [r1, r2] = rows;
    if (r1.kind !== 'items' || r2.kind !== 'items') throw new Error('items 行のはず');
    // 1行目: 3枚で 3*1.5*240 + 12 = 1092 > 1000 なので3枚で区切り、高さを縮める
    expect(r1.items.length).toBe(3);
    expect(r1.height).toBe(Math.floor((1000 - 12) / 4.5));
    const used = r1.widths!.reduce((a, b) => a + b, 0) + 12;
    expect(used).toBeLessThanOrEqual(1000);
    expect(used).toBeGreaterThan(995);
    // 2行目（最後）は引き伸ばさない
    expect(r2.items.length).toBe(2);
    expect(r2.height).toBe(240);
    expect(r2.widths).toEqual([360, 360]);
    expect(r2.firstIndex).toBe(3);
  });

  it('縦長と横長の幅は縦横比に比例し、極端な比率は抑える', () => {
    const rows = buildJustifiedRows([{ key: 's', items: [2 / 3, 1.5, 20] }], 5000, 200, (a) => a, 6);
    const r = rows[0];
    if (r.kind !== 'items') throw new Error('items 行のはず');
    expect(r.widths).toEqual([133, 300, MAX_ASPECT * 200]);
  });

  it('見出しごとに行を区切り、行の高さで位置を計算する', () => {
    const rows = buildJustifiedRows(
      [
        { key: 'a', label: 'A', items: [1, 1] },
        { key: 'b', label: 'B', items: [1] },
      ],
      1000,
      200,
      (a) => a,
      6,
    );
    expect(rows.map((r) => r.kind)).toEqual(['header', 'items', 'header', 'items']);
    const offsets = rowOffsets(rows, 999, 6, 40);
    expect(offsets).toEqual([0, 40, 246, 286, 492]);
  });

  it('上下キーは横位置がいちばん近い写真へ移る', () => {
    // 1行目: 横長2枚（幅 300 ずつ）、2行目: 縦長1枚と横長1枚
    const rows = [
      { kind: 'items' as const, key: '1', items: ['a', 'b'], firstIndex: 0, height: 200, widths: [300, 300] },
      { kind: 'items' as const, key: '2', items: ['c', 'd'], firstIndex: 2, height: 200, widths: [100, 300] },
    ];
    expect(verticalNeighbor(rows, 1, 1, 0, 6)).toBe(3); // b の中心 456 → d の中心 256 が近い
    expect(verticalNeighbor(rows, 2, -1, 0, 6)).toBe(0);
    expect(verticalNeighbor(rows, 0, -1, 0, 6)).toBe(0); // 上に行がない
    // フォルダカードのような正方形が並ぶ行では同じ列へ
    const sq = buildJustifiedRows([{ key: 's', items: [1, 1, 1, 1, 1, 1] }], 318, 100, (a) => a, 6);
    expect(verticalNeighbor(sq, 1, 1, 100, 6)).toBe(4);
  });
});
