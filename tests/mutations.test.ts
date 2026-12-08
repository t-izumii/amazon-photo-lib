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
