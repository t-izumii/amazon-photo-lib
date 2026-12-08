/** 処理結果の表示。「元に戻す」と「再読み込み」を付けられる */
import { useEffect } from 'preact/hooks';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastData {
  id: number;
  message: string;
  actions?: ToastAction[];
  /** ミリ秒。0 なら自動で消さない */
  duration?: number;
}

export function Toast({ toast, onDismiss }: { toast: ToastData; onDismiss: () => void }) {
  useEffect(() => {
    const d = toast.duration ?? 10_000;
    if (!d) return;
    const t = setTimeout(onDismiss, d);
    return () => clearTimeout(t);
  }, [toast.id]);

  return (
    <div class="ap-toast" role="status" aria-live="polite">
      <span>{toast.message}</span>
      {toast.actions?.map((a) => (
        <button
          type="button"
          class="ap-btn ap-btn-small"
          onClick={() => {
            onDismiss();
            a.onClick();
          }}
        >
          {a.label}
        </button>
      ))}
      <button type="button" class="ap-toast-close" onClick={onDismiss} aria-label="閉じる">×</button>
    </div>
  );
}
