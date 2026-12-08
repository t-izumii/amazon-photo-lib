/**
 * サムネイルURLの組み立てと読み込み。
 * <img> で読むので Cookie はブラウザがそのまま付ける。拡張側では読まない。
 * 同時6件までに絞るため、先に Image オブジェクトで読み込んでから表示側の <img> に渡す
 * （2回目はブラウザのキャッシュから出る）。
 */
import { THUMBNAIL } from './endpoints';
import { Limiter } from './limiter';

export const thumbLimiter = new Limiter(6);

export function thumbnailUrl(id: string, size: number, ownerId?: string): string {
  const url = new URL(THUMBNAIL.path(id), THUMBNAIL.origin);
  url.searchParams.set(THUMBNAIL.sizeParam, String(Math.round(size)));
  if (ownerId) url.searchParams.set(THUMBNAIL.ownerParam, ownerId);
  return url.toString();
}

/** サイズは段階に丸めてキャッシュを効かせる */
export function snapSize(px: number): number {
  const steps = [160, 240, 360, 480, 800, 1600, 2400];
  const want = px * (globalThis.devicePixelRatio || 1);
  return steps.find((s) => s >= want) ?? steps[steps.length - 1];
}

interface CacheEntry {
  ok: boolean;
  at: number;
}

const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<boolean>>();
const MAX_CACHE = 5000;

/** テスト用に差し替えられる */
export const thumbDeps = {
  now: () => Date.now(),
  loadImage: (url: string, signal?: AbortSignal): Promise<boolean> =>
    new Promise((resolve) => {
      const img = new Image();
      img.decoding = 'async';
      const done = (ok: boolean) => {
        img.onload = img.onerror = null;
        signal?.removeEventListener('abort', onAbort);
        resolve(ok);
      };
      const onAbort = () => {
        img.src = '';
        done(false);
      };
      img.onload = () => done(true);
      img.onerror = () => done(false);
      signal?.addEventListener('abort', onAbort);
      img.src = url;
    }),
};

export function cachedState(url: string): boolean | undefined {
  const hit = cache.get(url);
  if (!hit) return undefined;
  if (thumbDeps.now() - hit.at > THUMBNAIL.cacheTtlMs) {
    cache.delete(url);
    return undefined;
  }
  return hit.ok;
}

/**
 * 画像を読み込む。読めたら true、失敗（RAW のサムネイルがない等）なら false。
 * priority を付けると待ち行列の先頭に入る（ライトボックス用）。
 */
export function loadThumbnail(url: string, opts: { signal?: AbortSignal; priority?: boolean } = {}): Promise<boolean> {
  const hit = cachedState(url);
  if (hit !== undefined) return Promise.resolve(hit);
  const running = inflight.get(url);
  if (running) return running;

  const task = async () => {
    if (opts.signal?.aborted) return false;
    return thumbDeps.loadImage(url, opts.signal);
  };
  const p = (opts.priority ? thumbLimiter.runFirst(task) : thumbLimiter.run(task))
    .then((ok) => {
      // 中断されたものは覚えない
      if (!opts.signal?.aborted) remember(url, ok);
      return ok;
    })
    .finally(() => inflight.delete(url));
  inflight.set(url, p);
  return p;
}

function remember(url: string, ok: boolean): void {
  if (cache.size >= MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(url, { ok, at: thumbDeps.now() });
}

export function clearThumbnailCache(): void {
  cache.clear();
  inflight.clear();
}
