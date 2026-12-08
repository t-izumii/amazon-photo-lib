/**
 * グリッドの配置計算（見えている行だけ描画するため）。DOM に依存しない。
 */

export interface Section<T> {
  key: string;
  /** 見出し（月など）。なければ見出し行を作らない */
  label?: string;
  items: readonly T[];
}

export type GridRow<T> =
  | { kind: 'header'; key: string; label: string; /** sections の何番目か */ section: number }
  | {
      kind: 'items';
      key: string;
      items: readonly T[];
      firstIndex: number;
      /** 行の高さ。なければ目安の高さの正方形のマス */
      height?: number;
      /** 各マスの幅。なければ行の高さと同じ */
      widths?: number[];
    };

export const THUMB_SIZES = { S: 160, M: 240, L: 360 } as const;
export type ThumbSizeKey = keyof typeof THUMB_SIZES;

export const GAP = 6;
export const HEADER_HEIGHT = 40;

/** 極端なパノラマや細長い画像で行が崩れないように、縦横比をこの範囲に収める */
export const MIN_ASPECT = 0.4;
export const MAX_ASPECT = 3;

/**
 * 元の縦横比のまま、行の高さをそろえて横幅いっぱいに並べる（切り抜かない）。
 * 目安の高さ targetHeight で並べて幅を超えたところで行を区切り、その行の高さを横幅に合わせて調整する。
 * 各セクションの最後の行は引き伸ばさず、目安の高さのまま左に寄せる。
 */
export function buildJustifiedRows<T>(
  sections: readonly Section<T>[],
  width: number,
  targetHeight: number,
  aspectOf: (item: T) => number,
  gap = GAP,
): GridRow<T>[] {
  const rows: GridRow<T>[] = [];
  const avail = Math.max(1, width);
  let index = 0;
  const clampAspect = (a: number) => (Number.isFinite(a) && a > 0 ? Math.min(MAX_ASPECT, Math.max(MIN_ASPECT, a)) : 1);
  for (const [si, sec] of sections.entries()) {
    if (sec.items.length === 0) continue;
    if (sec.label) rows.push({ kind: 'header', key: `h:${sec.key}`, label: sec.label, section: si });
    let start = 0;
    while (start < sec.items.length) {
      let sum = 0;
      let end = start;
      let full = false;
      while (end < sec.items.length) {
        sum += clampAspect(aspectOf(sec.items[end]));
        end++;
        if (sum * targetHeight + gap * (end - start - 1) >= avail) {
          full = true;
          // あふれた1枚を入れて縮めるか、外して少し広げるか、行の高さが目安に近いほうにする
          const n = end - start;
          if (n > 1) {
            const last = clampAspect(aspectOf(sec.items[end - 1]));
            const withLast = (avail - gap * (n - 1)) / sum;
            const withoutLast = (avail - gap * (n - 2)) / (sum - last);
            if (Math.abs(withoutLast - targetHeight) < Math.abs(withLast - targetHeight)) {
              end--;
              sum -= last;
            }
          }
          break;
        }
      }
      const items = sec.items.slice(start, end);
      const aspects = items.map((it) => clampAspect(aspectOf(it)));
      const height = full ? Math.max(1, (avail - gap * (items.length - 1)) / sum) : targetHeight;
      const widths = aspects.map((a) => Math.max(1, Math.floor(a * height)));
      rows.push({ kind: 'items', key: `j:${sec.key}:${start}`, items, firstIndex: index, height: Math.floor(height), widths });
      index += items.length;
      start = end;
    }
  }
  return rows;
}

/**
 * 上下の矢印キーで移る先。隣の写真の行のうち、横位置がいちばん近いものを選ぶ。
 * 該当する行がなければ今の位置のまま。
 */
export function verticalNeighbor(rows: readonly GridRow<unknown>[], index: number, dir: 1 | -1, tile: number, gap = GAP): number {
  const itemRows = rows.filter((r): r is Extract<GridRow<unknown>, { kind: 'items' }> => r.kind === 'items');
  const cur = itemRows.findIndex((r) => index >= r.firstIndex && index < r.firstIndex + r.items.length);
  if (cur < 0) return index;
  const target = itemRows[cur + dir];
  if (!target) return index;
  const centers = (r: (typeof itemRows)[number]) => {
    let x = 0;
    return r.items.map((_, i) => {
      const w = r.widths?.[i] ?? tile;
      const c = x + w / 2;
      x += w + gap;
      return c;
    });
  };
  const x = centers(itemRows[cur])[index - itemRows[cur].firstIndex];
  const cs = centers(target);
  let best = 0;
  for (let i = 1; i < cs.length; i++) if (Math.abs(cs[i] - x) < Math.abs(cs[best] - x)) best = i;
  return target.firstIndex + best;
}

/** 各行の上端の位置。最後の要素は全体の高さ */
export function rowOffsets(rows: readonly GridRow<unknown>[], tile: number, gap = GAP, headerHeight = HEADER_HEIGHT): number[] {
  const out = new Array<number>(rows.length + 1);
  let y = 0;
  for (let i = 0; i < rows.length; i++) {
    out[i] = y;
    const row = rows[i];
    y += row.kind === 'header' ? headerHeight : (row.height ?? tile) + gap;
  }
  out[rows.length] = y;
  return out;
}

/** 表示範囲にかかる行の [start, end)。overscan 行ぶん前後に広げる */
export function visibleRange(offsets: readonly number[], scrollTop: number, viewport: number, overscan = 2): [number, number] {
  const n = offsets.length - 1;
  if (n <= 0) return [0, 0];
  const first = upperBound(offsets, scrollTop) - 1;
  const last = upperBound(offsets, scrollTop + viewport) - 1;
  return [Math.max(0, first - overscan), Math.min(n, last + 1 + overscan)];
}

/** offsets の中で value より大きい最初の位置 */
function upperBound(offsets: readonly number[], value: number): number {
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid] <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** 撮影日の月ごとに分ける（入力は新しい順に並んでいる前提） */
export function groupByMonth<T>(items: readonly T[], dateOf: (t: T) => string | undefined): Section<T>[] {
  const sections: Section<T>[] = [];
  let cur: { key: string; label: string; items: T[] } | null = null;
  for (const it of items) {
    const d = parseDate(dateOf(it));
    const key = d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : 'unknown';
    if (!cur || cur.key !== key) {
      cur = { key, label: d ? `${d.getFullYear()}年${d.getMonth() + 1}月` : '撮影日なし', items: [] };
      sections.push(cur);
    }
    cur.items.push(it);
  }
  return sections;
}

/** 撮影日の日ごとに分ける（入力は新しい順に並んでいる前提）。元の画面の写真タブと同じ単位 */
export function groupByDay<T>(items: readonly T[], dateOf: (t: T) => string | undefined): Section<T>[] {
  const sections: Section<T>[] = [];
  let cur: { key: string; label: string; items: T[] } | null = null;
  for (const it of items) {
    const d = parseDate(dateOf(it));
    const key = d ? `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}` : 'unknown';
    if (!cur || cur.key !== key) {
      cur = { key, label: d ? `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日` : '撮影日なし', items: [] };
      sections.push(cur);
    }
    cur.items.push(it);
  }
  return sections;
}

export function parseDate(s: string | undefined): Date | null {
  if (!s) return null;
  // EXIF 形式（2024:05:01 12:00:00）にも対応
  const normalized = /^\d{4}:\d{2}:\d{2}/.test(s) ? s.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3').replace(' ', 'T') : s;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}
