/** まとめて処理するときの進捗と、終わったあとの失敗・スキップの一覧 */
import { useEffect, useRef } from 'preact/hooks';
import type { BatchProgress, BatchResult } from '../api/mutations';
import { trapTab } from './ConfirmDialog';

interface Props {
  title: string;
  progress: BatchProgress;
  result: BatchResult | null;
  onAbort: () => void;
  onClose: () => void;
}

export function ProgressDialog({ title, progress, result, onAbort, onClose }: Props) {
  const btnRef = useRef<HTMLButtonElement>(null);
  // 中断ボタン → 閉じるボタンと切り替わったときだけフォーカスを移す
  useEffect(() => btnRef.current?.focus(), [!!result]);
  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <div class="ap-modal-backdrop">
      <div class="ap-modal" role="dialog" aria-modal="true" aria-label={title} onKeyDown={(e) => { e.stopPropagation(); trapTab(e); }}>
        <h2 class="ap-modal-title">{title}</h2>
        <div class="ap-modal-body">
          <div class="ap-progress" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
            <div class="ap-progress-bar" style={{ width: `${pct}%` }} />
          </div>
          <p>{progress.done} / {progress.total} 件</p>
          {result && (
            <>
              <p>
                成功 {result.succeeded.length} 件
                {result.skipped.length > 0 && ` / スキップ ${result.skipped.length} 件`}
                {result.failed.length > 0 && ` / 失敗 ${result.failed.length} 件`}
                {result.aborted && '（中断しました）'}
              </p>
              {(result.failed.length > 0 || result.skipped.length > 0) && (
                <ul class="ap-result-list">
                  {result.skipped.map((s) => <li key={s.target.id}>スキップ：{s.target.name}（{s.reason}）</li>)}
                  {result.failed.map((f) => <li key={f.target.id} class="is-error">失敗：{f.target.name}（{f.message}）</li>)}
                </ul>
              )}
            </>
          )}
        </div>
        <div class="ap-modal-actions">
          {result ? (
            <button type="button" class="ap-btn ap-btn-primary" onClick={onClose} ref={btnRef}>閉じる</button>
          ) : (
            <button type="button" class="ap-btn" onClick={onAbort} ref={btnRef}>中断</button>
          )}
        </div>
      </div>
    </div>
  );
}
