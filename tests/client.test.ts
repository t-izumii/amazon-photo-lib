import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deps, extensionFilterState, listAllChildren, request, resetClientState, searchByCategory } from '../src/api/client';
import { ApiShapeError, HttpError } from '../src/api/types';

type Handler = (url: URL, init?: RequestInit) => { status: number; body?: unknown };

function mockFetch(handler: Handler) {
  const calls: Array<{ url: URL; init?: RequestInit }> = [];
  deps.fetch = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    calls.push({ url, init });
    const { status, body } = handler(url, init);
    return new Response(body === undefined ? '' : JSON.stringify(body), { status });
  }) as typeof deps.fetch;
  return calls;
}

const node = (id: string, name: string, extra: object = {}) => ({ id, name, kind: 'FILE', parents: ['p'], status: 'AVAILABLE', ...extra });

beforeEach(() => {
  resetClientState();
  deps.sleep = vi.fn(async () => undefined);
});

describe('request', () => {
  it('同じオリジンの /drive/v1 に共通パラメータ付きで送る', async () => {
    const calls = mockFetch(() => ({ status: 200, body: { data: [] } }));
    await request('/nodes', { params: { filters: 'isRoot:true' } });
    const u = calls[0].url;
    expect(u.origin).toBe(location.origin);
    expect(u.pathname).toBe('/drive/v1/nodes');
    expect(u.searchParams.get('resourceVersion')).toBe('V2');
    expect(u.searchParams.get('filters')).toBe('isRoot:true');
    expect(calls[0].init?.credentials).toBe('same-origin');
  });

  it('429 / 503 は 1→2→4 秒で最大3回再試行する', async () => {
    let n = 0;
    mockFetch(() => (++n < 4 ? { status: n % 2 ? 429 : 503 } : { status: 200, body: { ok: 1 } }));
    await expect(request('/x')).resolves.toEqual({ ok: 1 });
    expect(vi.mocked(deps.sleep).mock.calls.map((c) => c[0])).toEqual([1000, 2000, 4000]);
  });

  it('4回目も 429 なら諦める', async () => {
    mockFetch(() => ({ status: 429 }));
    await expect(request('/x')).rejects.toBeInstanceOf(HttpError);
    expect(deps.fetch).toHaveBeenCalledTimes(4);
  });

  it('400 は再試行しない', async () => {
    mockFetch(() => ({ status: 400, body: { message: 'bad' } }));
    await expect(request('/x')).rejects.toMatchObject({ status: 400 });
    expect(deps.fetch).toHaveBeenCalledTimes(1);
  });
});

describe('listAllChildren', () => {
  it('offset でページングし、形が違えば ApiShapeError', async () => {
    const all = Array.from({ length: 450 }, (_, i) => node(`n${i}`, `f${i}.jpg`));
    mockFetch((u) => {
      const off = Number(u.searchParams.get('offset'));
      const lim = Number(u.searchParams.get('limit'));
      return { status: 200, body: { count: all.length, data: all.slice(off, off + lim) } };
    });
    const got: string[] = [];
    await listAllChildren('folder', (p) => got.push(...p.items.map((i) => i.id)));
    expect(got.length).toBe(450);

    mockFetch(() => ({ status: 200, body: { items: [] } }));
    await expect(listAllChildren('folder', () => undefined)).rejects.toBeInstanceOf(ApiShapeError);
  });

  it('nextToken が返ればそれを使う', async () => {
    const calls = mockFetch((u) =>
      u.searchParams.get('startToken') ? { status: 200, body: { data: [node('b', 'b.jpg')] } } : { status: 200, body: { data: [node('a', 'a.jpg')], nextToken: 'T' } },
    );
    const got: string[] = [];
    await listAllChildren('folder', (p) => got.push(...p.items.map((i) => i.id)));
    expect(got).toEqual(['a', 'b']);
    expect(calls[1].url.searchParams.get('startToken')).toBe('T');
  });
});

describe('searchByCategory', () => {
  it('既定（amazon.co.jp では使えないと確認済み）では拡張子の条件を送らず手元で絞り込む', async () => {
    resetClientState();
    const calls = mockFetch(() => ({ status: 200, body: { count: 2, data: [node('a', 'a.ARW'), node('b', 'b.jpg')] } }));
    const page = await searchByCategory('raw');
    expect(page.items.map((i) => i.id)).toEqual(['a']);
    expect(calls.every((c) => !c.url.searchParams.get('filters')!.includes('extension'))).toBe(true);
  });

  it('nextToken が返れば startToken に渡して次を読む', async () => {
    const calls = mockFetch((u) =>
      u.searchParams.get('startToken')
        ? { status: 200, body: { count: 2, data: [node('b', 'b.ARW')] } }
        : { status: 200, body: { count: 2, data: [node('a', 'a.ARW')], nextToken: 'TOKEN1' } },
    );
    const page = await searchByCategory('raw');
    expect(page.items.map((i) => i.id)).toEqual(['a', 'b']);
    expect(calls[1].url.searchParams.get('startToken')).toBe('TOKEN1');
  });

  it('x-amzn-sessionid に session-id の Cookie の値を入れる', async () => {
    document.cookie = 'session-id=123-4567-890';
    document.cookie = 'other=zzz';
    const calls = mockFetch(() => ({ status: 200, body: { data: [] } }));
    await request('/nodes');
    expect((calls[0].init?.headers as Record<string, string>)['x-amzn-sessionid']).toBe('123-4567-890');
  });

  it('拡張子の条件が効けばそのまま使う', async () => {
    resetClientState(null);
    const calls = mockFetch(() => ({ status: 200, body: { count: 1, data: [node('a', 'a.NEF')] } }));
    const page = await searchByCategory('raw');
    expect(page.items.map((i) => i.id)).toEqual(['a']);
    expect(extensionFilterState()).toBe(true);
    expect(calls[0].url.searchParams.get('filters')).toContain('extension:(nef OR');
  });

  it('400 なら手元で絞り込む方式に切り替える', async () => {
    resetClientState(null);
    mockFetch((u) =>
      u.searchParams.get('filters')!.includes('extension')
        ? { status: 400, body: { message: 'Invalid filter' } }
        : { status: 200, body: { count: 3, data: [node('a', 'a.NEF'), node('b', 'b.jpg'), node('c', 'c.cr2')] } },
    );
    const page = await searchByCategory('raw');
    expect(page.items.map((i) => i.id)).toEqual(['a', 'c']);
    expect(extensionFilterState()).toBe(false);
  });

  it('条件が無視されて他の拡張子が混ざったら切り替える', async () => {
    resetClientState(null);
    mockFetch(() => ({ status: 200, body: { count: 2, data: [node('a', 'a.NEF'), node('b', 'b.jpg')] } }));
    const page = await searchByCategory('jpg');
    expect(page.items.map((i) => i.id)).toEqual(['b']);
    expect(extensionFilterState()).toBe(false);
  });
});
