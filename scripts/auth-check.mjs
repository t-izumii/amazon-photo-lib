/**
 * 内部APIの認証ヘッダーを確かめるスクリプト（開発用。capture.mjs と同じプロファイルを使う）。
 *
 *   node scripts/auth-check.mjs <プロファイルの保存先> <結果の保存先.json>
 *
 * 元の画面が付けている x-amzn-sessionid と x-amz-clouddrive-appid について、
 * - x-amz-clouddrive-appid の値（アプリの識別子。全利用者で共通のはず）
 * - x-amzn-sessionid が Cookie の session-id と同じか（値は保存しない。一致したかどうかだけ）
 * - session-id の Cookie を JavaScript から読めるか
 * - どちらか片方だけでも通るか
 * を調べて書き出す。読み取り（GET）しか送らない。
 */
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';

const [profileDir, outFile] = process.argv.slice(2);
const context = await chromium.launchPersistentContext(profileDir, { channel: 'chrome', headless: false, viewport: null });
const page = context.pages()[0] ?? (await context.newPage());

const firstApiHeaders = new Promise((resolve) => {
  context.on('request', async (req) => {
    if (!/\/drive\/v1\//.test(req.url()) || req.method() !== 'GET') return;
    const h = await req.allHeaders();
    if (h['x-amzn-sessionid']) resolve(h);
  });
});

await page.goto('https://www.amazon.co.jp/photos/all');
const timeout = new Promise((r) => setTimeout(() => r(null), 5 * 60 * 1000));
const headers = await Promise.race([firstApiHeaders, timeout]);
const out = { at: new Date().toISOString() };

if (!headers) {
  out.error = '元の画面の API 呼び出しを捕まえられなかった（ログインが切れている可能性）';
} else {
  out.appId = headers['x-amz-clouddrive-appid'];
  out.result = await page.evaluate(
    async ({ sid, appId }) => {
      const cookieSid = /(?:^|;\s*)session-id=([^;]+)/.exec(document.cookie)?.[1];
      const r = { cookieReadable: !!cookieSid, sessionIdMatchesCookie: cookieSid ? decodeURIComponent(cookieSid) === sid : null };
      const tryWith = async (h) => {
        const u = new URL('/drive/v1/nodes', location.origin);
        for (const [k, v] of Object.entries({ filters: 'isRoot:true', asset: 'ALL', tempLink: 'false', resourceVersion: 'V2', ContentType: 'JSON' })) u.searchParams.set(k, v);
        const res = await fetch(u, { credentials: 'same-origin', headers: { Accept: 'application/json', ...h } });
        return res.status;
      };
      r.both = await tryWith({ 'x-amzn-sessionid': sid, 'x-amz-clouddrive-appid': appId });
      r.sessionIdOnly = await tryWith({ 'x-amzn-sessionid': sid });
      r.appIdOnly = await tryWith({ 'x-amz-clouddrive-appid': appId });
      r.none = await tryWith({});
      if (cookieSid) r.cookieSessionIdOnly = await tryWith({ 'x-amzn-sessionid': decodeURIComponent(cookieSid) });
      // appId がページのどこから来ているか（script やグローバル変数に埋め込まれているか）
      r.appIdInHtml = document.documentElement.outerHTML.includes(appId);

      // 拡張子の代わりに使えそうな検索条件
      const H = { 'x-amzn-sessionid': sid, 'x-amz-clouddrive-appid': appId };
      const search = async (filters, extra = {}) => {
        const u = new URL('/drive/v1/search', location.origin);
        const params = { filters, limit: '20', offset: '0', lowResThumbnail: 'true', searchContext: 'customer', asset: 'ALL', tempLink: 'false', resourceVersion: 'V2', ContentType: 'JSON', ...extra };
        for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
        const res = await fetch(u, { credentials: 'same-origin', headers: { Accept: 'application/json', ...H } });
        const j = await res.json().catch(() => null);
        const exts = [...new Set((j?.data ?? []).map((n) => (n.contentProperties?.extension ?? '').toLowerCase()))];
        const types = [...new Set((j?.data ?? []).map((n) => n.contentProperties?.contentType))];
        return { status: res.status, count: j?.count, exts, types, ids: (j?.data ?? []).slice(0, 2).map((n) => n.id), error: res.status >= 400 ? JSON.stringify(j).slice(0, 200) : undefined };
      };
      r.filterTests = {};
      const tests = {
        nameWildcardArw: 'type:(PHOTOS) AND name:(*.ARW OR *.arw)',
        nameWildcardJpg: 'type:(PHOTOS) AND name:(*.JPG OR *.jpg)',
        contentTypeJpeg: 'type:(PHOTOS) AND contentProperties.contentType:(image/jpeg)',
        contentTypeShort: 'type:(PHOTOS) AND contentType:(image/jpeg)',
        contentTypeArw: 'type:(PHOTOS) AND contentProperties.contentType:(image/x-sony-arw)',
        keywordsArw: 'type:(PHOTOS) AND keywords:(arw)',
      };
      for (const [k, f] of Object.entries(tests)) r.filterTests[k] = await search(f);
      // 検索の nextToken で次のページを取れるか（パラメータ名の候補を試す）
      const first = await (async () => {
        const u = new URL('/drive/v1/search', location.origin);
        for (const [k, v] of Object.entries({ filters: 'type:(PHOTOS)', limit: '2', lowResThumbnail: 'true', searchContext: 'customer', sort: "['contentProperties.contentDate DESC']", asset: 'ALL', tempLink: 'false', resourceVersion: 'V2', ContentType: 'JSON' })) u.searchParams.set(k, v);
        return (await fetch(u, { credentials: 'same-origin', headers: { Accept: 'application/json', ...H } })).json();
      })();
      r.searchNextToken = { present: !!first.nextToken, firstIds: first.data?.map((n) => n.id) };
      if (first.nextToken) {
        for (const name of ['nextToken', 'startToken']) {
          const res = await search('type:(PHOTOS)', { limit: '2', sort: "['contentProperties.contentDate DESC']", [name]: first.nextToken });
          r.searchNextToken[name] = res;
        }
      }
      return r;
    },
    { sid: headers['x-amzn-sessionid'], appId: headers['x-amz-clouddrive-appid'] },
  );
}
writeFileSync(outFile, JSON.stringify(out, null, 2));
console.log('[auth-check] 書き出しました:', outFile);
await context.close();
