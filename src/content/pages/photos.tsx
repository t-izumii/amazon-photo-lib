/**
 * 写真タブ：「すべて / RAW / JPG」の切り替え（機能2）。
 * 「すべて」のときは何もしない（元の表示のまま）。RAW / JPG のときだけ自前のグリッドを重ねる。
 * 元のグリッドの写真を隠す方式は採らない（仮想スクロールで抜けや隙間だらけになるため）。
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { countByCategory, extensionFilterState, getRoot, listPhotosOfYear, searchByCategory } from '../../api/client';
import { PAGE_URLS } from '../../api/endpoints';
import type { Cursor, DriveNode } from '../../api/types';
import { hasPairIn, matchesPairFilter, type FilterMode, type PairFilter } from '../../core/classify';
import { takenDateOf } from '../../core/format';
import { groupByMonth, parseDate, THUMB_SIZES, type ThumbSizeKey } from '../../core/layout';
import { addNamesToIndex, emptyIndex, loadNameIndex, saveNameIndex, type NameIndex } from '../../core/nameIndex';
import { getItem, KEYS, setItem } from '../../core/storage';
import { FilterBar, type FilterCounts } from '../../ui/FilterBar';
import { LibraryView } from '../../ui/LibraryView';
import { Shell, SizePicker, useHeaderBottom } from '../../ui/Shell';
import { useAlbumCreateMode } from '../albumMode';
import { headerBottom } from '../mount';
import { navigateInPage } from '../navigate';

const timeOf = (n: DriveNode) => parseDate(takenDateOf(n))?.getTime() ?? 0;

/** 索引づくりでさかのぼる最も古い年 */
const INDEX_OLDEST_YEAR = 1990;

export function PhotosApp({ onFatal }: { onFatal: (e: unknown) => void }) {
  const top = useHeaderBottom(headerBottom);
  // 元の画面の「アルバムを作成する」の選択モード（URL は /photos/all のまま）
  const albumCreate = useAlbumCreateMode();
  const [filter, setFilter] = useState<FilterMode>('all');
  const [pairFilter, setPairFilter] = useState<PairFilter>('all');
  const [sizeKey, setSizeKey] = useState<ThumbSizeKey>('M');
  const [items, setItems] = useState<DriveNode[]>([]);
  const [cursor, setCursor] = useState<Cursor | undefined>();
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [counts, setCounts] = useState<FilterCounts>({});
  const [ownerId, setOwnerId] = useState<string>();
  const [index, setIndex] = useState<NameIndex | null>(null);
  const [indexStatus, setIndexStatus] = useState<string>();
  const loadCtrl = useRef<AbortController | null>(null);
  const indexCtrl = useRef<AbortController | null>(null);
  const countsLoaded = useRef(false);

  useEffect(() => {
    getItem<ThumbSizeKey>(KEYS.thumbSize, 'M').then(setSizeKey);
    loadNameIndex().then(setIndex);
    getRoot().then((r) => setOwnerId(r.ownerId)).catch(onFatal);
    return () => {
      loadCtrl.current?.abort();
      indexCtrl.current?.abort();
    };
  }, []);

  const loadPage = (cat: 'raw' | 'jpg', from: Cursor | undefined, reset: boolean) => {
    loadCtrl.current?.abort();
    const ctrl = new AbortController();
    loadCtrl.current = ctrl;
    setLoading(true);
    searchByCategory(cat, from, ctrl.signal)
      .then((page) => {
        if (ctrl.signal.aborted) return;
        setItems((cur) => (reset ? page.items : [...cur, ...page.items.filter((n) => !cur.some((c) => c.id === n.id))]));
        setCursor(page.next);
        setHasMore(!!page.next);
        if (page.count !== undefined && extensionFilterState()) setCounts((c) => ({ ...c, [cat]: page.count }));
      })
      .catch((e) => {
        if (ctrl.signal.aborted) return;
        // 最初のページが読めないときは UI を引っ込める。続きの失敗は表示を残す
        if (reset) onFatal(e);
        else console.warn('[amazon-photos-ext] 続きを読めませんでした', e);
        setHasMore(false);
      })
      .finally(() => !ctrl.signal.aborted && setLoading(false));
  };

  useEffect(() => {
    setItems([]);
    setCursor(undefined);
    setHasMore(false);
    if (filter === 'all') {
      loadCtrl.current?.abort();
      setLoading(false);
      return;
    }
    loadPage(filter, undefined, true);
    if (!countsLoaded.current) {
      countsLoaded.current = true;
      Promise.all([countByCategory('raw'), countByCategory('jpg')])
        .then(([raw, jpg]) => setCounts((c) => ({ raw: raw ?? c.raw, jpg: jpg ?? c.jpg })))
        .catch((e) => console.warn('[amazon-photos-ext] 件数を取れませんでした', e));
    }
  }, [filter]);

  const pairedIds = useMemo(() => {
    if (!index) return new Set<string>();
    return new Set(items.filter((n) => hasPairIn(n.name, index.rawBases, index.jpgBases)).map((n) => n.id));
  }, [items, index]);

  const visible = useMemo(
    () => (index ? items.filter((n) => matchesPairFilter(pairedIds.has(n.id), pairFilter)) : items),
    [items, index, pairFilter, pairedIds],
  );
  const sections = useMemo(() => groupByMonth(visible, takenDateOf), [visible]);

  const buildIndex = async () => {
    indexCtrl.current?.abort();
    const ctrl = new AbortController();
    indexCtrl.current = ctrl;
    const idx = emptyIndex();
    let seen = 0;
    try {
      for (let y = new Date().getFullYear(); y >= INDEX_OLDEST_YEAR; y--) {
        setIndexStatus(`索引を作成中… ${y}年（${seen.toLocaleString('ja-JP')} 件）`);
        const r = await listPhotosOfYear(
          y,
          (page) => {
            seen += page.length;
            addNamesToIndex(idx, page.map((n) => n.name));
          },
          ctrl.signal,
        );
        if (r.truncated) idx.truncatedYears.push(y);
      }
      idx.builtAt = Date.now();
      await saveNameIndex(idx);
      setIndex(idx);
      setIndexStatus(undefined);
      if (idx.truncatedYears.length) console.warn('[amazon-photos-ext] 9,999 件を超えた年は途中までしか索引に入っていません', idx.truncatedYears);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      console.warn('[amazon-photos-ext] 索引を作れませんでした', e);
      setIndexStatus('索引を作れませんでした');
      setTimeout(() => setIndexStatus(undefined), 5000);
    }
  };

  const changeSize = (k: ThumbSizeKey) => {
    setSizeKey(k);
    void setItem(KEYS.thumbSize, k);
  };

  const toolbar = (
    <>
      <FilterBar
        mode={filter}
        onMode={setFilter}
        counts={counts}
        pair={{
          value: pairFilter,
          onChange: setPairFilter,
          needsIndex: !index,
          onBuildIndex: buildIndex,
          indexStatus,
        }}
      />
      {filter !== 'all' && <SizePicker value={sizeKey} onChange={changeSize} />}
      {albumCreate && <span class="ap-muted">アルバム作成中：RAW / JPG で絞り込んで選び、下の「アルバムを作成…」で作れます</span>}
      {filter !== 'all' && extensionFilterState() === false && <span class="ap-muted" title="内部APIで拡張子の条件が使えなかったため、写真を新しい順に読みながら絞り込んでいます">（手元で絞り込み中）</span>}
    </>
  );

  return (
    <Shell
      top={top}
      toolbar={toolbar}
      overlay={
        filter !== 'all' ? (
          <LibraryView
            visible={visible}
            sections={sections}
            tile={THUMB_SIZES[sizeKey]}
            ownerId={ownerId}
            pairedIds={pairedIds}
            loading={loading}
            emptyText={filter === 'raw' ? 'RAW の写真はありません' : 'JPG の写真はありません'}
            resetKey={filter}
            onEndReached={hasMore && !loading ? () => loadPage(filter, cursor, false) : undefined}
            onOpenOriginal={(n) => {
              setFilter('all');
              navigateInPage(PAGE_URLS.photoUrl(n.id));
            }}
            onRemoved={(ids) => {
              const gone = new Set(ids);
              setItems((cur) => cur.filter((n) => !gone.has(n.id)));
              setCounts((c) => ({ ...c, [filter]: c[filter as 'raw' | 'jpg'] === undefined ? undefined : Math.max(0, c[filter as 'raw' | 'jpg']! - ids.length) }));
            }}
            onRestored={(nodes) =>
              setItems((cur) =>
                [...cur, ...nodes.filter((n) => !cur.some((c) => c.id === n.id))].sort((a, b) => timeOf(b) - timeOf(a)),
              )
            }
            rawBasesForPairSelect={index?.rawBases}
            albumCreate={albumCreate}
          />
        ) : undefined
      }
    />
  );
}
