/** 元の画面のヘッダーの下に出すツールバーと、グリッドを重ねる領域 */
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { ThumbSizeKey } from '../core/layout';

export const TOOLBAR_HEIGHT = 44;

export function useHeaderBottom(measure: () => number): number {
  const [top, setTop] = useState(() => measure());
  useEffect(() => {
    const update = () => setTop(measure());
    window.addEventListener('resize', update);
    // 元の画面が後から描画されることがあるので、少しのあいだ測り直す
    const timers = [300, 1000, 2500].map((ms) => setTimeout(update, ms));
    return () => {
      window.removeEventListener('resize', update);
      timers.forEach(clearTimeout);
    };
  }, []);
  return top;
}

export function Shell({ top, toolbar, overlay }: { top: number; toolbar: ComponentChildren; overlay?: ComponentChildren }) {
  return (
    <>
      <div class={`ap-toolbar ${overlay ? 'is-overlay' : ''}`} style={{ top: `${top}px` }}>
        {toolbar}
      </div>
      {overlay && (
        <div class="ap-overlay" style={{ top: `${top + TOOLBAR_HEIGHT}px` }}>
          {overlay}
        </div>
      )}
    </>
  );
}

export function SizePicker({ value, onChange }: { value: ThumbSizeKey; onChange: (v: ThumbSizeKey) => void }) {
  return (
    <div class="ap-seg ap-seg-small" role="radiogroup" aria-label="サムネイルの大きさ">
      {(['S', 'M', 'L'] as const).map((k) => (
        <button type="button" role="radio" aria-checked={value === k} class={`ap-seg-btn ${value === k ? 'is-on' : ''}`} onClick={() => onChange(k)}>
          {k}
        </button>
      ))}
    </div>
  );
}
