/**
 * Amazon Photos の元の画面が送っている通信を記録して、内部APIの形を確かめるスクリプト（開発用）。
 *
 *   node scripts/capture.mjs <プロファイルの保存先> <結果の保存先.json>
 *
 * - インストール済みの Chrome を Playwright で起動する。ログインは人が窓の中で行う（このスクリプトは入力しない）
 * - /drive/ とサムネイルへのリクエストを記録する。ヘッダーは「名前」だけを残し、値は保存しない
 * - ログインを確認できたら、元の画面と同じヘッダーを付けて読み取り（GET）だけの確認を行う
 * - 窓を閉じるか、15分たつと結果を書き出して終わる
 */
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';

const [profileDir, outFile] = process.argv.slice(2);
if (!profileDir || !outFile) {
  console.error('使い方: node scripts/capture.mjs <プロファイルの保存先> <結果の保存先.json>');
  process.exit(1);
}

const START_URL = 'https://www.amazon.co.jp/photos/all';
const MAX_MS = 15 * 60 * 1000;
const RAW = ['nef', 'nrw', 'cr2', 'cr3', 'crw', 'arw', 'srf', 'sr2', 'orf', 'dng', 'raf', 'rw2', 'pef', 'srw', 'erf', 'mrw', 'kdc', '3fr', 'iiq'];

const result = { startedAt: new Date().toISOString(), pageUrls: [], requests: [], probe: null, notes: [] };
const seenPatterns = new Map();
/** 元の画面が付けていた x- 系ヘッダー（値はメモリにだけ持ち、ファイルには書かない） */
let appHeaders = null;
let loggedIn = false;
let probing = false;
let finished = false;

const idPattern = /[A-Za-z0-9_-]{15,}/g;
const isInteresting = (url) => /\/drive\/|thumbnail/.test(url);

function summarizeJson(json) {
  if (!json || typeof json !== 'object') return { type: typeof json };
  const first = Array.isArray(json.data) ? json.data[0] : json.id ? json : undefined;
  return {
    topKeys: Object.keys(json),
    count: json.count,
    hasNextToken: 'nextToken' in json,
    dataLength: Array.isArray(json.data) ? json.data.length : undefined,
    firstNode: first && {
      keys: Object.keys(first),
      kind: first.kind,
      status: first.status,
      name: first.name,
      parents: first.parents,
      contentPropertiesKeys: first.contentProperties && Object.keys(first.contentProperties),
      imageKeys: first.contentProperties?.image && Object.keys(first.contentProperties.image),
      extension: first.contentProperties?.extension,
      contentDate: first.contentProperties?.contentDate,
      model: first.contentProperties?.image?.model,
    },
  };
}

async function onResponse(res) {
  const req = res.request();
  const url = req.url();
  if (!isInteresting(url)) return;
  const u = new URL(url);
  const method = req.method();
  const pattern = `${method} ${u.host}${u.pathname.replace(idPattern, '{id}')} ?${[...u.searchParams.keys()].sort().join(',')}`;
  const n = seenPatterns.get(pattern) ?? 0;
  seenPatterns.set(pattern, n + 1);
  const isWrite = method !== 'GET';
  if (n >= 3 && !isWrite) return; // 同じ形は3件まで

  const headers = await req.allHeaders();
  const headerNames = Object.keys(headers).sort();
  const entry = {
    pattern,
    method,
    host: u.host,
    path: u.pathname,
    params: Object.fromEntries(u.searchParams),
    headerNames,
    status: res.status(),
    contentType: res.headers()['content-type'],
  };
  if (isWrite) entry.postData = req.postData();
  if (u.pathname.startsWith('/drive/') && (res.headers()['content-type'] ?? '').includes('json')) {
    try {
      entry.response = summarizeJson(await res.json());
    } catch {
      entry.response = 'JSON を読めなかった';
    }
  }
  result.requests.push(entry);

  // ログインでき、元の画面の API 呼び出しが通ったら、同じヘッダーで確認を走らせる
  if (u.pathname.startsWith('/drive/v1/') && method === 'GET' && res.status() === 200 && !loggedIn) {
    loggedIn = true;
    appHeaders = Object.fromEntries(Object.entries(headers).filter(([k]) => /^x-|csrf|anti/i.test(k) && k !== 'x-client-data'));
    result.appXHeaderNames = Object.keys(appHeaders);
    console.log(`[capture] ログインを確認。元の画面が付けている x- 系ヘッダー: ${Object.keys(appHeaders).join(', ') || '（なし）'}`);
    void runProbe(res.frame().page());
  }
}

/** 元の画面と同じヘッダーで、読み取りだけの確認をする（ページの中で fetch） */
async function runProbe(page) {
  if (probing) return;
  probing = true;
  try {
    result.probe = await page.evaluate(
      async ({ headers, RAW }) => {
        const BASE_PARAMS = { asset: 'ALL', tempLink: 'false', resourceVersion: 'V2', ContentType: 'JSON' };
        const out = {};
        const get = async (path, params = {}, useHeaders = true) => {
          const u = new URL('/drive/v1' + path, location.origin);
          for (const [k, v] of Object.entries({ ...BASE_PARAMS, ...params })) u.searchParams.set(k, v);
          const res = await fetch(u, { credentials: 'same-origin', headers: { Accept: 'application/json', ...(useHeaders ? headers : {}) } });
          const text = await res.text();
          let json = null;
          try { json = JSON.parse(text); } catch {}
          return { status: res.status, json, text: json ? undefined : text.slice(0, 200) };
        };
        const shape = (r) => ({
          status: r.status,
          topKeys: r.json && typeof r.json === 'object' ? Object.keys(r.json) : undefined,
          count: r.json?.count,
          hasNextToken: !!r.json?.nextToken,
          dataLength: Array.isArray(r.json?.data) ? r.json.data.length : undefined,
          error: r.status >= 400 ? JSON.stringify(r.json ?? r.text).slice(0, 300) : undefined,
        });
        const exts = (r) => [...new Set((r.json?.data ?? []).map((n) => (n.contentProperties?.extension ?? n.name?.split('.').pop() ?? '').toLowerCase()))];

        out.withoutHeaders = shape(await get('/nodes', { filters: 'isRoot:true' }, false));
        const root = await get('/nodes', { filters: 'isRoot:true' });
        out.root = shape(root);
        const rootNode = root.json?.data?.[0];
        if (!rootNode) return out;
        out.rootNodeKeys = Object.keys(rootNode);
        out.hasOwnerId = !!rootNode.ownerId;
        out.children = shape(await get(`/nodes/${rootNode.id}/children`, { limit: '5', offset: '0' }));
        const p2 = await get(`/nodes/${rootNode.id}/children`, { limit: '5', offset: '5' });
        out.childrenOffset5 = shape(p2);
        const fo = await get(`/nodes/${rootNode.id}/children`, { limit: '5', filters: 'kind:FOLDER' });
        out.childrenFoldersOnly = { ...shape(fo), kinds: fo.json?.data?.map((n) => n.kind) };
        const firstFolder = fo.json?.data?.find((n) => n.kind === 'FOLDER');
        if (firstFolder) {
          const one = await get(`/nodes/${firstFolder.id}`);
          out.getNode = { ...shape(one), keys: one.json && Object.keys(one.json), parents: one.json?.parents };
        }
        const plain = await get('/search', { filters: 'type:(PHOTOS)', limit: '5', offset: '0', lowResThumbnail: 'true', searchContext: 'customer', sort: "['contentProperties.contentDate DESC']" });
        out.search = { ...shape(plain), extensions: exts(plain) };
        const variants = {
          raw19: `type:(PHOTOS) AND extension:(${RAW.join(' OR ')})`,
          raw4: 'type:(PHOTOS) AND extension:(nef OR cr2 OR cr3 OR arw)',
          jpg: 'type:(PHOTOS) AND extension:(jpg OR jpeg)',
          jpgContentProps: 'type:(PHOTOS) AND contentProperties.extension:(jpg OR jpeg)',
        };
        out.extensionFilters = {};
        for (const [k, filters] of Object.entries(variants)) {
          const r = await get('/search', { filters, limit: '20', offset: '0', lowResThumbnail: 'true', searchContext: 'customer' });
          out.extensionFilters[k] = { ...shape(r), extensions: exts(r) };
        }
        out.timeYear = shape(await get('/search', { filters: `type:(PHOTOS) AND timeYear:(${new Date().getFullYear()})`, limit: '1', lowResThumbnail: 'true', searchContext: 'customer' }));

        const loadImg = (src) => new Promise((resolve) => {
          const img = new Image();
          img.onload = () => resolve({ ok: true, w: img.naturalWidth, h: img.naturalHeight });
          img.onerror = () => resolve({ ok: false });
          img.src = src;
        });
        const photo = plain.json?.data?.[0];
        if (photo) {
          const host = 'https://thumbnails-photos.amazon.co.jp';
          out.thumbnail = {
            viewBox240: await loadImg(`${host}/v1/thumbnail/${photo.id}?viewBox=240&ownerId=${rootNode.ownerId}`),
            viewBox800: await loadImg(`${host}/v1/thumbnail/${photo.id}?viewBox=800&ownerId=${rootNode.ownerId}`),
            noOwner: await loadImg(`${host}/v1/thumbnail/${photo.id}?viewBox=240`),
          };
        }
        const rawRes = await get('/search', { filters: 'type:(PHOTOS) AND extension:(nef OR cr2 OR cr3 OR arw OR dng OR orf OR raf OR rw2)', limit: '5', lowResThumbnail: 'true', searchContext: 'customer' });
        const raws = (rawRes.json?.data ?? []).filter((n) => RAW.includes((n.contentProperties?.extension ?? n.name.split('.').pop()).toLowerCase()));
        out.rawThumbnails = [];
        for (const n of raws.slice(0, 3)) {
          out.rawThumbnails.push({ name: n.name, model: n.contentProperties?.image?.model, ...(await loadImg(`https://thumbnails-photos.amazon.co.jp/v1/thumbnail/${n.id}?viewBox=240&ownerId=${rootNode.ownerId}`)) });
        }
        return out;
      },
      { headers: appHeaders ?? {}, RAW },
    );
    console.log('[capture] 読み取りの確認が終わりました。フォルダを開くと、その通信も記録します。終わったら窓を閉じてください。');
  } catch (e) {
    result.notes.push(`確認中のエラー: ${e?.message ?? e}`);
    console.log('[capture] 確認中にエラー:', e?.message ?? e);
  }
}

function finish(reason) {
  if (finished) return;
  finished = true;
  result.endedAt = new Date().toISOString();
  result.endReason = reason;
  writeFileSync(outFile, JSON.stringify(result, null, 2));
  console.log(`[capture] 結果を書き出しました: ${outFile}（${reason}）`);
}

const context = await chromium.launchPersistentContext(profileDir, {
  channel: 'chrome',
  headless: false,
  viewport: null,
  args: ['--window-size=1280,900'],
});
context.on('response', (res) => void onResponse(res).catch(() => undefined));
context.on('page', (p) => p.on('framenavigated', (f) => f === p.mainFrame() && result.pageUrls.push(f.url())));
const page = context.pages()[0] ?? (await context.newPage());
page.on('framenavigated', (f) => f === page.mainFrame() && result.pageUrls.push(f.url()));
await page.goto(START_URL).catch((e) => result.notes.push(`最初の読み込みに失敗: ${e.message}`));
console.log('[capture] Chrome を開きました。ログインが必要なら窓の中でログインしてください。');

const timer = setTimeout(async () => {
  finish('15分たったため');
  await context.close().catch(() => undefined);
}, MAX_MS);
context.on('close', () => {
  clearTimeout(timer);
  finish('窓が閉じられたため');
});
// 途中経過も1分ごとに書き出す
setInterval(() => !finished && writeFileSync(outFile, JSON.stringify(result, null, 2)), 60_000).unref();
