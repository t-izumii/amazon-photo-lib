/**
 * 書き込み系。使うのは「ゴミ箱へ移動」「ゴミ箱から戻す」「フォルダ間の移動」の3つだけ。
 * ゴミ箱からの完全削除とアップロードは実装しない。
 *
 * ユーザーが確認ダイアログで決定したときだけ呼ぶこと（自動・定期では呼ばない）。
 */
import { appendOpLog, type OpLogEntry } from '../core/oplog';
import { getNode, isAbortError, request } from './client';
import { BASE_BODY, PATHS, STATUS_AVAILABLE, STATUS_TRASH, TRASH_CONFLICT_RESOLUTION } from './endpoints';
import { HttpError, RequestTimeoutError, type DriveNode } from './types';

/** 1回の操作の上限 */
export const MAX_ITEMS_PER_OPERATION = 500;
/** 同時に送る数 */
export const MUTATION_CONCURRENCY = 2;

export interface MutationTarget {
  id: string;
  name: string;
  /** 今いるフォルダ（記録と移動に使う） */
  parentId?: string;
}

export type MutationKind =
  | { op: 'trash' }
  | { op: 'restore' }
  | { op: 'move'; toParentId: string };

export interface BatchProgress {
  done: number;
  total: number;
}

export interface BatchResult {
  succeeded: MutationTarget[];
  failed: Array<{ target: MutationTarget; message: string }>;
  /** 同名ファイルがあったなどでスキップしたもの */
  skipped: Array<{ target: MutationTarget; reason: string }>;
  aborted: boolean;
}

export class TooManyItemsError extends Error {
  constructor(n: number) {
    super(`1回に処理できるのは ${MAX_ITEMS_PER_OPERATION} 件までです（${n} 件選択中）。分けて実行してください。`);
    this.name = 'TooManyItemsError';
  }
}

/** 同名の衝突（移動先に同じ名前がある） */
class ConflictError extends Error {}

// ---------------------------------------------------------------- 1件ずつの操作

/**
 * PATCH /trash は、対象が見つからないなどの失敗でも HTTP 202 を返し、
 * 失敗した ID とその状態コードを本文の errorMap に入れる（存在しない ID で確認済み：`{"errorMap":{"<id>":404}}`）。
 * そのため HTTP の状態だけでは成功と判断せず、errorMap に自分の ID があれば失敗として扱う。
 */
export function throwIfTrashItemFailed(res: unknown, id: string): void {
  if (res === null || typeof res !== 'object' || !('errorMap' in res)) return;
  const map = (res as { errorMap: unknown }).errorMap;
  if (map === null || typeof map !== 'object') {
    console.warn('[amazon-photos-ext] PATCH /trash の errorMap が想定と違う形です', map);
    return;
  }
  const code = (map as Record<string, unknown>)[id];
  if (code === undefined) return;
  throw new HttpError(typeof code === 'number' ? code : 0, JSON.stringify({ errorMap: { [id]: code } }));
}

async function sendTrash(id: string, signal?: AbortSignal): Promise<void> {
  const res = await request(PATHS.trash, {
    method: 'PATCH',
    signal,
    // 元の画面（trash()）と同じ項目。filters は送らない
    body: { recurse: 'true', op: 'add', conflictResolution: TRASH_CONFLICT_RESOLUTION, value: [id], ...BASE_BODY },
  });
  throwIfTrashItemFailed(res, id);
}

async function sendRestore(id: string, signal?: AbortSignal): Promise<void> {
  const res = await request(PATHS.trash, {
    method: 'PATCH',
    signal,
    // 元の画面（restore()）と同じく recurse は付けない
    body: { op: 'remove', conflictResolution: TRASH_CONFLICT_RESOLUTION, value: [id], ...BASE_BODY },
  });
  throwIfTrashItemFailed(res, id);
}

/** 元の画面は、移動の失敗のうち本文の code が NAME_ALREADY_EXISTS のものを同名衝突として扱う */
const NAME_CONFLICT_CODE = 'NAME_ALREADY_EXISTS';

function isNameConflict(e: unknown): boolean {
  if (!(e instanceof HttpError)) return false;
  try {
    const body = JSON.parse(e.body) as { code?: unknown };
    if (body && body.code === NAME_CONFLICT_CODE) return true;
  } catch {
    // 本文が JSON でなければ状態コードだけで判断する
  }
  return e.status === 409;
}

async function sendMove(id: string, fromParent: string, toParent: string, signal?: AbortSignal): Promise<void> {
  try {
    await request(PATHS.moveInto(toParent), {
      method: 'POST',
      signal,
      // 元の画面（moveChild()）と同じく、移動先を toParent としてボディにも入れる
      body: { childId: id, toParent, fromParent, ...BASE_BODY },
    });
  } catch (e) {
    if (isNameConflict(e)) throw new ConflictError((e as HttpError).body);
    throw e;
  }
}

function send(kind: MutationKind, t: MutationTarget, signal?: AbortSignal): Promise<void> {
  switch (kind.op) {
    case 'trash':
      return sendTrash(t.id, signal);
    case 'restore':
      return sendRestore(t.id, signal);
    case 'move':
      if (!t.parentId) return Promise.reject(new Error('元のフォルダが分からないため移動できません'));
      return sendMove(t.id, t.parentId, kind.toParentId, signal);
  }
}

/** 対象の状態を取り直して、操作が終わっているかを見る */
export function isAlreadyDone(kind: MutationKind, t: MutationTarget, node: DriveNode): boolean {
  switch (kind.op) {
    case 'trash':
      return node.status === STATUS_TRASH;
    case 'restore':
      return node.status === STATUS_AVAILABLE;
    case 'move':
      return node.parents.includes(kind.toParentId) && (!t.parentId || !node.parents.includes(t.parentId));
  }
}

/** タイムアウトや通信エラーなど、サーバーで処理されたか分からない失敗か */
function isUnknownOutcome(e: unknown): boolean {
  return e instanceof RequestTimeoutError || e instanceof TypeError || (e instanceof HttpError && e.status >= 500 && e.status !== 503);
}

/**
 * 1件を処理する。結果が分からないときはすぐ再送せず、状態を取り直して
 * 終わっていなければ1回だけ送り直す。
 */
async function runOne(kind: MutationKind, t: MutationTarget, signal?: AbortSignal): Promise<'ok' | 'conflict'> {
  try {
    await send(kind, t, signal);
    return 'ok';
  } catch (e) {
    if (e instanceof ConflictError) return 'conflict';
    if (!isUnknownOutcome(e)) throw e;
  }
  const node = await getNode(t.id, signal);
  if (isAlreadyDone(kind, t, node)) return 'ok';
  try {
    await send(kind, t, signal);
    return 'ok';
  } catch (e) {
    if (e instanceof ConflictError) return 'conflict';
    throw e;
  }
}

// ---------------------------------------------------------------- まとめて処理

export interface RunBatchOptions {
  signal?: AbortSignal;
  onProgress?: (p: BatchProgress) => void;
  /** 1件終わるごとに呼ぶ（画面からすぐ消すため） */
  onItemDone?: (t: MutationTarget, outcome: 'ok' | 'conflict' | 'failed') => void;
}

/**
 * 同時に最大2件ずつ処理する。途中で失敗しても続け、最後に失敗した分をまとめて返す。
 * 中断されたら、まだ送っていない分は送らない。
 */
export async function runBatch(kind: MutationKind, targets: MutationTarget[], opts: RunBatchOptions = {}): Promise<BatchResult> {
  if (targets.length > MAX_ITEMS_PER_OPERATION) throw new TooManyItemsError(targets.length);
  if (kind.op === 'move') {
    const self = targets.find((t) => t.id === kind.toParentId);
    if (self) throw new Error(`「${self.name}」を自分自身の中へは移動できません`);
  }

  const result: BatchResult = { succeeded: [], failed: [], skipped: [], aborted: false };
  const log: OpLogEntry[] = [];
  let next = 0;
  let done = 0;
  opts.onProgress?.({ done, total: targets.length });

  const worker = async () => {
    while (next < targets.length) {
      if (opts.signal?.aborted) {
        result.aborted = true;
        return;
      }
      const t = targets[next++];
      try {
        const outcome = await runOne(kind, t, opts.signal);
        if (outcome === 'ok') {
          result.succeeded.push(t);
          log.push({
            op: kind.op,
            id: t.id,
            name: t.name,
            fromParent: t.parentId,
            toParent: kind.op === 'move' ? kind.toParentId : undefined,
            at: new Date().toISOString(),
          });
        } else {
          result.skipped.push({ target: t, reason: '移動先に同じ名前があります' });
        }
        opts.onItemDone?.(t, outcome);
      } catch (e) {
        if (isAbortError(e)) {
          result.aborted = true;
          return;
        }
        result.failed.push({ target: t, message: describeError(e) });
        opts.onItemDone?.(t, 'failed');
      }
      done++;
      opts.onProgress?.({ done, total: targets.length });
    }
  };

  await Promise.all(Array.from({ length: Math.min(MUTATION_CONCURRENCY, targets.length) }, worker));
  await appendOpLog(log);
  return result;
}

export function describeError(e: unknown): string {
  if (e instanceof HttpError) {
    if (e.status === 401 || e.status === 403) return `権限がありません（HTTP ${e.status}）。ログインし直してください`;
    if (e.status === 404) return '見つかりません（すでに削除・移動された可能性があります）';
    return `HTTP ${e.status}`;
  }
  if (e instanceof RequestTimeoutError) return '応答がありませんでした（状態を確かめても結果が分かりませんでした）';
  if (e instanceof Error) return e.message;
  return String(e);
}
