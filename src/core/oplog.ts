/** 削除と移動の記録。手で戻すときの手がかりにする */
import { getItem, KEYS, setItem } from './storage';

export type OpKind = 'trash' | 'restore' | 'move' | 'album-add';

export interface OpLogEntry {
  op: OpKind;
  id: string;
  name: string;
  /** 元のフォルダ（分かるとき） */
  fromParent?: string;
  /** 移動先（move のとき）、追加先のアルバム（album-add のとき） */
  toParent?: string;
  /** ISO 8601 */
  at: string;
}

export const OPLOG_MAX = 1000;

let chain: Promise<unknown> = Promise.resolve();

/** 記録を足す。書き込みが重ならないように順番に処理する */
export function appendOpLog(entries: OpLogEntry[]): Promise<void> {
  if (entries.length === 0) return Promise.resolve();
  const next = chain.then(async () => {
    const cur = await getItem<OpLogEntry[]>(KEYS.oplog, []);
    const merged = [...cur, ...entries].slice(-OPLOG_MAX);
    await setItem(KEYS.oplog, merged);
  });
  chain = next.catch(() => undefined);
  return next;
}

export function readOpLog(): Promise<OpLogEntry[]> {
  return getItem<OpLogEntry[]>(KEYS.oplog, []);
}
