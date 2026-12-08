/**
 * 見えている行だけ描画するグリッド。
 * - サムネイルはスクロールが止まって100ms後に読み込む
 * - 下端に近づいたら onEndReached で続きを読む
 * - 矢印キーで移動、Enter・クリックで全画面プレビュー、Space で選択、Cmd/Ctrl+A ですべて選択
 * - 正方形に切り抜かず、元の縦横比のまま行の高さをそろえて並べる（フォルダカードは縦横比1の正方形）
 * - チェックを押したまま動かすと、押した位置から今の位置までを表示順でまとめて選ぶ（端に近づくと自動でスクロール）。
 *   選択中は写真の上から始めてもよい（フォルダ画面はドラッグで移動するため、チェックからだけ）
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { DriveNode } from '../api/types';
import { isFolder } from '../api/types';
import { aspectOf } from '../core/format';
import { buildJustifiedRows, GAP, HEADER_HEIGHT, rowOffsets, verticalNeighbor, visibleRange, type Section } from '../core/layout';
import { paintRange } from '../core/selection';
import { CategoryBadge, ThumbImage } from './Thumb';

export const DRAG_MIME = 'application/x-amazon-photos-ext-ids';

export interface GridProps {
  sections: Section<DriveNode>[];
  /** 行の高さの目安（S/M/L） */
  tile: number;
  ownerId?: string;
  selected: ReadonlySet<string>;
  pairedIds: ReadonlySet<string>;
  onToggle: (id: string, shift: boolean) => void;
  /** 見出し（日付など）のチェックで、そのまとまりをまとめて選ぶ・外す */
  onToggleSection?: (ids: string[]) => void;
  /** ドラッグでの範囲選択。選択全体と、起点のIDを渡す */
  onPaintSelect?: (ids: Set<string>, anchorId: string) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onOpen: (node: DriveNode) => void;
  onEndReached?: () => void;
  loading?: boolean;
  emptyText?: string;
  /** 指定するとファイルとフォルダをドラッグでき、フォルダカードへのドロップで呼ばれる */
  onDropToFolder?: (folder: DriveNode, draggedIds: string[]) => void;
  /** スクロール位置を戻したいときに変える */
  resetKey?: string;
}

/** ドロップされたデータから ID の一覧を取り出す（形が違えば空） */
export function parseDraggedIds(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

const SCROLL_IDLE_MS = 100;
/** これだけ動いたらドラッグでの範囲選択とみなす（それまではふつうのクリック） */
const PAINT_THRESHOLD = 6;
/** 上下の端からこの距離に入ったら自動でスクロールする */
const AUTO_SCROLL_EDGE = 56;
const AUTO_SCROLL_MAX = 28;

interface Paint {
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  anchor: number;
  last: number;
  add: boolean;
  base: ReadonlySet<string>;
  active: boolean;
}

export function Grid(props: GridProps) {
  const { sections, tile, selected, pairedIds, onToggle, onOpen, onEndReached, onDropToFolder } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [viewport, setViewport] = useState(600);
  const [scrollTop, setScrollTop] = useState(0);
  const [loadEnabled, setLoadEnabled] = useState(true);
  const [focusIndex, setFocusIndex] = useState(0);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const idleTimer = useRef<number | undefined>(undefined);
  const focusAfterRender = useRef(false);
  const [painting, setPainting] = useState(false);
  const paint = useRef<Paint | null>(null);
  const suppressClick = useRef(false);
  const autoScrollFrame = useRef<number | undefined>(undefined);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      setWidth(el.clientWidth - 2 * GAP);
      setViewport(el.clientHeight);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    setScrollTop(0);
    setFocusIndex(0);
  }, [props.resetKey]);

  const rows = useMemo(() => buildJustifiedRows(sections, Math.max(width, tile), tile, aspectOf), [sections, width, tile]);
  const offsets = useMemo(() => rowOffsets(rows, tile), [rows, tile]);
  const flat = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  const totalHeight = offsets[offsets.length - 1] ?? 0;
  const [start, end] = visibleRange(offsets, scrollTop, viewport);

  // 下端に近づいたら続きを読む
  useEffect(() => {
    if (!onEndReached || props.loading) return;
    if (scrollTop + viewport > totalHeight - viewport * 1.5) onEndReached();
  }, [scrollTop, viewport, totalHeight, onEndReached, props.loading]);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setScrollTop(el.scrollTop);
    setLoadEnabled(false);
    clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setLoadEnabled(true), SCROLL_IDLE_MS);
  }, []);

  useEffect(() => () => {
    clearTimeout(idleTimer.current);
  }, []);

  // フォーカス中のマスを見える位置へ
  const ensureVisible = (index: number) => {
    const el = scrollRef.current;
    if (!el) return;
    const rowIdx = rows.findIndex((r) => r.kind === 'items' && index >= r.firstIndex && index < r.firstIndex + r.items.length);
    if (rowIdx < 0) return;
    const top = offsets[rowIdx];
    const bottom = offsets[rowIdx + 1];
    if (top < el.scrollTop) el.scrollTop = top - (rows[rowIdx - 1]?.kind === 'header' ? HEADER_HEIGHT : 0);
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
  };

  useEffect(() => {
    if (!focusAfterRender.current) return;
    focusAfterRender.current = false;
    const btn = scrollRef.current?.querySelector<HTMLElement>(`[data-index="${focusIndex}"] .ap-tile-main`);
    btn?.focus({ preventScroll: true });
  });

  // フォーカスがページ本体にあるときも Cmd/Ctrl+A ですべて選択できるようにする
  // （入力欄などにフォーカスがあるときは元の画面の動きを邪魔しない）
  useEffect(() => {
    const onDocKey = (e: KeyboardEvent) => {
      if (document.activeElement !== document.body) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        props.onSelectAll();
      }
    };
    document.addEventListener('keydown', onDocKey);
    return () => document.removeEventListener('keydown', onDocKey);
  }, [props.onSelectAll]);

  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      props.onSelectAll();
      return;
    }
    if (e.key === 'Escape' && selected.size > 0) {
      e.preventDefault();
      props.onClearSelection();
      return;
    }
    const horizontal: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 };
    const vertical: Record<string, 1 | -1> = { ArrowDown: 1, ArrowUp: -1 };
    if ((e.key in horizontal || e.key in vertical) && flat.length > 0) {
      e.preventDefault();
      const moved = e.key in horizontal ? focusIndex + horizontal[e.key] : verticalNeighbor(rows, focusIndex, vertical[e.key], tile);
      const next = Math.min(flat.length - 1, Math.max(0, moved));
      setFocusIndex(next);
      ensureVisible(next);
      focusAfterRender.current = true;
    }
  };

  // ---------------------------------------------------------- ドラッグでの範囲選択

  // 自動スクロールの間に続きが読み込まれても、最新の並びで計算する
  const live = useRef({ flat, onPaintSelect: props.onPaintSelect });
  live.current = { flat, onPaintSelect: props.onPaintSelect };

  const indexAt = (x: number, y: number): number => {
    const root = scrollRef.current?.getRootNode() as Document | ShadowRoot | undefined;
    const el = root?.elementFromPoint?.(x, y) ?? null;
    const tile = el?.closest<HTMLElement>('[data-index]');
    return tile && scrollRef.current?.contains(tile) ? Number(tile.dataset.index) : -1;
  };

  const updatePaint = () => {
    const p = paint.current;
    const { flat: list, onPaintSelect } = live.current;
    if (!p?.active || !onPaintSelect) return;
    const i = indexAt(p.x, p.y);
    // すき間や見出しの上では、直前のマスのまま
    if (i >= 0) p.last = i;
    const anchorNode = list[p.anchor];
    if (!anchorNode) return;
    onPaintSelect(paintRange(p.base, list.map((n) => n.id), p.anchor, p.last, p.add), anchorNode.id);
  };

  const stopAutoScroll = () => {
    if (autoScrollFrame.current !== undefined) cancelAnimationFrame(autoScrollFrame.current);
    autoScrollFrame.current = undefined;
  };

  const autoScrollStep = () => {
    autoScrollFrame.current = undefined;
    const el = scrollRef.current;
    const p = paint.current;
    if (!el || !p?.active) return;
    const rect = el.getBoundingClientRect();
    let dy = 0;
    if (p.y < rect.top + AUTO_SCROLL_EDGE) dy = -Math.ceil(((rect.top + AUTO_SCROLL_EDGE - p.y) / AUTO_SCROLL_EDGE) * AUTO_SCROLL_MAX);
    else if (p.y > rect.bottom - AUTO_SCROLL_EDGE) dy = Math.ceil(((p.y - (rect.bottom - AUTO_SCROLL_EDGE)) / AUTO_SCROLL_EDGE) * AUTO_SCROLL_MAX);
    if (dy === 0) return;
    el.scrollTop += Math.max(-AUTO_SCROLL_MAX, Math.min(AUTO_SCROLL_MAX, dy));
    updatePaint();
    autoScrollFrame.current = requestAnimationFrame(autoScrollStep);
  };

  const endPaint = () => {
    const p = paint.current;
    paint.current = null;
    stopAutoScroll();
    if (!p?.active) return;
    setPainting(false);
    // 指を離したあとのクリックで、起点のマスが切り替わったり全画面プレビューが開いたりしないように
    suppressClick.current = true;
    window.setTimeout(() => (suppressClick.current = false), 0);
  };

  // グリッドの外で指を離した・ウィンドウから離れたときも、範囲選択を終える
  useEffect(() => {
    const end = () => paint.current && endPaint();
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
    window.addEventListener('blur', end);
    return () => {
      window.removeEventListener('pointerup', end, true);
      window.removeEventListener('pointercancel', end, true);
      window.removeEventListener('blur', end);
      stopAutoScroll();
    };
  }, []);

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || !props.onPaintSelect) return;
    const target = e.target as HTMLElement;
    const tile = target.closest<HTMLElement>('[data-index]');
    if (!tile) return;
    const onCheck = target.classList.contains('ap-check');
    if (!onCheck && (selected.size === 0 || onDropToFolder)) return;
    const index = Number(tile.dataset.index);
    const node = flat[index];
    if (!node) return;
    paint.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      anchor: index,
      last: index,
      add: !selected.has(node.id),
      base: selected,
      active: false,
    };
  };

  const onPointerMove = (e: PointerEvent) => {
    const p = paint.current;
    if (!p || e.pointerId !== p.pointerId) return;
    // ボタンを離したあとの動き（離したことを取りこぼしたとき）では続けない
    if ((e.buttons & 1) === 0) {
      endPaint();
      return;
    }
    p.x = e.clientX;
    p.y = e.clientY;
    if (!p.active) {
      if (Math.hypot(p.x - p.startX, p.y - p.startY) < PAINT_THRESHOLD) return;
      p.active = true;
      setPainting(true);
      try {
        // 外に出ても動きを受け取れるように（取れなくても範囲選択は続ける）
        scrollRef.current?.setPointerCapture(e.pointerId);
      } catch {
        /* 何もしない */
      }
    }
    e.preventDefault();
    updatePaint();
    if (autoScrollFrame.current === undefined) autoScrollFrame.current = requestAnimationFrame(autoScrollStep);
  };

  const draggedIdsFor = (node: DriveNode) => (selected.has(node.id) ? [...selected] : [node.id]);

  const renderTile = (node: DriveNode, index: number, w: number, h: number) => {
    const isSel = selected.has(node.id);
    const folder = isFolder(node);
    const tileProps = {
      key: node.id,
      'data-index': index,
      'data-id': node.id,
      class: `ap-tile ${folder ? 'is-folder' : ''} ${isSel ? 'is-selected' : ''} ${dropTarget === node.id ? 'is-drop' : ''}`,
      style: { width: `${w}px`, height: `${h}px` },
      draggable: !!onDropToFolder,
      onDragStart: (e: DragEvent) => {
        e.dataTransfer?.setData(DRAG_MIME, JSON.stringify(draggedIdsFor(node)));
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      },
      ...(folder && onDropToFolder
        ? {
            onDragOver: (e: DragEvent) => {
              if (!e.dataTransfer?.types.includes(DRAG_MIME)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              setDropTarget(node.id);
            },
            onDragLeave: () => setDropTarget((d) => (d === node.id ? null : d)),
            onDrop: (e: DragEvent) => {
              e.preventDefault();
              setDropTarget(null);
              const ids = parseDraggedIds(e.dataTransfer?.getData(DRAG_MIME)).filter((id) => id !== node.id);
              if (ids.length) onDropToFolder(node, ids);
            },
          }
        : {}),
    };
    return (
      <div {...tileProps}>
        <button
          type="button"
          class="ap-tile-main"
          tabIndex={index === focusIndex ? 0 : -1}
          aria-label={`${folder ? 'フォルダ ' : ''}${node.name}`}
          aria-pressed={isSel}
          onFocus={() => setFocusIndex(index)}
          onClick={(e) => {
            setFocusIndex(index);
            if (e.shiftKey || e.metaKey || e.ctrlKey || selected.size > 0) {
              onToggle(node.id, e.shiftKey);
            } else {
              onOpen(node);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === ' ') {
              e.preventDefault();
              onToggle(node.id, e.shiftKey);
            }
          }}
        >
          {folder ? (
            <div class="ap-folder-card">
              <span class="ap-folder-icon" aria-hidden="true">📁</span>
              <span class="ap-folder-name">{node.name}</span>
            </div>
          ) : (
            <ThumbImage
              node={node}
              size={Math.max(w, h)}
              ownerId={props.ownerId}
              loadEnabled={loadEnabled}
              className="is-contain"
            />
          )}
        </button>
        <input
          type="checkbox"
          class="ap-check"
          tabIndex={-1}
          checked={isSel}
          aria-label={`${node.name} を選択`}
          onClick={(e) => {
            e.stopPropagation();
            onToggle(node.id, (e as MouseEvent).shiftKey);
          }}
        />
        {!folder && <CategoryBadge node={node} paired={pairedIds.has(node.id)} />}
        {!folder && h >= 200 && w >= 140 && <span class="ap-tile-name">{node.name}</span>}
      </div>
    );
  };

  return (
    <div
      class={`ap-grid-scroll ${painting ? 'is-painting' : ''}`}
      tabIndex={-1}
      ref={scrollRef}
      onScroll={onScroll}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endPaint}
      onPointerCancel={endPaint}
      onClickCapture={(e) => {
        if (!suppressClick.current) return;
        suppressClick.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
      // 範囲選択を始めたら、フォルダへの移動のドラッグは始めない
      onDragStartCapture={(e) => paint.current && e.preventDefault()}
      role="grid"
      aria-rowcount={rows.length}
    >
      {rows.length === 0 && !props.loading && <p class="ap-empty">{props.emptyText ?? '表示するものがありません'}</p>}
      <div class="ap-grid-inner" style={{ height: `${totalHeight}px` }}>
        {rows.slice(start, end).map((row, i) => {
          const top = offsets[start + i];
          if (row.kind === 'header') {
            const items = sections[row.section]?.items ?? [];
            const on = items.filter((n) => selected.has(n.id)).length;
            const state = on === 0 ? 'none' : on === items.length ? 'all' : 'some';
            return (
              <h3 key={row.key} class="ap-grid-header" style={{ top: `${top}px`, height: `${HEADER_HEIGHT}px` }}>
                {props.onToggleSection ? (
                  <button
                    type="button"
                    class={`ap-section-check is-${state}`}
                    role="checkbox"
                    aria-checked={state === 'all' ? 'true' : state === 'some' ? 'mixed' : 'false'}
                    aria-label={`${row.label} の ${items.length} 件を${state === 'all' ? '選択解除' : 'すべて選択'}`}
                    onClick={() => props.onToggleSection!(items.map((n) => n.id))}
                  >
                    <span class="ap-section-box" aria-hidden="true" />
                    {row.label}
                  </button>
                ) : (
                  row.label
                )}
                <span class="ap-section-count">{items.length.toLocaleString('ja-JP')} 件</span>
              </h3>
            );
          }
          return (
            <div key={row.key} class="ap-grid-row" role="row" style={{ top: `${top}px`, gap: `${GAP}px` }}>
              {row.items.map((node, j) => renderTile(node, row.firstIndex + j, row.widths?.[j] ?? tile, row.height ?? tile))}
            </div>
          );
        })}
      </div>
      {props.loading && <p class="ap-loading">読み込み中…</p>}
    </div>
  );
}
