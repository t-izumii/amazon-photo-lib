/** 「すべて / RAW / JPG」の切り替えと件数。フォルダ画面と写真タブで共通 */
import type { FilterMode, PairFilter } from '../core/classify';

export interface FilterCounts {
  raw?: number;
  jpg?: number;
  other?: number;
}

interface Props {
  mode: FilterMode;
  onMode: (m: FilterMode) => void;
  counts: FilterCounts;
  /** ペアの絞り込み。undefined なら出さない */
  pair?: {
    value: PairFilter;
    onChange: (p: PairFilter) => void;
    /** 写真タブで索引がまだないとき：作るボタンを出す */
    needsIndex?: boolean;
    onBuildIndex?: () => void;
    indexStatus?: string;
  };
}

const MODES: Array<{ value: FilterMode; label: string }> = [
  { value: 'all', label: 'すべて' },
  { value: 'raw', label: 'RAW' },
  { value: 'jpg', label: 'JPG' },
];

const PAIRS: Array<{ value: PairFilter; label: string }> = [
  { value: 'all', label: 'すべて' },
  { value: 'paired', label: 'ペアあり' },
  { value: 'single', label: '単独' },
];

function fmt(n: number | undefined): string {
  return n === undefined ? '—' : n.toLocaleString('ja-JP');
}

export function FilterBar({ mode, onMode, counts, pair }: Props) {
  return (
    <div class="ap-filterbar">
      <div class="ap-seg" role="radiogroup" aria-label="種類で絞り込む">
        {MODES.map((m) => (
          <button
            type="button"
            role="radio"
            aria-checked={mode === m.value}
            class={`ap-seg-btn ${mode === m.value ? 'is-on' : ''}`}
            onClick={() => onMode(m.value)}
          >
            {m.label}
          </button>
        ))}
      </div>
      {(counts.raw !== undefined || counts.jpg !== undefined) && (
        <span class="ap-counts" aria-live="polite">
          RAW {fmt(counts.raw)} / JPG {fmt(counts.jpg)}
          {counts.other !== undefined && <> / その他 {fmt(counts.other)}</>}
        </span>
      )}
      {pair && mode !== 'all' && (
        pair.needsIndex ? (
          <span class="ap-pair-index">
            <button type="button" class="ap-btn ap-btn-small" onClick={pair.onBuildIndex} disabled={!!pair.indexStatus}>
              ペアで絞り込む（索引を作る）
            </button>
            {pair.indexStatus && <span class="ap-muted">{pair.indexStatus}</span>}
          </span>
        ) : (
          <div class="ap-seg ap-seg-small" role="radiogroup" aria-label="ペアで絞り込む">
            {PAIRS.map((p) => (
              <button
                type="button"
                role="radio"
                aria-checked={pair.value === p.value}
                class={`ap-seg-btn ${pair.value === p.value ? 'is-on' : ''}`}
                onClick={() => pair.onChange(p.value)}
              >
                {p.label}
              </button>
            ))}
          </div>
        )
      )}
    </div>
  );
}
