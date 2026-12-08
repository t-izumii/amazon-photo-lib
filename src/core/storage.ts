/** chrome.storage.local の薄いラッパー。拡張の外（テスト）ではメモリに持つ */
const memory = new Map<string, unknown>();

function hasChromeStorage(): boolean {
  return typeof chrome !== 'undefined' && !!chrome.storage?.local;
}

export async function getItem<T>(key: string, fallback: T): Promise<T> {
  if (!hasChromeStorage()) return (memory.has(key) ? memory.get(key) : fallback) as T;
  try {
    const got = await chrome.storage.local.get(key);
    return (key in got ? got[key] : fallback) as T;
  } catch (e) {
    console.warn('[amazon-photos-ext] storage の読み込みに失敗', e);
    return fallback;
  }
}

export async function setItem<T>(key: string, value: T): Promise<void> {
  if (!hasChromeStorage()) {
    memory.set(key, value);
    return;
  }
  try {
    await chrome.storage.local.set({ [key]: value });
  } catch (e) {
    console.warn('[amazon-photos-ext] storage への保存に失敗', e);
  }
}

/** テスト用 */
export function clearMemoryStorage(): void {
  memory.clear();
}

export const KEYS = {
  folderViewMode: 'folderViewMode',
  thumbSize: 'thumbSize',
  recentDestinations: 'recentDestinations',
  oplog: 'oplog',
} as const;
