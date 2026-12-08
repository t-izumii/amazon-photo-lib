/**
 * 内部APIの読み取り系ラッパー。書き込みも同じ request() を通す（同時2件の制限とリトライを共有するため）。
 */
import { categoryOf, type Category } from '../core/classify';
import { JPG_EXTENSIONS, RAW_EXTENSIONS } from '../core/extensions';
import {
  apiUrl,
  BASE_PARAMS,
  CHILDREN_PARAMS,
  EXTENSION_FILTER_SUPPORTED,
  FILTERS,
  MAX_OFFSET_PLUS_LIMIT,
  PAGE_LIMIT,
  PATHS,
  SEARCH_PARAMS,
  SEND_SESSION_ID_HEADER,
  SESSION_ID_COOKIE,
  SESSION_ID_HEADER,
  SORT,
  TIME_BUCKETS,
} from './endpoints';
import { Limiter } from './limiter';
import {
  ApiShapeError,
  HttpError,
  RequestTimeoutError,
  parseNodeList,
  parseSingleNode,
  type Cursor,
  type DriveNode,
  type NodePage,
  shapeOf,
} from './types';

/** テストで差し替えられるように外に出している */
export const deps = {
  fetch: (input: string, init?: RequestInit) => fetch(input, init),
  sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
};

/** API は同時に最大2件 */
export const apiLimiter = new Limiter(2);

/** 429 / 503 のときの待ち時間。最大3回まで再試行 */
export const RETRY_DELAYS_MS = [1000, 2000, 4000];
const RETRY_STATUSES = new Set([429, 503]);
const DEFAULT_TIMEOUT_MS = 30_000;

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  params?: Record<string, string | number | undefined>;
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export async function request(path: string, opts: RequestOptions = {}): Promise<unknown> {
  const method = opts.method ?? 'GET';
  const params = method === 'GET' ? { ...BASE_PARAMS, ...opts.params } : opts.params;
  const url = apiUrl(path, params);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (SEND_SESSION_ID_HEADER) {
    const sid = readSessionId();
    if (sid) headers[SESSION_ID_HEADER] = sid;
  }

  for (let attempt = 0; ; attempt++) {
    const res = await apiLimiter.run(() => fetchWithTimeout(url, {
      method,
      headers,
      credentials: 'same-origin',
      // 別の場所へ転送されたら、認証ヘッダーを付けたまま追いかけずに失敗にする
      redirect: 'error',
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    }, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS, opts.signal));

    if (res.ok) {
      const text = await res.text();
      if (!text) return null;
      try {
        return JSON.parse(text);
      } catch {
        throw new ApiShapeError(`${method} ${path}: JSON ではない`, text.slice(0, 200));
      }
    }
    // 429 / 503 はサーバーが受け付けていないので、書き込みでも再送してよい
    if (RETRY_STATUSES.has(res.status) && attempt < RETRY_DELAYS_MS.length) {
      await deps.sleep(RETRY_DELAYS_MS[attempt]);
      if (opts.signal?.aborted) throw abortError();
      continue;
    }
    throw new HttpError(res.status, await res.text().catch(() => ''));
  }
}

/**
 * session-id の Cookie だけを読む（ほかの Cookie は見ない）。値は保存せず、このオリジンへのヘッダーにだけ使う。
 * 元の画面も同じ値を x-amzn-sessionid に入れている（確認済み）。
 */
function readSessionId(): string | undefined {
  for (const part of document.cookie.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === SESSION_ID_COOKIE) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number, signal?: AbortSignal): Promise<Response> {
  if (signal?.aborted) throw abortError();
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    return await deps.fetch(url, { ...init, signal: ctrl.signal });
  } catch (e) {
    if (timedOut) throw new RequestTimeoutError();
    if (signal?.aborted) throw abortError();
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

function abortError(): Error {
  return new DOMException('中断しました', 'AbortError');
}

export function isAbortError(e: unknown): boolean {
  return e instanceof DOMException && e.name === 'AbortError';
}

// ---------------------------------------------------------------- 読み取り

let rootCache: Promise<DriveNode> | null = null;

export function getRoot(): Promise<DriveNode> {
  if (!rootCache) {
    rootCache = request(PATHS.nodes, { params: { filters: FILTERS.root } })
      .then((json) => {
        const { data } = parseNodeList(json, 'ルートノード');
        if (!data[0]) throw new ApiShapeError('ルートノードが空');
        return data[0];
      })
      .catch((e) => {
        rootCache = null;
        throw e;
      });
  }
  return rootCache;
}

/** サムネイルURLに使う ownerId（ルートノードから取る） */
export async function getOwnerId(): Promise<string | undefined> {
  return (await getRoot()).ownerId;
}

export async function getNode(id: string, signal?: AbortSignal): Promise<DriveNode> {
  return parseSingleNode(await request(PATHS.node(id), { signal }), `ノード ${id}`);
}

function pageParams(cursor: Cursor | undefined): { params: Record<string, string | number>; limit: number; offset: number } | null {
  if (cursor && 'token' in cursor) return { params: { limit: PAGE_LIMIT, startToken: cursor.token }, limit: PAGE_LIMIT, offset: -1 };
  const offset = cursor?.offset ?? 0;
  const limit = Math.min(PAGE_LIMIT, MAX_OFFSET_PLUS_LIMIT - offset);
  if (limit <= 0) return null;
  return { params: { limit, offset }, limit, offset };
}

function nextCursor(offset: number, limit: number, got: number, count: number | undefined, token: string | undefined): { next?: Cursor; truncated?: boolean } {
  if (token) return { next: { token } };
  if (offset < 0) return {};
  const nextOffset = offset + got;
  const more = count !== undefined ? nextOffset < count : got >= limit;
  if (!more || got === 0) return {};
  if (nextOffset >= MAX_OFFSET_PLUS_LIMIT) return { truncated: true };
  return { next: { offset: nextOffset } };
}

export async function listChildren(folderId: string, cursor?: Cursor, opts: { foldersOnly?: boolean; signal?: AbortSignal } = {}): Promise<NodePage> {
  const p = pageParams(cursor);
  if (!p) return { items: [], truncated: true };
  const filters = opts.foldersOnly ? FILTERS.foldersOnly : FILTERS.childrenStatus ?? undefined;
  const json = await request(PATHS.children(folderId), {
    params: { ...CHILDREN_PARAMS, ...p.params, filters },
    signal: opts.signal,
  });
  const { data, count, nextToken } = parseNodeList(json, `フォルダ ${folderId} の中身`);
  const items = data.filter((n) => n.status === undefined || n.status === 'AVAILABLE');
  return { items, count, ...nextCursor(p.offset, p.limit, data.length, count, nextToken) };
}

/** フォルダの中身をすべて読む。ページごとに onPage を呼ぶ */
export async function listAllChildren(
  folderId: string,
  onPage: (page: NodePage) => void,
  opts: { foldersOnly?: boolean; signal?: AbortSignal } = {},
): Promise<{ truncated: boolean }> {
  let cursor: Cursor | undefined;
  for (;;) {
    const page = await listChildren(folderId, cursor, opts);
    onPage(page);
    if (page.truncated) return { truncated: true };
    if (!page.next) return { truncated: false };
    cursor = page.next;
  }
}

/** 直下の件数（削除の確認ダイアログ用）。count がなければ数え上げる */
export async function countChildren(folderId: string, signal?: AbortSignal): Promise<number> {
  const json = await request(PATHS.children(folderId), { params: { limit: 1, offset: 0 }, signal });
  const { count } = parseNodeList(json, `フォルダ ${folderId} の件数`);
  if (count !== undefined) return count;
  let n = 0;
  await listAllChildren(folderId, (p) => (n += p.items.length), { signal });
  return n;
}

// ---------------------------------------------------------------- 検索（写真タブ）

/**
 * 拡張子の条件がサーバーで効くか。null は未判定。
 * 効かなければ「写真を新しい順に取り、手元で拡張子を見る」方式に切り替える。
 */
let extensionFilterSupported: boolean | null = EXTENSION_FILTER_SUPPORTED ? null : false;

export function extensionFilterState(): boolean | null {
  return extensionFilterSupported;
}

/** テスト用。extensionSupport を渡すと拡張子の条件の判定状態をその値から始める */
export function resetClientState(extensionSupport: boolean | null = EXTENSION_FILTER_SUPPORTED ? null : false): void {
  extensionFilterSupported = extensionSupport;
  rootCache = null;
}

function extensionsFor(cat: Exclude<Category, 'other'>): readonly string[] {
  return cat === 'raw' ? RAW_EXTENSIONS : JPG_EXTENSIONS;
}

async function searchPage(filters: string, cursor: Cursor | undefined, signal?: AbortSignal): Promise<NodePage> {
  const p = pageParams(cursor);
  if (!p) return { items: [], truncated: true };
  const json = await request(PATHS.search, {
    params: { ...SEARCH_PARAMS, ...p.params, filters, sort: SORT.contentDateDesc },
    signal,
  });
  const { data, count, nextToken } = parseNodeList(json, '検索結果');
  return { items: data, count, ...nextCursor(p.offset, p.limit, data.length, count, nextToken) };
}

/** 撮影日の絞り込み（写真タブ）。month は year と組み合わせるときだけ使う */
export interface DateFilter {
  year?: number;
  month?: number;
}

/** 撮影日の絞り込みを検索条件の後ろに足す */
export function withDateFilter(filters: string, date?: DateFilter): string {
  if (!date?.year) return filters;
  let f = `${filters} AND ${FILTERS.year(date.year)}`;
  if (date.month) f += ` AND ${FILTERS.month(date.month)}`;
  return f;
}

export interface TimeBucket {
  year: number;
  month: number;
  count: number;
}

/** 年・月ごとの写真の枚数（撮影日なしは除く）。形が違えば警告を出して空を返す */
export async function getTimeBuckets(signal?: AbortSignal): Promise<TimeBucket[]> {
  const json = await request(PATHS.search, {
    params: { ...SEARCH_PARAMS, limit: 1, offset: 0, filters: FILTERS.photosOnly, groupByForTime: TIME_BUCKETS.groupByForTime },
    signal,
  });
  const time = (json as { aggregations?: { time?: unknown } } | null)?.aggregations?.time;
  if (!Array.isArray(time)) {
    console.warn('[amazon-photos-ext] 年・月ごとの件数の形が想定と違います', shapeOf(json));
    return [];
  }
  const out: TimeBucket[] = [];
  for (const t of time) {
    const m = /^(\d{4})-(\d{2})$/.exec(String((t as { match?: unknown })?.match ?? ''));
    const count = Number((t as { count?: unknown })?.count);
    if (!m || !Number.isFinite(count)) continue;
    const year = Number(m[1]);
    if (year === TIME_BUCKETS.noDateYear) continue;
    out.push({ year, month: Number(m[2]), count });
  }
  return out.sort((a, b) => b.year - a.year || b.month - a.month);
}

/** 手元で絞り込む方式のとき、1回の呼び出しで読む最大ページ数 */
const FALLBACK_PAGES_PER_CALL = 5;

/**
 * RAW または JPG を撮影日の新しい順で取る。
 * 戻り値の count はサーバーで絞り込めたときだけ入る。
 */
export async function searchByCategory(
  cat: Exclude<Category, 'other'>,
  cursor?: Cursor,
  signal?: AbortSignal,
  date?: DateFilter,
): Promise<NodePage> {
  if (extensionFilterSupported !== false) {
    const filters = withDateFilter(`${FILTERS.photosOnly} AND ${FILTERS.extensionIn(extensionsFor(cat))}`, date);
    try {
      const page = await searchPage(filters, cursor, signal);
      // 条件を無視して全件返してくる場合も「効かない」とみなす
      if (page.items.some((n) => categoryOf(n.name) !== cat)) {
        extensionFilterSupported = false;
        console.warn('[amazon-photos-ext] 拡張子の条件が効いていないので、手元で絞り込む方式に切り替えます');
        return searchByCategory(cat, undefined, signal, date);
      }
      extensionFilterSupported = true;
      return page;
    } catch (e) {
      if (!(e instanceof HttpError) || e.status !== 400) throw e;
      extensionFilterSupported = false;
      console.warn('[amazon-photos-ext] 拡張子の条件が使えないので、手元で絞り込む方式に切り替えます', e.body.slice(0, 200));
      cursor = undefined;
    }
  }
  // 手元で絞り込む方式
  const items: DriveNode[] = [];
  let cur = cursor;
  for (let i = 0; i < FALLBACK_PAGES_PER_CALL; i++) {
    const page = await searchPage(withDateFilter(FILTERS.photosOnly, date), cur, signal);
    items.push(...page.items.filter((n) => categoryOf(n.name) === cat));
    if (!page.next) return { items, truncated: page.truncated };
    cur = page.next;
    if (items.length >= PAGE_LIMIT / 2) break;
  }
  return { items, next: cur };
}

/** 件数だけ取る（サーバーで絞り込めるときだけ。無理なら undefined） */
export async function countByCategory(cat: Exclude<Category, 'other'>, signal?: AbortSignal): Promise<number | undefined> {
  if (extensionFilterSupported === false) return undefined;
  try {
    const json = await request(PATHS.search, {
      params: { ...SEARCH_PARAMS, limit: 1, offset: 0, filters: `${FILTERS.photosOnly} AND ${FILTERS.extensionIn(extensionsFor(cat))}` },
      signal,
    });
    return parseNodeList(json, '件数').count;
  } catch (e) {
    if (e instanceof HttpError && e.status === 400) return undefined;
    throw e;
  }
}

/** 名前の索引づくり用：年ごとに写真を読む（offset 9999 の上限を避けるため） */
export async function listPhotosOfYear(year: number, onPage: (items: DriveNode[]) => void, signal?: AbortSignal): Promise<{ truncated: boolean }> {
  let cursor: Cursor | undefined;
  for (;;) {
    const page = await searchPage(`${FILTERS.photosOnly} AND ${FILTERS.year(year)}`, cursor, signal);
    onPage(page.items);
    if (page.truncated) return { truncated: true };
    if (!page.next) return { truncated: false };
    cursor = page.next;
  }
}
