/*
 * Amazon Photos 内部APIの確認スクリプト（読み取りのみ）
 *
 * 使い方：
 *   1. Chrome で https://www.amazon.co.jp/photos/ を開き、ログインしておく
 *      （フォルダの形も見たいときは、どれかのフォルダを開いた状態で実行する）
 *   2. DevTools の Console にこのファイルの中身を貼り付けて Enter
 *   3. 最後に出る「結果（JSON）」を copy(window.__apProbe) でコピーして、src/api/endpoints.ts の見直しに使う
 *
 * 書き込み（ゴミ箱へ移動・戻す・移動）は一切送らない。GET と画像の読み込みだけ。
 * ヘッダーなしで 401 が返ったときだけ、session-id の Cookie を読んで x-amzn-sessionid ヘッダーに入れて試す
 * （値は表示も送信もしない。Amazon 自身への同じドメインのリクエストに付けるだけ）。試したくなければ TRY_SESSION_HEADER を false にする。
 */
(async () => {
  const TRY_SESSION_HEADER = true;
  const BASE = '/drive/v1';
  const BASE_PARAMS = { asset: 'ALL', tempLink: 'false', resourceVersion: 'V2', ContentType: 'JSON' };
  const RAW = ['nef', 'nrw', 'cr2', 'cr3', 'crw', 'arw', 'srf', 'sr2', 'orf', 'dng', 'raf', 'rw2', 'pef', 'srw', 'erf', 'mrw', 'kdc', '3fr', 'iiq'];
  const out = { url: location.href, at: new Date().toISOString(), checks: {} };
  const log = (k, v) => {
    out.checks[k] = v;
    console.log(`%c[probe] ${k}`, 'color:#0a66c2;font-weight:bold', v);
  };

  let extraHeaders = {};
  async function get(path, params = {}, headers = extraHeaders) {
    const u = new URL(BASE + path, location.origin);
    for (const [k, v] of Object.entries({ ...BASE_PARAMS, ...params })) u.searchParams.set(k, v);
    const t0 = performance.now();
    const res = await fetch(u, { credentials: 'same-origin', headers: { Accept: 'application/json', ...headers } });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, ms: Math.round(performance.now() - t0), json, text: json ? undefined : text.slice(0, 300) };
  }
  const keysOf = (o) => (o && typeof o === 'object' ? Object.keys(o) : o);
  const shape = (r) => ({
    status: r.status,
    ms: r.ms,
    topKeys: keysOf(r.json),
    count: r.json?.count,
    hasNextToken: !!r.json?.nextToken,
    dataLength: Array.isArray(r.json?.data) ? r.json.data.length : undefined,
    error: r.status >= 400 ? (r.json ?? r.text) : undefined,
  });
  const sampleNode = (n) => n && ({
    keys: Object.keys(n),
    kind: n.kind,
    status: n.status,
    name: n.name,
    parentsIsArray: Array.isArray(n.parents),
    contentPropertiesKeys: keysOf(n.contentProperties),
    imageKeys: keysOf(n.contentProperties?.image),
    extension: n.contentProperties?.extension,
    contentDate: n.contentProperties?.contentDate,
    make: n.contentProperties?.image?.make,
    model: n.contentProperties?.image?.model,
    hasTempLink: 'tempLink' in n,
    hasOwnerId: 'ownerId' in n,
  });

  // 0. 元の画面が実際に呼んでいる API（読み込み済みのリソースの一覧から。ヘッダーは見えない）
  const appCalls = performance.getEntriesByType('resource')
    .map((e) => e.name)
    .filter((n) => /\/drive\/|thumbnail/.test(n))
    .map((n) => {
      const u = new URL(n);
      return { host: u.host, path: u.pathname, params: Object.fromEntries(u.searchParams) };
    });
  const seen = new Set();
  log('0. 元の画面が呼んでいる /drive/ とサムネイルの URL（重複を除いて最大30件）', appCalls.filter((c) => {
    const k = c.host + c.path.replace(/[A-Za-z0-9_-]{15,}/g, '{id}') + Object.keys(c.params).sort().join(',');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, 30));

  // 1. URL の形
  log('1. 今の URL（フォルダ画面なら、ここからフォルダIDの取り方を決める）', { pathname: location.pathname, search: location.search, hash: location.hash });

  // 2. ルートノード
  let root = await get('/nodes', { filters: 'isRoot:true' });
  log('2a. ルートノード（ヘッダーなし）', { ...shape(root), errorText: root.status >= 400 ? JSON.stringify(root.json ?? root.text) : undefined });
  if (root.status >= 400 && TRY_SESSION_HEADER) {
    const sid = /(?:^|;\s*)session-id=([^;]+)/.exec(document.cookie)?.[1];
    log('2b. session-id の Cookie を JavaScript から読めるか', sid ? '読める（値は表示しない）' : '読めない（HttpOnly か、名前が違う）');
    if (sid) {
      const h = { 'x-amzn-sessionid': decodeURIComponent(sid) };
      const withHeader = await get('/nodes', { filters: 'isRoot:true' }, h);
      log('2c. ルートノード（x-amzn-sessionid 付き）', { ...shape(withHeader), errorText: withHeader.status >= 400 ? JSON.stringify(withHeader.json ?? withHeader.text) : undefined });
      if (withHeader.status < 400) {
        root = withHeader;
        extraHeaders = h; // 以降のリクエストにも付ける
      }
    }
  }
  log('2. ルートノード GET /nodes?filters=isRoot:true', shape(root));
  const rootNode = root.json?.data?.[0];
  log('2. ルートノードの中身', sampleNode(rootNode));
  if (!rootNode) {
    console.warn('[probe] ルートノードが取れないので終了します。2a〜2c と 0 の結果を貼ってください。');
    window.__apProbe = out;
    return;
  }
  const ownerId = rootNode.ownerId;

  // 3. 子の一覧（ルート）とページング
  const rootChildren = await get(`/nodes/${rootNode.id}/children`, { limit: '5', offset: '0' });
  log('3. 子の一覧 GET /nodes/{root}/children（limit=5）', shape(rootChildren));
  const page2 = await get(`/nodes/${rootNode.id}/children`, { limit: '5', offset: '5' });
  log('3b. offset=5 で次が取れるか', { ...shape(page2), firstIds: page2.json?.data?.map((n) => n.id).slice(0, 2) });
  const foldersOnly = await get(`/nodes/${rootNode.id}/children`, { limit: '5', filters: 'kind:FOLDER' });
  log('3c. filters=kind:FOLDER が効くか', { ...shape(foldersOnly), kinds: foldersOnly.json?.data?.map((n) => n.kind) });

  // 4. 今のフォルダ（URL から推測）
  const idInUrl = /\/([A-Za-z0-9_-]{15,})(?:[/?#]|$)/.exec(location.pathname)?.[1];
  if (idInUrl) {
    const node = await get(`/nodes/${idInUrl}`);
    log('4. URL の中の ID をノードとして取れるか', { id: idInUrl, ...shape(node), node: sampleNode(node.json) });
    const kids = await get(`/nodes/${idInUrl}/children`, { limit: '20' });
    log('4b. そのフォルダの中身', { ...shape(kids), samples: kids.json?.data?.slice(0, 3).map(sampleNode) });
  } else {
    log('4. URL にフォルダIDらしきものがない', 'フォルダを開いた状態でもう一度実行してください');
  }

  // 5. 検索と拡張子の条件
  const plain = await get('/search', { filters: 'type:(PHOTOS)', limit: '5', offset: '0', lowResThumbnail: 'true', searchContext: 'customer', sort: "['contentProperties.contentDate DESC']" });
  log('5. 検索 GET /search?filters=type:(PHOTOS)', { ...shape(plain), samples: plain.json?.data?.slice(0, 2).map(sampleNode) });
  const variants = {
    'extension:(nef OR cr2 OR ...)（RAW 19件）': `type:(PHOTOS) AND extension:(${RAW.join(' OR ')})`,
    'extension:(jpg OR jpeg)': 'type:(PHOTOS) AND extension:(jpg OR jpeg)',
    'contentProperties.extension:(jpg OR jpeg)': 'type:(PHOTOS) AND contentProperties.extension:(jpg OR jpeg)',
    'extension:(nef OR cr2 OR cr3 OR arw)（4件）': 'type:(PHOTOS) AND extension:(nef OR cr2 OR cr3 OR arw)',
  };
  for (const [label, filters] of Object.entries(variants)) {
    const r = await get('/search', { filters, limit: '20', offset: '0', lowResThumbnail: 'true', searchContext: 'customer' });
    const exts = [...new Set((r.json?.data ?? []).map((n) => (n.contentProperties?.extension ?? n.name?.split('.').pop() ?? '').toLowerCase()))];
    log(`5b. 拡張子の条件：${label}`, { ...shape(r), extensionsInResult: exts });
  }
  const nodesFilter = await get('/nodes', { filters: 'kind:FILE AND contentProperties.extension:(jpg OR jpeg)', limit: '5' });
  log('5c. GET /nodes で contentProperties.extension が使えるか', shape(nodesFilter));
  const year = await get('/search', { filters: `type:(PHOTOS) AND timeYear:(${new Date().getFullYear()})`, limit: '1', lowResThumbnail: 'true', searchContext: 'customer' });
  log('5d. timeYear の条件（索引づくりで使う）', shape(year));

  // 6. サムネイル
  const photos = plain.json?.data ?? [];
  const loadImg = (src) => new Promise((resolve) => {
    const img = new Image();
    const t0 = performance.now();
    img.onload = () => resolve({ ok: true, w: img.naturalWidth, h: img.naturalHeight, ms: Math.round(performance.now() - t0) });
    img.onerror = () => resolve({ ok: false, ms: Math.round(performance.now() - t0) });
    img.src = src;
  });
  const thumbHost = 'https://thumbnails-photos.amazon.co.jp';
  if (photos[0]) {
    const id = photos[0].id;
    const tests = {
      'viewBox=240 + ownerId': `${thumbHost}/v1/thumbnail/${id}?viewBox=240&ownerId=${ownerId}`,
      'viewBox=800 + ownerId': `${thumbHost}/v1/thumbnail/${id}?viewBox=800&ownerId=${ownerId}`,
      'ownerId なし': `${thumbHost}/v1/thumbnail/${id}?viewBox=240`,
    };
    for (const [label, src] of Object.entries(tests)) log(`6. サムネイル ${label}`, { src, ...(await loadImg(src)) });
  }
  // 画面に出ているサムネイル画像の URL（本物の形）
  const imgs = [...document.querySelectorAll('img')].map((i) => i.currentSrc || i.src).filter((s) => /thumbnail|cloudfront|amazonaws|media-amazon/.test(s)).slice(0, 5);
  log('6b. 元の画面が使っているサムネイルの URL（先頭5件）', imgs);

  // 7. RAW のサムネイルがあるか
  const rawSearch = await get('/search', { filters: 'type:(PHOTOS) AND extension:(nef OR cr2 OR cr3 OR arw OR dng OR orf OR raf OR rw2)', limit: '5', lowResThumbnail: 'true', searchContext: 'customer' });
  const raws = (rawSearch.json?.data ?? []).filter((n) => RAW.includes((n.contentProperties?.extension ?? n.name.split('.').pop()).toLowerCase()));
  for (const n of raws.slice(0, 3)) {
    log(`7. RAW のサムネイル ${n.name}`, { model: n.contentProperties?.image?.model, ...(await loadImg(`${thumbHost}/v1/thumbnail/${n.id}?viewBox=240&ownerId=${ownerId}`)) });
  }
  if (raws.length === 0) log('7. RAW のサムネイル', '拡張子の条件で RAW が見つからなかった（5b の結果も確認）');

  window.__apProbe = out;
  console.log('%c[probe] 結果（JSON）は copy(window.__apProbe) でコピーできます', 'color:#1f7a4a;font-weight:bold');
})();
