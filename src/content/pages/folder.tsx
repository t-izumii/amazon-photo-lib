/**
 * フォルダ画面：「一覧 / グリッド」の切り替えと、グリッド表示（機能1・機能3）。
 * 「一覧」のときは元の画面のまま（ツールバーだけ出す）。
 */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { getNode, getRoot, listAllChildren } from '../../api/client';
import { PAGE_URLS } from '../../api/endpoints';
import type { DriveNode } from '../../api/types';
import { isFolder } from '../../api/types';
import {
  countCategories,
  findPairedIds,
  matchesFilter,
  matchesPairFilter,
  type FilterMode,
  type PairFilter,
} from '../../core/classify';
import { nodeCategory } from '../../core/format';
import { THUMB_SIZES, type Section, type ThumbSizeKey } from '../../core/layout';
import { getItem, KEYS, setItem } from '../../core/storage';
import { FilterBar } from '../../ui/FilterBar';
import { LibraryView, type FolderContext } from '../../ui/LibraryView';
import { Shell, SizePicker, useHeaderBottom } from '../../ui/Shell';
import { headerBottom } from '../mount';
import { navigateInPage } from '../navigate';

type ViewMode = 'list' | 'grid';

const byName = (a: DriveNode, b: DriveNode) => a.name.localeCompare(b.name, 'ja', { numeric: true });

/** ルートまでの祖先をたどる（移動先ピッカーとドロップ先のパスに使う） */
async function loadAncestors(node: DriveNode, rootId: string): Promise<{ ids: string[]; names: string[] }> {
  const ids: string[] = [];
  const names: string[] = [];
  let cur = node;
  for (let i = 0; i < 40 && cur.id !== rootId && cur.parents[0]; i++) {
    const parent = await getNode(cur.parents[0]);
    ids.unshift(parent.id);
    names.unshift(parent.id === rootId ? 'すべてのフォルダ' : parent.name);
    cur = parent;
  }
  return { ids, names };
}

export function FolderApp({ folderId, onFatal }: { folderId: string | null; onFatal: (e: unknown) => void }) {
  const top = useHeaderBottom(headerBottom);
  const [view, setView] = useState<ViewMode | null>(null);
  const [sizeKey, setSizeKey] = useState<ThumbSizeKey>('M');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [pairFilter, setPairFilter] = useState<PairFilter>('all');
  const [items, setItems] = useState<DriveNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [ownerId, setOwnerId] = useState<string>();
  const [ctx, setCtx] = useState<FolderContext>();

  useEffect(() => {
    getItem<ViewMode>(KEYS.folderViewMode, 'list').then(setView);
    getItem<ThumbSizeKey>(KEYS.thumbSize, 'M').then(setSizeKey);
  }, []);

  // フォルダの情報（名前と祖先）
  useEffect(() => {
    let alive = true;
    (async () => {
      const root = await getRoot();
      setOwnerId(root.ownerId);
      const id = folderId ?? root.id;
      const node = id === root.id ? root : await getNode(id);
      const rootRef = { id: root.id, name: 'すべてのフォルダ' };
      if (!alive) return;
      setCtx({ id, name: id === root.id ? rootRef.name : node.name, pathIds: [], pathNames: [], root: rootRef });
      const anc = await loadAncestors(node, root.id);
      if (alive) setCtx((c) => c && { ...c, pathIds: anc.ids, pathNames: anc.names });
    })().catch((e) => alive && onFatal(e));
    return () => {
      alive = false;
    };
  }, [folderId]);

  // グリッドのときだけ中身を読む
  useEffect(() => {
    if (view !== 'grid' || !ctx) return;
    const ctrl = new AbortController();
    setItems([]);
    setLoading(true);
    setTruncated(false);
    const acc: DriveNode[] = [];
    listAllChildren(
      ctx.id,
      (page) => {
        acc.push(...page.items);
        if (!ctrl.signal.aborted) setItems([...acc]);
      },
      { signal: ctrl.signal },
    )
      .then((r) => !ctrl.signal.aborted && setTruncated(r.truncated))
      .catch((e) => !ctrl.signal.aborted && onFatal(e))
      .finally(() => !ctrl.signal.aborted && setLoading(false));
    return () => ctrl.abort();
  }, [view, ctx?.id]);

  const { folders, files } = useMemo(() => {
    const folders = items.filter(isFolder).sort(byName);
    const files = items.filter((n) => !isFolder(n) && n.kind === 'FILE').sort(byName);
    return { folders, files };
  }, [items]);

  const pairedIds = useMemo(() => findPairedIds(files), [files]);
  const counts = useMemo(() => countCategories(files), [files]);
  const visibleFiles = useMemo(
    () => files.filter((n) => matchesFilter(nodeCategory(n), filter) && (filter === 'all' || matchesPairFilter(pairedIds.has(n.id), pairFilter))),
    [files, filter, pairFilter, pairedIds],
  );
  // RAW / JPG で絞り込んでいるときはフォルダを出さない（すべて選択で RAW だけを選べるように）
  const visibleFolders = useMemo(() => (filter === 'all' ? folders : []), [filter, folders]);
  const sections: Section<DriveNode>[] = useMemo(
    () => [
      { key: 'folders', items: visibleFolders },
      { key: 'files', items: visibleFiles },
    ],
    [visibleFolders, visibleFiles],
  );
  const visible = useMemo(() => [...visibleFolders, ...visibleFiles], [visibleFolders, visibleFiles]);

  if (view === null) return null;

  const changeView = (v: ViewMode) => {
    setView(v);
    void setItem(KEYS.folderViewMode, v);
  };
  const changeSize = (k: ThumbSizeKey) => {
    setSizeKey(k);
    void setItem(KEYS.thumbSize, k);
  };

  const toolbar = (
    <>
      <div class="ap-seg" role="radiogroup" aria-label="表示の切り替え">
        {(['list', 'grid'] as const).map((v) => (
          <button type="button" role="radio" aria-checked={view === v} class={`ap-seg-btn ${view === v ? 'is-on' : ''}`} onClick={() => changeView(v)}>
            {v === 'list' ? '一覧' : 'グリッド'}
          </button>
        ))}
      </div>
      {view === 'grid' && (
        <>
          <SizePicker value={sizeKey} onChange={changeSize} />
          <FilterBar
            mode={filter}
            onMode={setFilter}
            counts={counts}
            pair={{ value: pairFilter, onChange: setPairFilter }}
          />
          {truncated && <span class="ap-muted">先頭 9,999 件まで表示しています</span>}
        </>
      )}
    </>
  );

  return (
    <Shell
      top={top}
      toolbar={toolbar}
      overlay={
        view === 'grid' && ctx ? (
          <LibraryView
            visible={visible}
            sections={sections}
            tile={THUMB_SIZES[sizeKey]}
            ownerId={ownerId}
            pairedIds={pairedIds}
            loading={loading}
            emptyText={filter === 'all' ? 'このフォルダは空です' : '該当するファイルはありません'}
            resetKey={ctx.id}
            folder={ctx}
            onOpenFolder={(n) => navigateInPage(PAGE_URLS.folderUrl(n.id))}
            onOpenOriginal={(n) => {
              // 重ねたグリッドの下に隠れないよう、この画面では一覧に戻してから開く（保存はしない）
              setView('list');
              navigateInPage(PAGE_URLS.photoUrl(n.id, ctx.id));
            }}
            onRemoved={(ids) => {
              const gone = new Set(ids);
              setItems((cur) => cur.filter((n) => !gone.has(n.id)));
            }}
            onRestored={(nodes) => setItems((cur) => [...cur, ...nodes.filter((n) => !cur.some((c) => c.id === n.id))])}
          />
        ) : undefined
      }
    />
  );
}
