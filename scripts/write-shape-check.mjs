/**
 * 書き込み系 API の「形」だけを確かめる（開発用。capture.mjs と同じプロファイルを使う）。
 *
 *   node scripts/write-shape-check.mjs <プロファイルの保存先> <結果の保存先.json>
 *
 * 存在しないノードID（送る前に GET で 404 になることを確かめる）を対象に、
 * ゴミ箱へ移動・ゴミ箱から戻す・フォルダ間の移動のリクエストを送る。対象がないので、写真もフォルダも変わらない。
 * サーバーが「対象が見つからない」と返せば、エンドポイント・メソッド・ヘッダー・ボディの形は受け付けられている。
 * 401 / 403 / 405 などなら形か認証が違う。
 */
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';

const [profileDir, outFile] = process.argv.slice(2);
const FAKE_ID = 'zzzzzzzzzzzzzzzzzzzzzz'; // 22文字。実際のノードIDと同じ長さだが存在しない

const context = await chromium.launchPersistentContext(profileDir, { channel: 'chrome', headless: false, viewport: null });
const page = context.pages()[0] ?? (await context.newPage());
const sidPromise = new Promise((resolve) => {
  context.on('request', async (req) => {
    if (!/\/drive\/v1\//.test(req.url())) return;
    const h = await req.allHeaders();
    if (h['x-amzn-sessionid']) resolve(h['x-amzn-sessionid']);
  });
});
await page.goto('https://www.amazon.co.jp/photos/folders');
const sid = await Promise.race([sidPromise, new Promise((r) => setTimeout(() => r(null), 120_000))]);
if (!sid) {
  writeFileSync(outFile, JSON.stringify({ error: 'セッションのヘッダーを捕まえられなかった' }));
  await context.close();
  process.exit(1);
}

const result = await page.evaluate(
  async ({ sid, FAKE_ID }) => {
    const BASE = { asset: 'ALL', tempLink: 'false', resourceVersion: 'V2', ContentType: 'JSON' };
    const H = { Accept: 'application/json', 'x-amzn-sessionid': sid };
    const call = async (method, path, { params = {}, body } = {}) => {
      const u = new URL('/drive/v1' + path, location.origin);
      if (method === 'GET') for (const [k, v] of Object.entries({ ...BASE, ...params })) u.searchParams.set(k, v);
      const res = await fetch(u, {
        method,
        credentials: 'same-origin',
        headers: body ? { ...H, 'Content-Type': 'application/json' } : H,
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      return { status: res.status, body: text.slice(0, 400), raw: text };
    };
    const out = {};
    // 0. 偽のIDが本当に存在しないことを確かめる。存在したら書き込みは送らない
    out.fakeExists = await call('GET', `/nodes/${FAKE_ID}`);
    if (out.fakeExists.status !== 404) {
      out.aborted = '偽のIDが 404 にならなかったので、書き込みは送らない';
      delete out.fakeExists.raw;
      return out;
    }
    const root = JSON.parse((await call('GET', '/nodes', { params: { filters: 'isRoot:true' } })).raw);
    const rootId = root.data[0].id;
    const folders = JSON.parse((await call('GET', `/nodes/${rootId}/children`, { params: { filters: 'kind:FOLDER', limit: '1' } })).raw);
    const folderId = folders.data[0]?.id;
    out.trashList = await call('GET', '/trash', { params: { limit: '1', filters: 'kind:(FILE* OR FOLDER*) AND status:(TRASH*)' } });
    out.trashList.body = out.trashList.body.slice(0, 120);

    out.trashAdd = await call('PATCH', '/trash', {
      body: { recurse: 'true', op: 'add', conflictResolution: 'RENAME', value: [FAKE_ID], resourceVersion: 'V2', ContentType: 'JSON' },
    });
    out.trashRemove = await call('PATCH', '/trash', {
      body: { op: 'remove', conflictResolution: 'RENAME', value: [FAKE_ID], resourceVersion: 'V2', ContentType: 'JSON' },
    });
    if (folderId) {
      out.move = await call('POST', `/nodes/${folderId}/children`, {
        body: { childId: FAKE_ID, toParent: folderId, fromParent: rootId, resourceVersion: 'V2', ContentType: 'JSON' },
      });
    }
    // セッションのヘッダーなしの書き込みが拒否されるか（形の確認用）
    out.trashAddWithoutSession = await (async () => {
      const res = await fetch(new URL('/drive/v1/trash', location.origin), {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ recurse: 'true', op: 'add', conflictResolution: 'RENAME', value: [FAKE_ID], resourceVersion: 'V2', ContentType: 'JSON' }),
      });
      return { status: res.status, body: (await res.text()).slice(0, 200) };
    })();
    for (const v of Object.values(out)) if (v && typeof v === 'object') delete v.raw;
    return out;
  },
  { sid, FAKE_ID },
);
writeFileSync(outFile, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 1));
await context.close();
