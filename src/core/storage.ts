/**
 * chrome.storage.local の薄いラッパー。拡張の外（テスト・モック）ではメモリに持つ。
 *
 * タブを開いたまま拡張を再読み込み・更新すると、そのタブに残った古い content script は
 * 拡張との接続を失い、chrome.storage を呼ぶと「Extension context invalidated」で失敗する。
 * そのときは設定をメモリに持って動き続け、ページの再読み込みを促す案内を1回だけ出す。
 */
const memory = new Map<string, unknown>();
let invalidated = false;

const INVALIDATED_MESSAGE = 'Extension context invalidated';

function notifyInvalidated(): void {
  if (invalidated) return;
  invalidated = true;
  console.info('[amazon-photos-ext] 拡張が再読み込み・更新されました。設定を保存するには、このページを再読み込みしてください（それまでは設定を保存しません）');
}

function isInvalidatedError(e: unknown): boolean {
  return e instanceof Error && e.message.includes(INVALIDATED_MESSAGE);
}

/** chrome.storage を使えるか。接続が切れていれば案内を出して false */
function canUseChromeStorage(): boolean {
  if (invalidated) return false;
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return false;
  try {
    // 接続が切れると runtime.id がなくなる
    if (!chrome.runtime?.id) {
      notifyInvalidated();
      return false;
    }
  } catch {
    notifyInvalidated();
    return false;
  }
  return true;
}

export async function getItem<T>(key: string, fallback: T): Promise<T> {
  if (!canUseChromeStorage()) return (memory.has(key) ? memory.get(key) : fallback) as T;
  try {
    const got = await chrome.storage.local.get(key);
    return (key in got ? got[key] : fallback) as T;
  } catch (e) {
    if (isInvalidatedError(e)) {
      notifyInvalidated();
      return (memory.has(key) ? memory.get(key) : fallback) as T;
    }
    console.warn('[amazon-photos-ext] storage の読み込みに失敗', e);
    return fallback;
  }
}

export async function setItem<T>(key: string, value: T): Promise<void> {
  if (!canUseChromeStorage()) {
    memory.set(key, value);
    return;
  }
  try {
    await chrome.storage.local.set({ [key]: value });
  } catch (e) {
    if (isInvalidatedError(e)) {
      notifyInvalidated();
      memory.set(key, value);
      return;
    }
    console.warn('[amazon-photos-ext] storage への保存に失敗', e);
  }
}

/** テスト用 */
export function clearMemoryStorage(): void {
  memory.clear();
  invalidated = false;
}

export const KEYS = {
  folderViewMode: 'folderViewMode',
  thumbSize: 'thumbSize',
  recentDestinations: 'recentDestinations',
  oplog: 'oplog',
  /** 写真タブのペア絞り込み用の名前の索引（RAW / JPG の拡張子を除いた名前） */
  nameIndex: 'nameIndex',
} as const;
