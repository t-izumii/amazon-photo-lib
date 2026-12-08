/** 全画面プレビュー。← → で前後、Esc で閉じる、Delete で表示中の1枚を削除（確認あり） */
import { useEffect, useRef } from 'preact/hooks';
import type { DriveNode } from '../api/types';
import { cameraOf, formatBytes, formatDateTime, nodeExtension, sizeOf, takenDateOf } from '../core/format';
import { ThumbImage } from './Thumb';

interface Props {
  nodes: DriveNode[];
  index: number;
  ownerId?: string;
  onIndex: (i: number) => void;
  onClose: () => void;
  onOpenOriginal: (node: DriveNode) => void;
  onDelete?: (node: DriveNode) => void;
  /** 確認ダイアログなどが上に出ているときはキーを受けない */
  suspended?: boolean;
}

const LIGHTBOX_SIZE = 1600;

export function Lightbox({ nodes, index, ownerId, onIndex, onClose, onOpenOriginal, onDelete, suspended }: Props) {
  const node = nodes[index];
  const rootRef = useRef<HTMLDivElement>(null);
  const prev = () => index > 0 && onIndex(index - 1);
  const next = () => index < nodes.length - 1 && onIndex(index + 1);

  useEffect(() => {
    rootRef.current?.focus();
  }, []);

  useEffect(() => {
    if (suspended) rootRef.current?.blur();
    else rootRef.current?.focus();
  }, [suspended]);

  // 表示中の1枚が消えたら（削除など）閉じる
  useEffect(() => {
    if (!node) onClose();
  }, [node]);

  if (!node) return null;

  const onKeyDown = (e: KeyboardEvent) => {
    if (suspended) return;
    if (e.key === 'ArrowLeft') prev();
    else if (e.key === 'ArrowRight') next();
    else if (e.key === 'Escape') onClose();
    else if ((e.key === 'Delete' || e.key === 'Backspace') && onDelete) onDelete(node);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const camera = cameraOf(node);
  return (
    <div class="ap-lightbox" role="dialog" aria-modal="true" aria-label={`プレビュー: ${node.name}`} tabIndex={-1} ref={rootRef} onKeyDown={onKeyDown}>
      <div class="ap-lightbox-stage" onClick={(e) => e.target === e.currentTarget && onClose()}>
        <ThumbImage key={node.id} node={node} size={LIGHTBOX_SIZE} ownerId={ownerId} loadEnabled priority className="is-contain" />
        {/* 前後を先読み（非表示） */}
        <div hidden>
          {nodes[index + 1] && <ThumbImage node={nodes[index + 1]} size={LIGHTBOX_SIZE} ownerId={ownerId} loadEnabled />}
          {nodes[index - 1] && <ThumbImage node={nodes[index - 1]} size={LIGHTBOX_SIZE} ownerId={ownerId} loadEnabled />}
        </div>
      </div>
      <button type="button" class="ap-lb-nav ap-lb-prev" onClick={prev} disabled={index === 0} aria-label="前へ">‹</button>
      <button type="button" class="ap-lb-nav ap-lb-next" onClick={next} disabled={index >= nodes.length - 1} aria-label="次へ">›</button>
      <div class="ap-lightbox-info">
        <dl>
          <div><dt>ファイル名</dt><dd>{node.name}</dd></div>
          <div><dt>拡張子</dt><dd>{nodeExtension(node).toUpperCase() || '—'}</dd></div>
          <div><dt>撮影日</dt><dd>{formatDateTime(takenDateOf(node))}</dd></div>
          <div><dt>サイズ</dt><dd>{formatBytes(sizeOf(node))}</dd></div>
          {camera && <div><dt>カメラ</dt><dd>{camera}</dd></div>}
        </dl>
        <span class="ap-lb-count">{index + 1} / {nodes.length}</span>
        <div class="ap-lightbox-actions">
          <button type="button" class="ap-btn" onClick={() => onOpenOriginal(node)}>元の画面で開く</button>
          {onDelete && <button type="button" class="ap-btn ap-btn-danger" onClick={() => onDelete(node)}>削除</button>}
          <button type="button" class="ap-btn" onClick={onClose} aria-label="閉じる">閉じる（Esc）</button>
        </div>
      </div>
    </div>
  );
}
