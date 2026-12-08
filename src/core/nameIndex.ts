/**
 * ライブラリ全体の名前の索引（写真タブのペア絞り込み用）。
 * 作るのが重いので、ボタンを押したときだけ作り、拡張の保存領域（chrome.storage.local）にキャッシュする。
 * ページ側の IndexedDB に置くと、同じオリジンのスクリプトから全ファイル名が読めてしまうため。
 * 中身は RAW と JPG の「拡張子を除いた名前（小文字）」の集合だけ。
 */
import { baseNameOf, categoryOf } from './classify';
import { getItem, KEYS, setItem } from './storage';

export interface NameIndex {
  rawBases: Set<string>;
  jpgBases: Set<string>;
  builtAt: number;
  /** 年ごとの上限（9999件）で読み切れなかった年 */
  truncatedYears: number[];
}

interface Stored {
  rawBases: string[];
  jpgBases: string[];
  builtAt: number;
  truncatedYears: number[];
}

function fromStored(stored: Stored): NameIndex {
  return {
    rawBases: new Set(stored.rawBases),
    jpgBases: new Set(stored.jpgBases),
    builtAt: stored.builtAt,
    truncatedYears: stored.truncatedYears ?? [],
  };
}

export async function loadNameIndex(): Promise<NameIndex | null> {
  const stored = await getItem<Stored | null>(KEYS.nameIndex, null);
  if (stored) return fromStored(stored);
  // 以前の版はページ側（www.amazon.co.jp）の IndexedDB に置いていた。あれば拡張側へ移して消す
  const legacy = await takeLegacyIndex();
  if (!legacy) return null;
  await setItem(KEYS.nameIndex, legacy);
  return fromStored(legacy);
}

export async function saveNameIndex(idx: NameIndex): Promise<void> {
  const value: Stored = {
    rawBases: [...idx.rawBases],
    jpgBases: [...idx.jpgBases],
    builtAt: idx.builtAt,
    truncatedYears: idx.truncatedYears,
  };
  await setItem(KEYS.nameIndex, value);
}

// ---------------------------------------------------------- 以前の版の保存先（移し替えのためだけに読む）

const LEGACY_DB_NAME = 'amazon-photos-ext';
const LEGACY_STORE = 'nameIndex';
const LEGACY_KEY = 'library';

/** 以前の版の IndexedDB の索引を読み、データベースごと消す。なければ null */
async function takeLegacyIndex(): Promise<Stored | null> {
  if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') return null;
  try {
    const dbs = await indexedDB.databases();
    if (!dbs.some((d) => d.name === LEGACY_DB_NAME)) return null;
    const stored = await new Promise<Stored | undefined>((resolve, reject) => {
      const open = indexedDB.open(LEGACY_DB_NAME);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains(LEGACY_STORE)) {
          db.close();
          return resolve(undefined);
        }
        const req = db.transaction(LEGACY_STORE, 'readonly').objectStore(LEGACY_STORE).get(LEGACY_KEY);
        req.onsuccess = () => {
          db.close();
          resolve(req.result as Stored | undefined);
        };
        req.onerror = () => {
          db.close();
          reject(req.error);
        };
      };
    });
    indexedDB.deleteDatabase(LEGACY_DB_NAME);
    return stored ?? null;
  } catch (e) {
    console.warn('[amazon-photos-ext] 以前の名前の索引を読めませんでした', e);
    return null;
  }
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
