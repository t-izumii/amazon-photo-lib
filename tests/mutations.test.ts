import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deps, resetClientState } from '../src/api/client';
import { MAX_ITEMS_PER_OPERATION, runBatch, TooManyItemsError } from '../src/api/mutations';
import { readOpLog } from '../src/core/oplog';
import { clearMemoryStorage } from '../src/core/storage';

const t = (id: string) => ({ id, name: `${id}.jpg`, parentId: 'from' });

beforeEach(() => {
  resetClientState();
  clearMemoryStorage();
  deps.sleep = vi.fn(async () => undefined);
});

describe('runBatch', () => {
  it('ゴミ箱へ移動は PATCH /trash に op:add で1件ずつ送り、記録を残す', async () => {
    const bodies: any[] = [];
    deps.fetch = vi.fn(async (input: string, init?: RequestInit) => {
      expect(new URL(input).pathname).toBe('/drive/v1/trash');
      expect(init?.method).toBe('PATCH');
      bodies.push(JSON.parse(init!.body as string));
      return new Response('{}', { status: 200 });
    }) as typeof deps.fetch;
    const progress: number[] = [];
    const r = await runBatch({ op: 'trash' }, [t('a'), t('b'), t('c')], { onProgress: (p) => progress.push(p.done) });
    expect(r.succeeded.length).toBe(3);
    expect(bodies.map((b) => b.value[0]).sort()).toEqual(['a', 'b', 'c']);
    expect(bodies[0]).toMatchObject({ op: 'add', recurse: 'true', resourceVersion: 'V2' });
    expect(progress.at(-1)).toBe(3);
    const log = await readOpLog();
    expect(log.map((l) => l.id).sort()).toEqual(['a', 'b', 'c']);
    expect(log[0]).toMatchObject({ op: 'trash', fromParent: 'from' });
  });

  it('同時に送るのは2件まで', async () => {
    let active = 0;
    let peak = 0;
    deps.fetch = vi.fn(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return new Response('{}', { status: 200 });
    }) as typeof deps.fetch;
    await runBatch({ op: 'trash' }, Array.from({ length: 8 }, (_, i) => t(`n${i}`)));
    expect(peak).toBe(2);
  });

  it('途中で失敗しても続け、失敗した分を返す', async () => {
    deps.fetch = vi.fn(async (_: string, init?: RequestInit) => {
      const id = JSON.parse(init!.body as string).value[0];
      return new Response('', { status: id === 'b' ? 404 : 200 });
    }) as typeof deps.fetch;
    const r = await runBatch({ op: 'trash' }, [t('a'), t('b'), t('c')]);
    expect(r.succeeded.map((x) => x.id).sort()).toEqual(['a', 'c']);
    expect(r.failed.map((x) => x.target.id)).toEqual(['b']);
  });

  it('PATCH /trash が 202 でも errorMap に自分の ID があれば失敗にする（実際のサーバーの返し方）', async () => {
    deps.fetch = vi.fn(async (_: string, init?: RequestInit) => {
      const id = JSON.parse(init!.body as string).value[0];
      const body = id === 'b' ? { errorMap: { b: 404 } } : { errorMap: {} };
      return new Response(JSON.stringify(body), { status: 202 });
    }) as typeof deps.fetch;
    const done: Array<[string, string]> = [];
    const r = await runBatch({ op: 'trash' }, [t('a'), t('b'), t('c')], { onItemDone: (x, o) => done.push([x.id, o]) });
    expect(r.succeeded.map((x) => x.id).sort()).toEqual(['a', 'c']);
    expect(r.failed.map((x) => x.target.id)).toEqual(['b']);
    expect(r.failed[0].message).toContain('見つかりません');
    expect(done).toContainEqual(['b', 'failed']);
    const log = await readOpLog();
    expect(log.map((l) => l.id).sort()).toEqual(['a', 'c']);
  });

  it('ゴミ箱から戻すときも errorMap を見る', async () => {
    deps.fetch = vi.fn(async (_: string, init?: RequestInit) => {
      const body = JSON.parse(init!.body as string);
      expect(body.op).toBe('remove');
      return new Response(JSON.stringify({ errorMap: { [body.value[0]]: 404 } }), { status: 202 });
    }) as typeof deps.fetch;
    const r = await runBatch({ op: 'restore' }, [t('a')]);
    expect(r.succeeded).toEqual([]);
    expect(r.failed.map((x) => x.target.id)).toEqual(['a']);
  });

  it('移動先に同名があれば（409）スキップする', async () => {
    deps.fetch = vi.fn(async (input: string, init?: RequestInit) => {
      expect(new URL(input).pathname).toBe('/drive/v1/nodes/to/children');
      const body = JSON.parse(init!.body as string);
      expect(body).toMatchObject({ fromParent: 'from', toParent: 'to', resourceVersion: 'V2' });
      return new Response('{"message":"conflict"}', { status: body.childId === 'b' ? 409 : 200 });
    }) as typeof deps.fetch;
    const r = await runBatch({ op: 'move', toParentId: 'to' }, [t('a'), t('b')]);
    expect(r.succeeded.map((x) => x.id)).toEqual(['a']);
    expect(r.skipped.map((x) => x.target.id)).toEqual(['b']);
  });

  it('本文の code が NAME_ALREADY_EXISTS なら、状態が 409 でなくても同名としてスキップする', async () => {
    deps.fetch = vi.fn(async (_: string, init?: RequestInit) => {
      const body = JSON.parse(init!.body as string);
      if (body.childId === 'b') return new Response('{"code":"NAME_ALREADY_EXISTS","message":"Node with the name already exists"}', { status: 400 });
      return new Response('{}', { status: 200 });
    }) as typeof deps.fetch;
    const r = await runBatch({ op: 'move', toParentId: 'to' }, [t('a'), t('b')]);
    expect(r.succeeded.map((x) => x.id)).toEqual(['a']);
    expect(r.skipped.map((x) => x.target.id)).toEqual(['b']);
    expect(r.failed).toEqual([]);
  });

  it('ゴミ箱のボディは元の画面と同じ項目にする（filters なし、戻すときは recurse なし）', async () => {
    const bodies: any[] = [];
    deps.fetch = vi.fn(async (_: string, init?: RequestInit) => {
      bodies.push(JSON.parse(init!.body as string));
      return new Response('{"errorMap":{}}', { status: 202 });
    }) as typeof deps.fetch;
    await runBatch({ op: 'trash' }, [t('a')]);
    await runBatch({ op: 'restore' }, [t('a')]);
    expect(bodies[0]).toEqual({ recurse: 'true', op: 'add', conflictResolution: 'RENAME', value: ['a'], resourceVersion: 'V2', ContentType: 'JSON' });
    expect(bodies[1]).toEqual({ op: 'remove', conflictResolution: 'RENAME', value: ['a'], resourceVersion: 'V2', ContentType: 'JSON' });
  });

  it('結果が分からないときは状態を取り直し、終わっていれば再送しない', async () => {
    const writes: string[] = [];
    deps.fetch = vi.fn(async (input: string, init?: RequestInit) => {
      const u = new URL(input);
      if (init?.method === 'PATCH') {
        writes.push(JSON.parse(init.body as string).value[0]);
        throw new TypeError('Failed to fetch');
      }
      // GET /nodes/{id}
      const id = u.pathname.split('/').pop();
      return new Response(JSON.stringify({ id, name: 'x', kind: 'FILE', parents: [], status: id === 'done' ? 'TRASH' : 'AVAILABLE' }), { status: 200 });
    }) as typeof deps.fetch;
    const r = await runBatch({ op: 'trash' }, [t('done'), t('notdone')]);
    expect(writes.filter((w) => w === 'done').length).toBe(1);
    expect(writes.filter((w) => w === 'notdone').length).toBe(2);
    expect(r.succeeded.map((x) => x.id)).toEqual(['done']);
    expect(r.failed.map((x) => x.target.id)).toEqual(['notdone']);
  });

  it('中断したら残りを送らない', async () => {
    const ctrl = new AbortController();
    let n = 0;
    deps.fetch = vi.fn(async () => {
      if (++n === 2) ctrl.abort();
      return new Response('{}', { status: 200 });
    }) as typeof deps.fetch;
    const r = await runBatch({ op: 'trash' }, Array.from({ length: 10 }, (_, i) => t(`n${i}`)), { signal: ctrl.signal });
    expect(r.aborted).toBe(true);
    expect(n).toBeLessThan(10);
  });

  it('500件を超えたら送らない・自分自身へは移動しない', async () => {
    deps.fetch = vi.fn() as unknown as typeof deps.fetch;
    const many = Array.from({ length: MAX_ITEMS_PER_OPERATION + 1 }, (_, i) => t(`n${i}`));
    await expect(runBatch({ op: 'trash' }, many)).rejects.toBeInstanceOf(TooManyItemsError);
    await expect(runBatch({ op: 'move', toParentId: 'a' }, [t('a')])).rejects.toThrow('自分自身');
    expect(deps.fetch).not.toHaveBeenCalled();
  });
});

describe('アルバム', () => {
  const ft = (id: string) => ({ id, name: `${id}.jpg`, parentId: 'from', ownerId: 'OWNER' });

  it('アルバムの作成は POST /nodes に kind: VISUAL_COLLECTION と名前を送る', async () => {
    const { createAlbum } = await import('../src/api/mutations');
    let sent: any;
    deps.fetch = vi.fn(async (input: string, init?: RequestInit) => {
      expect(new URL(input).pathname).toBe('/drive/v1/nodes');
      expect(init?.method).toBe('POST');
      sent = JSON.parse(init!.body as string);
      return new Response(JSON.stringify({ id: 'album1', name: sent.name, kind: 'VISUAL_COLLECTION', parents: [] }), { status: 201 });
    }) as typeof deps.fetch;
    const album = await createAlbum('旅行');
    expect(album.id).toBe('album1');
    expect(sent).toMatchObject({ kind: 'VISUAL_COLLECTION', name: '旅行', resourceVersion: 'V2' });
  });

  it('写真は 25 件ずつ、1つずつ順に「所有者ID:ノードID」で追加し、記録を残す', async () => {
    const { addToAlbum } = await import('../src/api/mutations');
    const calls: string[][] = [];
    let active = 0;
    let peak = 0;
    deps.fetch = vi.fn(async (input: string, init?: RequestInit) => {
      expect(new URL(input).pathname).toBe('/drive/v1/nodes/album1/children');
      expect(init?.method).toBe('PATCH');
      const body = JSON.parse(init!.body as string);
      expect(body.op).toBe('add');
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 2));
      active--;
      calls.push(body.value);
      return new Response('{}', { status: 200 });
    }) as typeof deps.fetch;
    const targets = Array.from({ length: 60 }, (_, i) => ft(`p${i}`));
    const progress: number[] = [];
    const r = await addToAlbum('album1', targets, { onProgress: (p) => progress.push(p.done) });
    expect(calls.map((c) => c.length)).toEqual([25, 25, 10]);
    expect(calls[0][0]).toBe('OWNER:p0');
    expect(peak).toBe(1);
    expect(r.succeeded.length).toBe(60);
    expect(progress).toEqual([0, 25, 50, 60]);
    const log = await readOpLog();
    expect(log.length).toBe(60);
    expect(log[0]).toMatchObject({ op: 'album-add', toParent: 'album1' });
  });

  it('errorMap にある写真だけを失敗にする（キーは所有者ID付きでも ID だけでもよい）', async () => {
    const { addToAlbum } = await import('../src/api/mutations');
    deps.fetch = vi.fn(async () => new Response(JSON.stringify({ errorMap: { 'OWNER:b': 404, c: 403 } }), { status: 202 })) as typeof deps.fetch;
    const r = await addToAlbum('album1', [ft('a'), ft('b'), ft('c')]);
    expect(r.succeeded.map((x) => x.id)).toEqual(['a']);
    expect(r.failed.map((x) => x.target.id)).toEqual(['b', 'c']);
  });

  it('結果が分からない失敗は送り直さず、その25件を失敗として知らせて次へ進む', async () => {
    const { addToAlbum } = await import('../src/api/mutations');
    let n = 0;
    deps.fetch = vi.fn(async () => {
      n++;
      if (n === 1) throw new TypeError('Failed to fetch');
      return new Response('{}', { status: 200 });
    }) as typeof deps.fetch;
    const r = await addToAlbum('album1', Array.from({ length: 30 }, (_, i) => ft(`p${i}`)));
    expect(n).toBe(2);
    expect(r.failed.length).toBe(25);
    expect(r.failed[0].message).toContain('アルバムを開いて確かめてください');
    expect(r.succeeded.length).toBe(5);
  });

  it('中断したら残りは送らない', async () => {
    const { addToAlbum } = await import('../src/api/mutations');
    const ctrl = new AbortController();
    let n = 0;
    deps.fetch = vi.fn(async () => {
      n++;
      ctrl.abort();
      return new Response('{}', { status: 200 });
    }) as typeof deps.fetch;
    const r = await addToAlbum('album1', Array.from({ length: 60 }, (_, i) => ft(`p${i}`)), { signal: ctrl.signal });
    expect(n).toBe(1);
    expect(r.aborted).toBe(true);
    expect(r.succeeded.length).toBe(25);
  });

  it('500 件を超えたら送らない', async () => {
    const { addToAlbum } = await import('../src/api/mutations');
    deps.fetch = vi.fn() as unknown as typeof deps.fetch;
    await expect(addToAlbum('album1', Array.from({ length: MAX_ITEMS_PER_OPERATION + 1 }, (_, i) => ft(`p${i}`)))).rejects.toBeInstanceOf(TooManyItemsError);
    expect(deps.fetch).not.toHaveBeenCalled();
  });
});
