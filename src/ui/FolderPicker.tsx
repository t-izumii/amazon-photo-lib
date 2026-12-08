/**
 * 移動先フォルダの選択。ツリー表示で、開いたときに中身を読み込む。名前で絞り込める。
 * 最近使った移動先を5件まで上に出す。
 * 自分自身や、自分の下にあるフォルダは選べない。
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { listAllChildren } from '../api/client';
import type { DriveNode } from '../api/types';
import { getItem, KEYS, setItem } from '../core/storage';
import { trapTab } from './ConfirmDialog';

export interface FolderRef {
  id: string;
  name: string;
  /** ルートからの祖先ID（自分は含まない） */
  pathIds: string[];
  pathNames: string[];
}

export const RECENT_MAX = 5;

export async function loadRecentDestinations(): Promise<FolderRef[]> {
  return getItem<FolderRef[]>(KEYS.recentDestinations, []);
}

export async function rememberDestination(f: FolderRef): Promise<void> {
  const cur = await loadRecentDestinations();
  await setItem(KEYS.recentDestinations, [f, ...cur.filter((x) => x.id !== f.id)].slice(0, RECENT_MAX));
}

/** 移動先として選べない理由。選べるなら null */
export function blockedReason(f: Pick<FolderRef, 'id' | 'pathIds'>, movingIds: ReadonlySet<string>, currentFolderId: string): string | null {
  if (movingIds.has(f.id)) return '移動するフォルダ自身です';
  if (f.pathIds.some((id) => movingIds.has(id))) return '移動するフォルダの中です';
  if (f.id === currentFolderId) return '今のフォルダです';
  return null;
}

type Loaded = DriveNode[] | 'loading' | 'error';

interface Props {
  root: { id: string; name: string };
  movingIds: ReadonlySet<string>;
  currentFolderId: string;
  /** 今のフォルダの祖先（ツリーを最初から開いておく） */
  initialExpanded?: string[];
  onPick: (f: FolderRef) => void;
  onCancel: () => void;
}

export function FolderPicker({ root, movingIds, currentFolderId, initialExpanded, onPick, onCancel }: Props) {
  const [children, setChildren] = useState<Map<string, Loaded>>(new Map());
  const [expanded, setExpanded] = useState<Set<string>>(new Set([root.id, ...(initialExpanded ?? [])]));
  const [chosen, setChosen] = useState<FolderRef | null>(null);
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState<FolderRef[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    searchRef.current?.focus();
    loadRecentDestinations().then(setRecent);
  }, []);

  const load = (id: string) => {
    if (children.has(id)) return;
    setChildren((m) => new Map(m).set(id, 'loading'));
    const acc: DriveNode[] = [];
    listAllChildren(id, (p) => acc.push(...p.items.filter((n) => n.kind === 'FOLDER')), { foldersOnly: true })
      .then(() => {
        acc.sort((a, b) => a.name.localeCompare(b.name, 'ja', { numeric: true }));
        setChildren((m) => new Map(m).set(id, acc));
      })
      .catch((e) => {
        console.warn('[amazon-photos-ext] フォルダを読めませんでした', e);
        setChildren((m) => new Map(m).set(id, 'error'));
      });
  };

  useEffect(() => {
    expanded.forEach(load);
  }, [expanded]);

  const toggleExpand = (id: string) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  // 名前での絞り込み（読み込み済みのフォルダが対象）
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const out: FolderRef[] = [];
    const walk = (id: string, pathIds: string[], pathNames: string[]) => {
      const kids = children.get(id);
      if (!Array.isArray(kids)) return;
      for (const k of kids) {
        const ref = { id: k.id, name: k.name, pathIds, pathNames };
        if (k.name.toLowerCase().includes(q)) out.push(ref);
        walk(k.id, [...pathIds, k.id], [...pathNames, k.name]);
      }
    };
    walk(root.id, [root.id], [root.name]);
    return out.slice(0, 200);
  }, [query, children, root]);

  const renderOption = (f: FolderRef, label: string, extra?: preact.ComponentChildren) => {
    const reason = blockedReason(f, movingIds, currentFolderId);
    return (
      <button
        type="button"
        class={`ap-picker-item ${chosen?.id === f.id ? 'is-chosen' : ''}`}
        disabled={!!reason}
        title={reason ?? f.pathNames.concat(f.name).join(' / ')}
        aria-pressed={chosen?.id === f.id}
        onClick={() => setChosen(f)}
        onDblClick={() => !reason && onPick(f)}
      >
        <span aria-hidden="true">📁</span> {label}
        {extra}
        {reason && <span class="ap-muted">（{reason}）</span>}
      </button>
    );
  };

  const renderTree = (id: string, name: string, pathIds: string[], pathNames: string[], depth: number): preact.ComponentChildren => {
    const isOpen = expanded.has(id);
    const kids = children.get(id);
    const ref: FolderRef = { id, name, pathIds, pathNames };
    return (
      <li key={id} role="treeitem" aria-expanded={isOpen}>
        <div class="ap-tree-row" style={{ paddingLeft: `${depth * 16}px` }}>
          <button type="button" class="ap-tree-toggle" onClick={() => toggleExpand(id)} aria-label={isOpen ? `${name} を閉じる` : `${name} を開く`}>
            {isOpen ? '▾' : '▸'}
          </button>
          {renderOption(ref, name)}
        </div>
        {isOpen && (
          <ul role="group">
            {kids === 'loading' && <li class="ap-muted" style={{ paddingLeft: `${(depth + 1) * 16 + 24}px` }}>読み込み中…</li>}
            {kids === 'error' && <li class="ap-muted is-error" style={{ paddingLeft: `${(depth + 1) * 16 + 24}px` }}>読み込めませんでした</li>}
            {Array.isArray(kids) && kids.length === 0 && <li class="ap-muted" style={{ paddingLeft: `${(depth + 1) * 16 + 24}px` }}>サブフォルダなし</li>}
            {Array.isArray(kids) && kids.map((k) => renderTree(k.id, k.name, [...pathIds, id], [...pathNames, name], depth + 1))}
          </ul>
        )}
      </li>
    );
  };

  const chosenReason = chosen ? blockedReason(chosen, movingIds, currentFolderId) : '選んでください';

  return (
    <div class="ap-modal-backdrop" onClick={(e) => e.target === e.currentTarget && onCancel()}>
      <div
        class="ap-modal ap-picker"
        role="dialog"
        aria-modal="true"
        aria-label="移動先のフォルダを選ぶ"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onCancel();
          trapTab(e);
        }}
      >
        <h2 class="ap-modal-title">移動先のフォルダを選ぶ</h2>
        <input
          type="search"
          class="ap-input"
          placeholder="名前で絞り込む（開いたことのあるフォルダから探します）"
          value={query}
          onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
          ref={searchRef}
        />
        <div class="ap-picker-body">
          {recent.length > 0 && !query && (
            <section>
              <h3 class="ap-picker-heading">最近使った移動先</h3>
              {recent.map((f) => renderOption(f, f.name, <span class="ap-muted ap-path">{f.pathNames.join(' / ')}</span>))}
            </section>
          )}
          {query ? (
            <section>
              <h3 class="ap-picker-heading">「{query}」に一致するフォルダ</h3>
              {matches.length === 0 && <p class="ap-muted">見つかりません。ツリーで開くと探せる範囲が広がります。</p>}
              {matches.map((f) => renderOption(f, f.name, <span class="ap-muted ap-path">{f.pathNames.join(' / ')}</span>))}
            </section>
          ) : (
            <ul class="ap-tree" role="tree">{renderTree(root.id, root.name, [], [], 0)}</ul>
          )}
        </div>
        <div class="ap-modal-actions">
          <span class="ap-muted ap-picker-chosen">{chosen ? [...chosen.pathNames, chosen.name].join(' / ') : ''}</span>
          <button type="button" class="ap-btn" onClick={onCancel}>キャンセル</button>
          <button type="button" class="ap-btn ap-btn-primary" disabled={!!chosenReason} onClick={() => chosen && onPick(chosen)}>
            ここへ移動
          </button>
        </div>
      </div>
    </div>
  );
}
