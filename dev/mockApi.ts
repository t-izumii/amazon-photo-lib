/**
 * 確認用ページ（npm run dev:mock）だけで使うモックAPI。拡張のビルドには入らない。
 * 旧 Amazon Drive API の形（data / count、offset・limit）をまねている。
 */
import type { DriveNode } from '../src/api/types';

const ROOT = 'root000000';
const nodes = new Map<string, DriveNode>();
let seq = 1;

function add(name: string, kind: 'FILE' | 'FOLDER', parent: string | null, extra: Partial<DriveNode> = {}): DriveNode {
  const id = `n${String(seq++).padStart(9, '0')}`;
  const n: DriveNode = { id, name, kind, parents: parent ? [parent] : [], status: 'AVAILABLE', ownerId: 'OWNER', ...extra };
  nodes.set(id, n);
  return n;
}

function photo(name: string, parent: string, date: Date, size: number) {
  const ext = name.split('.').pop()!.toLowerCase();
  const video = ext === 'mp4';
  // 3枚に1枚は縦位置（サムネイルのモックも同じ規則で縦長にする）
  const portrait = seq % 3 === 0;
  const [width, height] = portrait ? [4000, 6000] : [6000, 4000];
  return add(name, 'FILE', parent, {
    contentProperties: {
      size,
      extension: ext,
      contentType: video ? 'video/mp4' : ext === 'jpg' ? 'image/jpeg' : `image/x-${ext}`,
      contentDate: date.toISOString(),
      image: video ? undefined : { make: 'NIKON CORPORATION', model: 'NIKON Z 6_2', dateTimeOriginal: date.toISOString(), width, height },
    },
  });
}

export function seed(): void {
  nodes.set(ROOT, { id: ROOT, name: '', kind: 'FOLDER', parents: [], status: 'AVAILABLE', isRoot: true, ownerId: 'OWNER' });
  const trip = add('2024 北海道旅行', 'FOLDER', ROOT);
  const family = add('家族', 'FOLDER', ROOT);
  add('2023', 'FOLDER', family.id);
  const kids = add('子ども', 'FOLDER', family.id);
  add('運動会', 'FOLDER', kids.id);
  add('整理済み', 'FOLDER', ROOT);
  const day1 = add('Day1', 'FOLDER', trip.id);
  add('DSC_0001.jpg', 'FILE', day1.id);

  // 1,000枚くらい：RAW+JPG のペア、RAW だけ、JPG だけ、HEIC、動画
  let t = new Date('2024-08-20T10:00:00Z').getTime();
  for (let i = 1; i <= 420; i++) {
    t -= 3600_000 * 3;
    const d = new Date(t);
    const base = `DSC_${String(i).padStart(4, '0')}`;
    if (i % 7 !== 0) photo(`${base}.NEF`, trip.id, d, 25_000_000 + i * 1000);
    if (i % 5 !== 0) photo(`${base}.JPG`, trip.id, d, 8_000_000 + i * 1000);
    if (i % 40 === 0) photo(`IMG_${i}.HEIC`, trip.id, d, 3_000_000);
    if (i % 60 === 0) photo(`MOV_${i}.mp4`, trip.id, d, 120_000_000);
  }
  for (let i = 1; i <= 30; i++) photo(`family_${i}.jpg`, family.id, new Date(2023, i % 12, 1), 4_000_000);

  // 既存のアルバム（「写真を追加」の確認用）
  const album = add(MOCK_ALBUM_NAME, 'FOLDER', null, { kind: 'VISUAL_COLLECTION', createdDate: '2025-10-18T09:00:00Z' });
  albums.set(album.id, []);
  mockAlbumId = album.id;
}

export const MOCK_ALBUM_NAME = 'テスト用アルバム';
export let mockAlbumId = '';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** アルバムID → 入っている写真のID（確認用に window.__mockAlbums で見られる） */
export const albums = new Map<string, string[]>();
(globalThis as { __mockAlbums?: unknown }).__mockAlbums = albums;

function children(id: string, foldersOnly: boolean): DriveNode[] {
  return [...nodes.values()].filter((n) => n.parents.includes(id) && n.status === 'AVAILABLE' && (!foldersOnly || n.kind === 'FOLDER'));
}

function page<T>(all: T[], u: URL) {
  const offset = Number(u.searchParams.get('offset') ?? 0);
  const limit = Number(u.searchParams.get('limit') ?? 200);
  return { count: all.length, data: all.slice(offset, offset + limit) };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function mockFetch(input: string, init?: RequestInit): Promise<Response> {
  await sleep(80 + Math.random() * 120);
  const u = new URL(input);
  const path = u.pathname.replace(/^\/drive\/v1/, '');
  const method = init?.method ?? 'GET';
  const body = init?.body ? JSON.parse(init.body as string) : undefined;
  let m: RegExpExecArray | null;

  if (method === 'GET' && path === '/nodes' && u.searchParams.get('filters') === 'isRoot:true') return json({ count: 1, data: [nodes.get(ROOT)] });
  if (method === 'GET' && (m = /^\/nodes\/([^/]+)\/children$/.exec(path))) {
    const foldersOnly = u.searchParams.get('filters') === 'kind:FOLDER';
    return json(page(children(m[1], foldersOnly), u));
  }
  if (method === 'GET' && (m = /^\/nodes\/([^/]+)$/.exec(path))) {
    const n = nodes.get(m[1]);
    return n ? json(n) : json({ message: 'not found' }, 404);
  }
  if (method === 'GET' && path === '/search') {
    const f = u.searchParams.get('filters') ?? '';
    let all = [...nodes.values()].filter((n) => n.kind === 'FILE' && n.status === 'AVAILABLE' && !n.contentProperties?.contentType?.startsWith('video'));
    const ext = /extension:\(([^)]+)\)/.exec(f);
    if (ext) {
      const set = new Set(ext[1].split(' OR '));
      all = all.filter((n) => set.has(n.contentProperties?.extension ?? ''));
    }
    const year = /timeYear:\((\d+)\)/.exec(f);
    if (year) all = all.filter((n) => !!n.contentProperties?.contentDate && new Date(n.contentProperties.contentDate).getFullYear() === Number(year[1]));
    const month = /timeMonth:\((\d+)\)/.exec(f);
    if (month) all = all.filter((n) => !!n.contentProperties?.contentDate && new Date(n.contentProperties.contentDate).getMonth() + 1 === Number(month[1]));
    all.sort((a, b) => (b.contentProperties?.contentDate ?? '').localeCompare(a.contentProperties?.contentDate ?? ''));
    const res = page(all, u) as Record<string, unknown>;
    if (u.searchParams.get('groupByForTime') === 'month') {
      // 実際のサーバーと同じく、古い順の 'YYYY-MM' と件数。撮影日なしは '1000-01'
      const byMonth = new Map<string, number>();
      for (const n of all) {
        const iso = n.contentProperties?.contentDate;
        const d = iso ? new Date(iso) : null;
        const k = d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : '1000-01';
        byMonth.set(k, (byMonth.get(k) ?? 0) + 1);
      }
      res.aggregations = { time: [...byMonth].sort((x, y) => x[0].localeCompare(y[0])).map(([match, count]) => ({ match, count })) };
    }
    return json(res);
  }
  if (method === 'PATCH' && path === '/trash') {
    // 実際のサーバーと同じく、対象がなくても 202 を返し、失敗は errorMap に入れる
    const errorMap: Record<string, number> = {};
    for (const id of body.value as string[]) {
      const n = nodes.get(id);
      if (n) n.status = body.op === 'add' ? 'TRASH' : 'AVAILABLE';
      else errorMap[id] = 404;
    }
    return json({ errorMap }, 202);
  }
  if (method === 'POST' && path === '/nodes' && body.kind === 'VISUAL_COLLECTION') {
    const album = add(body.name, 'FOLDER', null, { kind: 'VISUAL_COLLECTION' });
    albums.set(album.id, []);
    return json(album, 201);
  }
  if (method === 'PATCH' && (m = /^\/nodes\/([^/]+)\/children$/.exec(path)) && body.op === 'add') {
    const members = albums.get(m[1]);
    if (!members) return json({ code: 'NODE_NOT_FOUND', message: 'ITEM_DOES_NOT_EXIST' }, 404);
    // 実際の返し方は未確認。ゴミ箱と同じく、見つからない ID は errorMap に入れる
    const errorMap: Record<string, number> = {};
    for (const v of body.value as string[]) {
      const id = v.includes(':') ? v.split(':')[1] : v;
      if (nodes.has(id)) members.push(id);
      else errorMap[v] = 404;
    }
    // 作成後はアルバムの画面へ移ってページが読み直されるので、確認用に sessionStorage にも残す
    sessionStorage.setItem('mockAlbums', JSON.stringify([...albums].map(([id, ids]) => ({ id, name: nodes.get(id)?.name, ids }))));
    return json(Object.keys(errorMap).length ? { errorMap } : {});
  }
  if (method === 'POST' && (m = /^\/nodes\/([^/]+)\/children$/.exec(path)) && !nodes.has(m[1])) {
    return json({ code: 'NODE_NOT_FOUND', message: 'ITEM_DOES_NOT_EXIST' }, 404);
  }
  if (method === 'POST' && (m = /^\/nodes\/([^/]+)\/children$/.exec(path))) {
    const n = nodes.get(body.childId);
    if (!n) return json({ code: 'NODE_NOT_FOUND', message: 'ITEM_DOES_NOT_EXIST' }, 404);
    if (children(m[1], false).some((c) => c.name === n.name)) return json({ code: 'NAME_ALREADY_EXISTS', message: 'Node with the name already exists' }, 409);
    n.parents = n.parents.filter((p) => p !== body.fromParent).concat(m[1]);
    return json(n);
  }
  return json({ message: `mock: 未対応 ${method} ${path}` }, 400);
}
