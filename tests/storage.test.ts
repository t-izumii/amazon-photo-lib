import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearMemoryStorage, getItem, setItem } from '../src/core/storage';

function fakeChrome(opts: { id?: string; fail?: Error }) {
  const store: Record<string, unknown> = {};
  return {
    store,
    chrome: {
      runtime: { id: opts.id },
      storage: {
        local: {
          get: vi.fn(async (key: string) => {
            if (opts.fail) throw opts.fail;
            return key in store ? { [key]: store[key] } : {};
          }),
          set: vi.fn(async (items: Record<string, unknown>) => {
            if (opts.fail) throw opts.fail;
            Object.assign(store, items);
          }),
        },
      },
    },
  };
}

beforeEach(() => clearMemoryStorage());
afterEach(() => vi.unstubAllGlobals());

describe('storage', () => {
  it('拡張の中では chrome.storage.local に保存する', async () => {
    const f = fakeChrome({ id: 'ext' });
    vi.stubGlobal('chrome', f.chrome);
    await setItem('k', 'grid');
    expect(f.store.k).toBe('grid');
    expect(await getItem('k', 'list')).toBe('grid');
  });

  it('拡張の再読み込みで接続が切れたら、警告を出さずにメモリで続け、案内は1回だけ出す', async () => {
    const f = fakeChrome({ id: 'ext', fail: new Error('Extension context invalidated.') });
    vi.stubGlobal('chrome', f.chrome);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    expect(await getItem('k', 'list')).toBe('list');
    await setItem('k', 'grid');
    expect(await getItem('k', 'list')).toBe('grid');
    expect(warn).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledTimes(1);
    // 一度切れたと分かったら、それ以降は chrome.storage を呼ばない
    expect(f.chrome.storage.local.get).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    info.mockRestore();
  });

  it('runtime.id がなくなっていれば、chrome.storage を呼ばずにメモリで続ける', async () => {
    const f = fakeChrome({});
    vi.stubGlobal('chrome', f.chrome);
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    await setItem('k', 'grid');
    expect(await getItem('k', 'list')).toBe('grid');
    expect(f.chrome.storage.local.set).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledTimes(1);
    info.mockRestore();
  });

  it('それ以外の失敗は警告を出して既定値を返す', async () => {
    const f = fakeChrome({ id: 'ext', fail: new Error('QUOTA_BYTES quota exceeded') });
    vi.stubGlobal('chrome', f.chrome);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await getItem('k', 'list')).toBe('list');
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
