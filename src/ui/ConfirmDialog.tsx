/** 削除と移動の確認（件数、内訳、合計サイズ）。決定したときだけ書き込みが走る */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { DriveNode } from '../api/types';
import { isFolder } from '../api/types';
import { formatBytes, nodeCategory, sizeOf } from '../core/format';

export interface TargetSummary {
  total: number;
  raw: number;
  jpg: number;
  other: number;
  folders: number;
  bytes: number;
}

export function summarize(nodes: readonly DriveNode[]): TargetSummary {
  const s: TargetSummary = { total: nodes.length, raw: 0, jpg: 0, other: 0, folders: 0, bytes: 0 };
  for (const n of nodes) {
    if (isFolder(n)) s.folders++;
    else {
      s[nodeCategory(n)]++;
      s.bytes += sizeOf(n);
    }
  }
  return s;
}

export function SummaryList({ s, folderContents }: { s: TargetSummary; folderContents?: number | 'loading' | 'error' }) {
  const parts = [
    s.raw && `RAW ${s.raw}`,
    s.jpg && `JPG ${s.jpg}`,
    s.other && `その他 ${s.other}`,
    s.folders && `フォルダ ${s.folders}`,
  ].filter(Boolean);
  return (
    <dl class="ap-summary">
      <div><dt>件数</dt><dd>{s.total.toLocaleString('ja-JP')} 件</dd></div>
      <div><dt>内訳</dt><dd>{parts.join(' / ') || '—'}</dd></div>
      <div><dt>合計サイズ</dt><dd>{formatBytes(s.bytes)}{s.folders > 0 && '（フォルダの中身を除く）'}</dd></div>
      {s.folders > 0 && (
        <div>
          <dt>フォルダの中身</dt>
          <dd>
            {folderContents === 'loading' && '数えています…'}
            {folderContents === 'error' && '数えられませんでした'}
            {typeof folderContents === 'number' && `直下に ${folderContents.toLocaleString('ja-JP')} 件（これらもまとめて移ります）`}
          </dd>
        </div>
      )}
    </dl>
  );
}

interface Props {
  title: string;
  children: ComponentChildren;
  confirmLabel: string;
  danger?: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ title, children, confirmLabel, danger, confirmDisabled, onConfirm, onCancel }: Props) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // 誤操作を避けるため、最初はキャンセルにフォーカス
    cancelRef.current?.focus();
  }, []);
  return (
    <div class="ap-modal-backdrop" onClick={(e) => e.target === e.currentTarget && onCancel()}>
      <div
        class="ap-modal"
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onCancel();
          trapTab(e);
        }}
      >
        <h2 class="ap-modal-title">{title}</h2>
        <div class="ap-modal-body">{children}</div>
        <div class="ap-modal-actions">
          <button type="button" class="ap-btn" ref={cancelRef} onClick={onCancel}>キャンセル</button>
          <button type="button" class={`ap-btn ${danger ? 'ap-btn-danger' : 'ap-btn-primary'}`} onClick={(e) => {
              // 本番では、ページ側のスクリプトが作ったクリックでは書き込みを始めない
              if (import.meta.env.PROD && !e.isTrusted) return;
              onConfirm();
            }} disabled={confirmDisabled}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/** モーダル内で Tab を回す */
export function trapTab(e: KeyboardEvent): void {
  if (e.key !== 'Tab') return;
  const root = e.currentTarget as HTMLElement;
  const items = [...root.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [tabindex="0"]')];
  if (items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  const active = (root.getRootNode() as ShadowRoot | Document).activeElement;
  if (e.shiftKey && active === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}
