/**
 * 内部APIのエンドポイントとパラメータ。仕様が変わったらここだけ直す。
 *
 * 2026-12-08 に amazon.co.jp の実際の通信（scripts/capture.mjs・auth-check.mjs）で読み取り系を確かめた。
 * 「確認済み」と書いたものはそのとき確かめた値。書き込み系（ゴミ箱・移動）はまだ確かめていない（未確認）。
 */

/** API のベースパス。content script と同じオリジン（https://www.amazon.co.jp）から呼ぶ */
export const DRIVE_BASE_PATH = '/drive/v1';

/** すべての読み取り系リクエストに付ける共通パラメータ（ライブラリの base_params と同じ） */
export const BASE_PARAMS: Readonly<Record<string, string>> = {
  asset: 'ALL',
  tempLink: 'false',
  resourceVersion: 'V2',
  ContentType: 'JSON',
};

/** 書き込み系の JSON ボディに足す共通フィールド */
export const BASE_BODY: Readonly<Record<string, string>> = {
  resourceVersion: 'V2',
  ContentType: 'JSON',
};

/**
 * 確認済み：x-amzn-sessionid がないと 401（No Auth Method Provided）になる。
 * 値は Cookie の session-id と同じで、元の画面も同じ値を付けている。
 * そのため session-id の Cookie だけを読み、同じオリジンへのリクエストのヘッダーに付ける。
 * 値は保存も表示もせず、Amazon 以外には送らない。
 * （元の画面は x-amz-clouddrive-appid も付けているが、なくても通ることを確認済み）
 */
export const SEND_SESSION_ID_HEADER = true;
export const SESSION_ID_COOKIE = 'session-id';
export const SESSION_ID_HEADER = 'x-amzn-sessionid';

/**
 * 1ページの最大件数（元の画面も 200 で取っている）。offset + limit は 9999 を超えられない（ライブラリのコメントより）。
 * 検索は nextToken を返し、startToken に渡すと次のページが取れる（確認済み）ので、検索ではこちらを使う。
 */
export const PAGE_LIMIT = 200;
export const MAX_OFFSET_PLUS_LIMIT = 9999;

export const PATHS = {
  /** ルートノード：GET /nodes?filters=isRoot:true → data[0] */
  nodes: '/nodes',
  /** 1件の取得：GET /nodes/{id} */
  node: (id: string) => `/nodes/${enc(id)}`,
  /** 子の一覧：GET /nodes/{id}/children（確認済み。offset/limit でページング、レスポンスは {count, data}） */
  children: (id: string) => `/nodes/${enc(id)}/children`,
  /** 検索：GET /search（確認済み。レスポンスは {count, data, nextToken, aggregations, ...}） */
  search: '/search',
  /** ゴミ箱：PATCH /trash { op: 'add' | 'remove', value: [ids] }（確認済み。202 と errorMap が返る） */
  trash: '/trash',
  /** 移動：POST /nodes/{移動先}/children { childId, toParent, fromParent }（確認済み） */
  moveInto: (toParentId: string) => `/nodes/${enc(toParentId)}/children`,
  /**
   * アルバムへの追加：PATCH /nodes/{アルバムID}/children { op: 'add', value: ['所有者ID:ノードID', ...] }
   * （元の画面の bulkAddChildren() と同じ形。アルバムの作成は POST /nodes { kind: 'VISUAL_COLLECTION', name }）
   */
  albumChildren: (albumId: string) => `/nodes/${enc(albumId)}/children`,
} as const;

/** アルバム（元の画面の createAlbum() / AddToAlbum と同じ値） */
export const ALBUM = {
  kind: 'VISUAL_COLLECTION',
  /** 元の画面は 25 件ずつ、1つずつ順に送っている */
  addBatchSize: 25,
  defaultName: '新しいアルバム',
} as const;

/**
 * 元の画面の「アルバムを作成する」の選択モード（確認済み）。
 * URL は /photos/all のままで、ヘッダーが選択用（header.selection-header）に変わり、
 * name="add-selected-to-album" のボタンが出る。新しいアルバムのときはボタンの文言が「アルバムを作成する」。
 * 既存のアルバムに追加するときは文言が変わるので、拡張は反応しない。
 */
export const ALBUM_SELECT_MODE = {
  actionButton: 'button[name="add-selected-to-album"]',
  newAlbumLabel: 'アルバムを作成',
  /** 既存のアルバムに足すときのボタン（確認済み） */
  addLabel: 'アルバムに追加',
  header: 'header.selection-header',
  /** 見出し「写真とビデオを「{アルバム名}」に追加」（確認済み） */
  addTitlePattern: /「(.+?)」に追加/,
} as const;

export const FILTERS = {
  root: 'isRoot:true',
  /** 子の一覧で使う条件。null なら filters を付けない */
  childrenStatus: null as string | null,
  foldersOnly: 'kind:FOLDER',
  /** 写真と動画（検索） */
  photosAndVideos: 'type:(PHOTOS OR VIDEOS)',
  photosOnly: 'type:(PHOTOS)',
  /**
   * 拡張子での絞り込み。amazon.co.jp では使えない（確認済み：extension も contentProperties.extension も
   * 「Invalid fieldName」、name のワイルドカードや contentType も「Cannot be parsed」）。
   * EXTENSION_FILTER_SUPPORTED が false のあいだは送らず、写真を新しい順に読みながら手元で絞り込む。
   */
  extensionIn: (exts: readonly string[]) => `extension:(${exts.join(' OR ')})`,
  /** 確認済み */
  year: (y: number) => `timeYear:(${y})`,
  /** 確認済み（元の画面の撮影日の絞り込みと同じ。年と組み合わせる） */
  month: (m: number) => `timeMonth:(${m})`,
} as const;

/** サーバー側で拡張子の条件が使えるか（確認済み：使えない） */
export const EXTENSION_FILTER_SUPPORTED = false;

/** 1回の検索条件に並べられる項の上限（ライブラリの README より。未確認） */
export const MAX_FILTER_TERMS = 8;

export const SEARCH_PARAMS: Readonly<Record<string, string>> = {
  lowResThumbnail: 'true',
  searchContext: 'customer',
  /** 元の画面と同じ。年・月の区切りを日本時間で数える */
  timeZone: 'Asia/Tokyo',
};

/**
 * 年・月ごとの件数（確認済み）。検索に groupByForTime=month を付けると、
 * aggregations.time に { match: 'YYYY-MM', count } がライブラリ全体ぶん返る。'1000-01' は撮影日なし。
 */
export const TIME_BUCKETS = {
  groupByForTime: 'month',
  noDateYear: 1000,
} as const;

export const SORT = {
  contentDateDesc: "['contentProperties.contentDate DESC']",
  createdDateDesc: "['createdDate DESC']",
  nameAsc: "['name ASC']",
  /** 元の画面がフォルダの中身を取るときの並び（フォルダが先、名前順）。確認済み */
  kindDescNameAsc: "['kind DESC', 'name ASC']",
} as const;

/** 子の一覧に足すパラメータ（元の画面と同じ） */
export const CHILDREN_PARAMS: Readonly<Record<string, string>> = {
  searchOnFamily: 'false',
  sort: SORT.kindDescNameAsc,
};

/** 書き込みの ConflictResolution（ゴミ箱で同名があったとき） */
export const TRASH_CONFLICT_RESOLUTION = 'RENAME';

/** ノードの状態 */
export const STATUS_AVAILABLE = 'AVAILABLE';
export const STATUS_TRASH = 'TRASH';

/**
 * サムネイル。<img> で読むので host_permissions は要らない。
 * 確認済み：viewBox は長辺のピクセル数（240 → 240x160、800 → 800x534）。RAW（ARW）もサーバー側で作られている。
 */
export const THUMBNAIL = {
  origin: 'https://thumbnails-photos.amazon.co.jp',
  path: (id: string) => `/v1/thumbnail/${enc(id)}`,
  /** サイズ指定のパラメータ名。旧仕様では返す画像の長辺 */
  sizeParam: 'viewBox',
  ownerParam: 'ownerId',
  /** 期限付きリンクを使う場合の想定寿命。キャッシュはこれより前に捨てる */
  cacheTtlMs: 50 * 60 * 1000,
} as const;

/**
 * 画面のURL（確認済み）。
 * - フォルダ一覧のトップ：/photos/folders
 * - フォルダ：/photos/folders/{フォルダID}
 * - フォルダ内の1枚：/photos/folders/{フォルダID}/gallery/{ノードID}
 * - 写真タブ：/photos/all、その中の1枚：/photos/all/gallery/{ノードID}
 */
export const PAGE_URLS = {
  folderPatterns: [/^\/photos\/folders\/([A-Za-z0-9_-]{8,})\/?$/] as RegExp[],
  /** フォルダ一覧のトップ（ルート） */
  folderRootPatterns: [/^\/photos\/folders\/?$/] as RegExp[],
  photosTabPatterns: [/^\/photos\/all\/?$/, /^\/photos\/?$/] as RegExp[],
  /** 1枚を開いている画面（拡張の UI は出さない） */
  galleryPattern: /\/gallery\//,
  folderUrl: (id: string) => `/photos/folders/${enc(id)}`,
  /** アルバム：/photos/album/{アルバムID}（確認済み） */
  albumUrl: (id: string) => `/photos/album/${enc(id)}`,
  albumPattern: /^\/photos\/album\/([A-Za-z0-9_-]{8,})/,
  photoUrl: (id: string, folderId?: string) =>
    folderId ? `/photos/folders/${enc(folderId)}/gallery/${enc(id)}` : `/photos/all/gallery/${enc(id)}`,
} as const;

/**
 * サブフォルダを開くときの方法。false なら history.pushState + popstate で元の画面のルーターにまかせる。
 * 元の画面が反応しないと分かったら true にして通常の画面遷移にする。
 */
export const NAVIGATE_WITH_RELOAD = false;

/** 元の画面のヘッダー。UIを置く位置の手がかりにするだけで、DOMは変更しない */
export const HEADER_SELECTORS = ['#primary-header', 'header', '[role="banner"]'];

function enc(s: string): string {
  return encodeURIComponent(s);
}

export function apiUrl(path: string, params?: Record<string, string | number | undefined>): string {
  const url = new URL(DRIVE_BASE_PATH + path, location.origin);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}
