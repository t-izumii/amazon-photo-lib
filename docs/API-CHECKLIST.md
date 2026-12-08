# 実装前に確認すること（対応表）

2026-12-08 に、Playwright で起動した Chrome から amazon.co.jp の実際の通信を記録して確かめました（`scripts/capture.mjs`、`scripts/auth-check.mjs`、`scripts/url-check.mjs`）。そのあと、ビルドした content script を実際の画面に注入し、読み取りの操作だけで動作を確かめています（`scripts/live-check.mjs`）。

書き込み系（ゴミ箱へ移動・戻す・移動）は、まず存在しないノードID（送る前に GET で 404 になることを確認）を対象にリクエストを送り、エンドポイント・メソッド・認証・ボディの形がサーバーに受け付けられるかを確かめました（`scripts/write-shape-check.mjs`）。対象がないので、写真もフォルダも変わっていません。

さらに、元の画面が読み込む JavaScript（`clouddrive-flux-adapters-*.js`、`pages-*.js`、`stores-*.js`）を読み、元の画面自身が書き込みのリクエストをどう組み立て、応答をどう判断しているかを確かめました。読み取りだけで、ボタンは押していません。

最後に、ユーザーの承認を得て、写真には触れずに実データで試しました（`scripts/real-write-check.mjs`）。ルートに空のフォルダ `amazon-photos-ext-test` を1つ作り、拡張の `runBatch` を通して、ゴミ箱へ移動 → 戻す → 既存フォルダへ移動 → ルートへ戻す → ゴミ箱へ入れて片付ける、の順に操作し、毎回ノードの状態を取り直して確かめました。6つの手順はすべて想定どおりでした。テスト用フォルダは Amazon Photos のゴミ箱に残っています。

| 確認すること | 結果 | 反映した場所 |
| --- | --- | --- |
| フォルダ画面の URL とフォルダID | **確認済み**：フォルダ一覧は `/photos/folders`、フォルダは `/photos/folders/{フォルダID}`、フォルダ内の1枚は `/photos/folders/{フォルダID}/gallery/{ノードID}`、写真タブは `/photos/all`、その中の1枚は `/photos/all/gallery/{ノードID}` | `PAGE_URLS`。1枚を開いている画面では拡張の UI を出さない |
| 認証 | **確認済み**：`x-amzn-sessionid` ヘッダーがないと 401（`No Auth Method Provided`）。値は Cookie の `session-id` と同じ。元の画面は `x-amz-clouddrive-appid` も付けているが、なくても通る。CSRF トークンにあたるものはない（読み取りの場合） | `SEND_SESSION_ID_HEADER = true`。session-id の Cookie だけを読む |
| フォルダの中身を取る API | **確認済み**：`GET /drive/v1/nodes/{id}/children`、`offset` と `limit`（元の画面は 200）、レスポンスは `{count, data}`。元の画面は `sort=['kind DESC', 'name ASC']` と `searchOnFamily=false` を付けている。`filters=kind:FOLDER` も効く | `CHILDREN_PARAMS` |
| 拡張子で絞り込める API | **確認済み：使えない**。`extension:` と `contentProperties.extension:` は「Invalid fieldName」、`name:(*.ARW)` や `contentType:` は「Cannot be parsed」 | `EXTENSION_FILTER_SUPPORTED = false`。写真を新しい順に読みながら手元で絞り込む |
| フィルタ条件の上限 | 拡張子の条件自体が使えないため対象外 | — |
| 検索のページ送り | **確認済み**：`/search` は `nextToken` を返し、`startToken` に渡すと次のページが取れる（offset の 9,999 件の上限を避けられる）。ライブラリ全体で写真 1 万 2 千件ほど | `client.ts` の `nextCursor` |
| サムネイルの URL | **確認済み**：`https://thumbnails-photos.amazon.co.jp/v1/thumbnail/{id}?viewBox={px}&ownerId={ownerId}`。`viewBox` は長辺（240 → 240x160）。`ownerId` はルートノードにある。元の画面は `<img>` ではなく CSS の background-image で表示している | `THUMBNAIL` |
| RAW のサムネイル | **確認済み**：ARW（ILCE-7M3）はサーバー側でサムネイルが作られている。ほかの機種は未確認 | — |
| 撮影日・カメラ機種 | **確認済み**：`contentProperties.contentDate`、`image.dateTimeOriginal`、`image.make` / `model`、`contentProperties.extension`、`size` がある | `core/format.ts` |
| 元の画面のヘッダー | **確認済み**：`#primary-header`（高さ 88px）。左にサイドメニューがある | `HEADER_SELECTORS` |
| ゴミ箱へ移動 | **確認済み（実データ）**：成功すると **HTTP 202** と本文 `{}`（`errorMap` なし）が返り、直後に取り直したノードの `status` は `TRASH` になっていた。元の画面の `trash()` は `PATCH /drive/v1/trash` にボディ `{ recurse:'true', op:'add', conflictResolution:'RENAME', value:[ids] }` を送る（共通処理が `resourceVersion:'V2'`、`ContentType:'JSON'` を足す。`filters` は送らない）。存在しない ID では **HTTP 202** と `{"errorMap":{"<id>":404}}` が返った。元の画面は `errorMap` がないか空なら成功、値があればその値を状態コードとして失敗扱いにしており、202 のあとに状態を待つ処理はない | `api/mutations.ts` の `throwIfTrashItemFailed` |
| ゴミ箱から戻す | **確認済み（実データ）**：成功すると 202 と `{}`。直後の `status` は `AVAILABLE`、親は元のフォルダのまま。元の画面の `restore()` は同じ `PATCH /trash` に `{ op:'remove', conflictResolution:'RENAME', value:[ids] }`（`recurse` なし）。存在しない ID での返り方は上と同じ | `api/mutations.ts` |
| フォルダ間の移動 | **確認済み（実データ）**：成功すると **HTTP 200** と移動したノードが返り、`parents` は移動先だけになる（元の親は外れる）。元の画面の `moveChild()` は `POST /drive/v1/nodes/{移動先}/children` にボディ `{ childId, toParent, fromParent }` を送る（旧 API の資料にない `toParent` もボディに入れている）。存在しない `childId` では 404 `NODE_NOT_FOUND`。元の画面は5件ずつ並べて送っている | `PATHS.moveInto`、`api/mutations.ts` の `sendMove` |
| 書き込みのときの追加ヘッダー | **確認済み**：`x-amzn-sessionid` だけで通る。付けないと 401（`No Auth Method Provided`）。CSRF トークンは求められなかった。元の画面は `x-amz-clouddrive-appid` と `Accept-Language` も付けている | `api/client.ts` |
| ゴミ箱の一覧 | 確認済み：`GET /drive/v1/trash` で `{count, data}` が返る（拡張では使っていない） | — |
| アルバムの作成 | **形は元の画面のコードで確認、実データは未確認**：元の画面の `createAlbum()` は `POST /drive/v1/nodes` に `{ kind:'VISUAL_COLLECTION', name }` を送り、応答のノードの `id` を使う | `api/mutations.ts` の `createAlbum` |
| アルバムへの写真の追加 | **形は元の画面のコードで確認、実データは未確認**：元の画面の `AddToAlbum` は `PATCH /drive/v1/nodes/{アルバムID}/children` に `{ op:'add', value:['所有者ID:ノードID', …] }` を 25 件ずつ、1つずつ順に送る。応答の形は未確認なので、ゴミ箱と同じく `errorMap` があればその ID を失敗にしている | `api/mutations.ts` の `addToAlbum` |
| アルバム作成の画面 | **確認済み**：アルバム一覧の「アルバムを作成する」を押すと、URL は `/photos/all` のまま、ヘッダーが `header.selection-header` に変わり、`button[name="add-selected-to-album"]`（文言「アルバムを作成する」）が出る。アルバムの画面は `/photos/album/{アルバムID}` | `ALBUM_SELECT_MODE`、`PAGE_URLS.albumUrl` |
| アルバムへの追加の画面 | **確認済み**：アルバムの画面の「写真を追加」を押すと、URL は `/photos/all` のまま、同じ `button[name="add-selected-to-album"]` の文言が「アルバムに追加」になり、`header.selection-header` に「写真とビデオを「{アルバム名}」に追加」と出る。アルバムIDは画面の DOM にも URL にも出ない | `ALBUM_SELECT_MODE.addLabel` / `addTitlePattern`。IDは直前に開いた `/photos/album/{ID}` から取り、`GET /nodes/{ID}` の `kind` と名前で確かめる |
| 撮影日（年・月）の絞り込み | **確認済み**：元の画面は `filters=type:(PHOTOS OR VIDEOS) AND timeYear:(2025) AND timeMonth:(10)` と `timeZone=Asia/Tokyo` を送る。`groupByForTime=month` を付けると `aggregations.time` に `{ match:'YYYY-MM', count }` がライブラリ全体ぶん返る（`1000-01` は撮影日なし）。拡張子の条件と組み合わせた件数は、拡張子の条件自体が 400 になるため取れない | `FILTERS.year` / `month`、`SEARCH_PARAMS.timeZone`、`client.ts` の `getTimeBuckets` |
| 移動先に同じ名前があるとき | **判断の仕方は確認済み**：元の画面は、失敗した応答の本文の `code` が `NAME_ALREADY_EXISTS` なら同名衝突として扱う（状態コードは見ていない）。拡張も `code` で判断し、本文が読めないときだけ 409 で判断する。実際に衝突させたときの状態コードは未確認 | `api/mutations.ts` の `isNameConflict` |
| フォルダのゴミ箱 | 未確認：`recurse:'true'` で中身ごと入る前提。保持期間も未確認 | — |
| 削除・移動後の元の画面 | 未確認：自動では更新されない前提で「元の画面を再読み込み」ボタンを出す | `ui/LibraryView.tsx` |
