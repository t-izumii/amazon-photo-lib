/** 選択中に画面下に出す操作バー */
interface Props {
  count: number;
  /** アルバム作成画面では出さない */
  onDelete?: () => void;
  /** アルバムの選択モードだけ（「アルバムを作成…」「「名前」に追加…」） */
  albumAction?: { label: string; onClick: () => void };
  /** フォルダ画面だけ */
  onMove?: () => void;
  onClear: () => void;
  onSelectAll: () => void;
  /** 「RAWとペアのJPGだけ選択」 */
  onSelectPairedJpg?: () => void;
}

export function SelectionBar({ count, onDelete, albumAction, onMove, onClear, onSelectAll, onSelectPairedJpg }: Props) {
  return (
    <div class="ap-selbar" role="toolbar" aria-label="選択中の操作">
      <span class="ap-selbar-count" aria-live="polite">{count.toLocaleString('ja-JP')} 件を選択中</span>
      <button type="button" class="ap-btn" onClick={onSelectAll}>表示中をすべて選択</button>
      {onSelectPairedJpg && (
        <button type="button" class="ap-btn" onClick={onSelectPairedJpg} title="同じ名前の RAW がある JPG だけを選びます（RAW を残して JPG を整理する用）">
          RAWとペアのJPGだけ選択
        </button>
      )}
      <span class="ap-spacer" />
      {onMove && <button type="button" class="ap-btn" onClick={onMove} disabled={count === 0}>移動…</button>}
      {albumAction && <button type="button" class="ap-btn ap-btn-primary" onClick={albumAction.onClick} disabled={count === 0}>{albumAction.label}</button>}
      {onDelete && <button type="button" class="ap-btn ap-btn-danger" onClick={onDelete} disabled={count === 0}>ゴミ箱へ移動…</button>}
      <button type="button" class="ap-btn" onClick={onClear}>選択解除</button>
    </div>
  );
}
