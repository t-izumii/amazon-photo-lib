/**
 * 選択状態。イミュータブルに扱い、操作ごとに新しい状態を返す（Preact の state にそのまま入れる）。
 */
import { baseNameOf, categoryOf, type Named } from './classify';

export interface SelectionState {
  ids: ReadonlySet<string>;
  /** Shift+クリックの起点 */
  anchor: string | null;
}

export const emptySelection: SelectionState = { ids: new Set(), anchor: null };

/** 1件の選択を切り替える */
export function toggle(s: SelectionState, id: string): SelectionState {
  const ids = new Set(s.ids);
  if (ids.has(id)) ids.delete(id);
  else ids.add(id);
  return { ids, anchor: id };
}

/**
 * Shift+クリック。起点から id までを（表示順で）選択に加える。
 * 起点がない・表示中にないときは普通の切り替えにする。
 */
export function selectRange(s: SelectionState, id: string, orderedIds: readonly string[]): SelectionState {
  const from = s.anchor ? orderedIds.indexOf(s.anchor) : -1;
  const to = orderedIds.indexOf(id);
  if (from < 0 || to < 0) return toggle(s, id);
  const [a, b] = from < to ? [from, to] : [to, from];
  const ids = new Set(s.ids);
  for (let i = a; i <= b; i++) ids.add(orderedIds[i]);
  return { ids, anchor: s.anchor };
}

export function handleClick(s: SelectionState, id: string, shift: boolean, orderedIds: readonly string[]): SelectionState {
  return shift ? selectRange(s, id, orderedIds) : toggle(s, id);
}

/** 表示中のものをすべて選ぶ（絞り込み中なら絞り込んだ分だけ） */
export function selectAll(visibleIds: readonly string[]): SelectionState {
  return { ids: new Set(visibleIds), anchor: null };
}

export function clear(): SelectionState {
  return emptySelection;
}

/** 表示から消えたものを選択から外す */
export function retain(s: SelectionState, existingIds: ReadonlySet<string>): SelectionState {
  let changed = false;
  const ids = new Set<string>();
  for (const id of s.ids) {
    if (existingIds.has(id)) ids.add(id);
    else changed = true;
  }
  if (!changed) return s;
  return { ids, anchor: s.anchor && ids.has(s.anchor) ? s.anchor : null };
}

/**
 * 「RAWとペアのJPGだけ選択」：同じ名前の RAW がある JPG だけを選ぶ。
 * RAW を残して JPG を整理する用途。対象は渡した一覧（表示中のもの）の中だけ。
 */
export function selectJpgsWithRaw(items: readonly Named[], rawBasesOverride?: ReadonlySet<string>): SelectionState {
  const rawBases = rawBasesOverride ?? new Set(items.filter((i) => categoryOf(i.name) === 'raw').map((i) => baseNameOf(i.name)));
  const ids = new Set<string>();
  for (const it of items) {
    if (categoryOf(it.name) === 'jpg' && rawBases.has(baseNameOf(it.name))) ids.add(it.id);
  }
  return { ids, anchor: null };
}
