/** 撮影日の年・月で絞り込む（元の画面の左の「年 / 月」と同じ条件） */
import type { DateFilter, TimeBucket } from '../api/client';

interface Props {
  value: DateFilter;
  onChange: (d: DateFilter) => void;
  /** 年・月ごとの写真の枚数（RAW / JPG に分けない全体の数） */
  buckets: TimeBucket[];
}

const fmt = (n: number) => n.toLocaleString('ja-JP');

export function DatePicker({ value, onChange, buckets }: Props) {
  const years = new Map<number, number>();
  for (const b of buckets) years.set(b.year, (years.get(b.year) ?? 0) + b.count);
  const months = buckets.filter((b) => b.year === value.year).sort((a, b) => a.month - b.month);
  const hint = '括弧の数は写真全体の枚数です（RAW / JPG に分けた数ではありません）';
  return (
    <span class="ap-datepicker" title={hint}>
      <select
        class="ap-select"
        aria-label="撮影した年"
        value={value.year ?? ''}
        onChange={(e) => {
          const y = Number((e.target as HTMLSelectElement).value);
          onChange(y ? { year: y } : {});
        }}
      >
        <option value="">すべての年</option>
        {[...years].sort((a, b) => b[0] - a[0]).map(([y, n]) => (
          <option value={y}>
            {y}年（{fmt(n)}）
          </option>
        ))}
      </select>
      <select
        class="ap-select"
        aria-label="撮影した月"
        disabled={!value.year}
        value={value.month ?? ''}
        onChange={(e) => {
          const m = Number((e.target as HTMLSelectElement).value);
          onChange({ year: value.year, month: m || undefined });
        }}
      >
        <option value="">すべての月</option>
        {months.map((b) => (
          <option value={b.month}>
            {b.month}月（{fmt(b.count)}）
          </option>
        ))}
      </select>
    </span>
  );
}
