import { useEffect, useRef, useState } from 'preact/hooks';
import { loadThumbnail, snapSize, thumbnailUrl, cachedState } from '../api/thumbnail';
import type { DriveNode } from '../api/types';
import { isVideoNode, nodeCategory, nodeExtension } from '../core/format';

interface Props {
  node: DriveNode;
  size: number;
  ownerId?: string;
  /** スクロールが止まっているときだけ読み込む */
  loadEnabled: boolean;
  priority?: boolean;
  className?: string;
}

/** サムネイル画像。画面外は読まない（IntersectionObserver）。読めなければ拡張子を出す */
export function ThumbImage({ node, size, ownerId, loadEnabled, priority, className }: Props) {
  const url = thumbnailUrl(node.id, snapSize(size), ownerId);
  const [state, setState] = useState<'idle' | 'ok' | 'error'>(() => {
    const c = cachedState(url);
    return c === undefined ? 'idle' : c ? 'ok' : 'error';
  });
  const [visible, setVisible] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const c = cachedState(url);
    setState(c === undefined ? 'idle' : c ? 'ok' : 'error');
  }, [url]);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver((entries) => setVisible(entries.some((e) => e.isIntersecting)), { rootMargin: '100px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (state !== 'idle' || !visible || !loadEnabled) return;
    const ctrl = new AbortController();
    loadThumbnail(url, { signal: ctrl.signal, priority }).then((ok) => {
      if (!ctrl.signal.aborted) setState(ok ? 'ok' : 'error');
    });
    return () => ctrl.abort();
  }, [state, visible, loadEnabled, url, priority]);

  return (
    <div ref={ref} class={`ap-thumb-img ${className ?? ''}`}>
      {state === 'ok' ? (
        <img src={url} alt={node.name} draggable={false} />
      ) : (
        <div class={`ap-thumb-placeholder ${state === 'error' ? 'is-error' : ''}`} aria-label={node.name} role="img">
          {state === 'error' ? nodeExtension(node).toUpperCase() || '?' : ''}
        </div>
      )}
      {isVideoNode(node) && <span class="ap-video-mark" aria-hidden="true">▶</span>}
    </div>
  );
}

export function CategoryBadge({ node, paired }: { node: DriveNode; paired: boolean }) {
  const cat = nodeCategory(node);
  const label = cat === 'raw' ? 'RAW' : cat === 'jpg' ? 'JPG' : nodeExtension(node).toUpperCase() || 'その他';
  return (
    <span class="ap-badges">
      <span class={`ap-badge ap-badge-${cat}`}>{label}</span>
      {paired && (
        <span class="ap-badge ap-badge-pair" title="同じ名前の RAW と JPG があります">
          ⇄
        </span>
      )}
    </span>
  );
}
