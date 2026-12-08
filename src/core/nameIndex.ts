/**
 * ライブラリ全体の名前の索引（写真タブのペア絞り込み用）。
 * 作るのが重いので、ボタンを押したときだけ作り、IndexedDB にキャッシュする。
 * 中身は RAW と JPG の「拡張子を除いた名前（小文字）」の集合だけ。
 */
import { baseNameOf, categoryOf } from './classify';

export interface NameIndex {
  rawBases: Set<string>;
  jpgBases: Set<string>;
  builtAt: number;
  /** 年ごとの上限（9999件）で読み切れなかった年 */
  truncatedYears: number[];
}

const DB_NAME = 'amazon-photos-ext';
const STORE = 'nameIndex';
const KEY = 'library';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

interface Stored {
  rawBases: string[];
  jpgBases: string[];
  builtAt: number;
  truncatedYears: number[];
}

export async function loadNameIndex(): Promise<NameIndex | null> {
  try {
    const db = await openDb();
    const stored = await new Promise<Stored | undefined>((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
      req.onsuccess = () => resolve(req.result as Stored | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!stored) return null;
    return {
      rawBases: new Set(stored.rawBases),
      jpgBases: new Set(stored.jpgBases),
      builtAt: stored.builtAt,
      truncatedYears: stored.truncatedYears ?? [],
    };
  } catch (e) {
    console.warn('[amazon-photos-ext] 名前の索引を読めませんでした', e);
    return null;
  }
}

export async function saveNameIndex(idx: NameIndex): Promise<void> {
  const db = await openDb();
  const value: Stored = {
    rawBases: [...idx.rawBases],
    jpgBases: [...idx.jpgBases],
    builtAt: idx.builtAt,
    truncatedYears: idx.truncatedYears,
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export function emptyIndex(): NameIndex {
  return { rawBases: new Set(), jpgBases: new Set(), builtAt: Date.now(), truncatedYears: [] };
}

export function addNamesToIndex(idx: NameIndex, names: Iterable<string>): void {
  for (const name of names) {
    const cat = categoryOf(name);
    if (cat === 'raw') idx.rawBases.add(baseNameOf(name));
    else if (cat === 'jpg') idx.jpgBases.add(baseNameOf(name));
  }
}

/** 読み込んだ写真を索引に足していく（表示しながら索引を育てる用） */
export function mergeIndex(into: NameIndex, from: NameIndex): NameIndex {
  return {
    rawBases: new Set([...into.rawBases, ...from.rawBases]),
    jpgBases: new Set([...into.jpgBases, ...from.jpgBases]),
    builtAt: Math.max(into.builtAt, from.builtAt),
    truncatedYears: [...new Set([...into.truncatedYears, ...from.truncatedYears])],
  };
}
