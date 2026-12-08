import { JPG_EXTENSIONS, RAW_EXTENSIONS, VIDEO_EXTENSIONS } from './extensions';

export type Category = 'raw' | 'jpg' | 'other';
export type FilterMode = 'all' | 'raw' | 'jpg';
export type PairFilter = 'all' | 'paired' | 'single';

const RAW = new Set<string>(RAW_EXTENSIONS);
const JPG = new Set<string>(JPG_EXTENSIONS);
const VIDEO = new Set<string>(VIDEO_EXTENSIONS);

/** ファイル名から拡張子（小文字、ドットなし）を取り出す。なければ空文字 */
export function extensionOf(name: string): string {
  const i = name.lastIndexOf('.');
  if (i <= 0 || i === name.length - 1) return '';
  return name.slice(i + 1).toLowerCase();
}

/** 拡張子を除いた名前（小文字）。ペア判定のキーに使う */
export function baseNameOf(name: string): string {
  const i = name.lastIndexOf('.');
  const base = i <= 0 ? name : name.slice(0, i);
  return base.toLowerCase();
}

export function categoryOfExtension(ext: string): Category {
  const e = ext.toLowerCase().replace(/^\./, '');
  if (RAW.has(e)) return 'raw';
  if (JPG.has(e)) return 'jpg';
  return 'other';
}

export function categoryOf(name: string): Category {
  return categoryOfExtension(extensionOf(name));
}

export function isVideoName(name: string): boolean {
  return VIDEO.has(extensionOf(name));
}

export function matchesFilter(cat: Category, mode: FilterMode): boolean {
  return mode === 'all' || cat === mode;
}

export interface Named {
  id: string;
  name: string;
}

/**
 * 拡張子を除いた名前が同じ RAW と JPG の組を探す。
 * 戻り値は「ペアの相手がいる」ノードIDの集合。
 */
export function findPairedIds<T extends Named>(items: readonly T[]): Set<string> {
  const raws = new Map<string, string[]>();
  const jpgs = new Map<string, string[]>();
  for (const it of items) {
    const cat = categoryOf(it.name);
    if (cat === 'other') continue;
    const map = cat === 'raw' ? raws : jpgs;
    const key = baseNameOf(it.name);
    const list = map.get(key);
    if (list) list.push(it.id);
    else map.set(key, [it.id]);
  }
  const paired = new Set<string>();
  for (const [key, rawIds] of raws) {
    const jpgIds = jpgs.get(key);
    if (!jpgIds) continue;
    rawIds.forEach((id) => paired.add(id));
    jpgIds.forEach((id) => paired.add(id));
  }
  return paired;
}

/** 名前の一覧（ライブラリ全体の索引など）を使ったペア判定 */
export function hasPairIn(name: string, rawBases: ReadonlySet<string>, jpgBases: ReadonlySet<string>): boolean {
  const cat = categoryOf(name);
  const key = baseNameOf(name);
  if (cat === 'raw') return jpgBases.has(key);
  if (cat === 'jpg') return rawBases.has(key);
  return false;
}

export function matchesPairFilter(isPaired: boolean, mode: PairFilter): boolean {
  if (mode === 'all') return true;
  return mode === 'paired' ? isPaired : !isPaired;
}

export interface CategoryCounts {
  raw: number;
  jpg: number;
  other: number;
}

export function countCategories(items: readonly { name: string }[]): CategoryCounts {
  const c: CategoryCounts = { raw: 0, jpg: 0, other: 0 };
  for (const it of items) c[categoryOf(it.name)]++;
  return c;
}
