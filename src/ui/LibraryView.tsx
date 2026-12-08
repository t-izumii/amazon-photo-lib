/**
 * グリッド・選択・全画面プレビュー・削除・移動をまとめた画面。
 * フォルダ画面と写真タブ（RAW/JPG の重ね表示）で共通に使う。
 * データの読み込みと絞り込みは呼び出し側（pages/*）が持つ。
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { countChildren } from '../api/client';
import {
  MAX_ITEMS_PER_OPERATION,
  runBatch,
  type BatchProgress,
  type BatchResult,
  type MutationKind,
  type MutationTarget,
} from '../api/mutations';
import type { DriveNode } from '../api/types';
import { isFolder } from '../api/types';
import { nodeCategory } from '../core/format';
import type { Section } from '../core/layout';
import * as sel from '../core/selection';
import { ConfirmDialog, summarize, SummaryList } from './ConfirmDialog';
import { FolderPicker, rememberDestination, type FolderRef } from './FolderPicker';
import { Grid } from './Grid';
import { Lightbox } from './Lightbox';
import { ProgressDialog } from './Progress';
import { SelectionBar } from './SelectionBar';
import { Toast, type ToastData } from './Toast';

export interface FolderContext {
  id: string;
  name: string;
  /** ルートからの祖先（自分は含まない） */
  pathIds: string[];
  pathNames: string[];
  root: { id: string; name: string };
}

interface Props {
  /** 表示中（絞り込み後）のノード。表示順 */
  visible: DriveNode[];
  sections: Section<DriveNode>[];
  tile: number;
  ownerId?: string;
  pairedIds: ReadonlySet<string>;
  loading?: boolean;
  emptyText?: string;
  resetKey?: string;
  onEndReached?: () => void;
  /** フォルダ画面のときだけ。移動ができるようになる */
  folder?: FolderContext;
  onOpenFolder?: (node: DriveNode) => void;
  onOpenOriginal: (node: DriveNode) => void;
  /** 書き込みのあと、表示から消す・戻す */
  onRemoved: (ids: string[]) => void;
  onRestored: (nodes: DriveNode[]) => void;
  /** 「RAWとペアのJPGだけ選択」で使う RAW の名前（ライブラリ全体の索引があるとき） */
  rawBasesForPairSelect?: ReadonlySet<string>;
}

type Pending =
  | { kind: 'trash'; nodes: DriveNode[]; fromLightbox?: boolean }
  | { kind: 'pick'; nodes: DriveNode[] }
  | { kind: 'move'; nodes: DriveNode[]; dest: FolderRef };

interface Running {
  title: string;
  progress: BatchProgress;
  result: BatchResult | null;
  ctrl: AbortController;
  onClose: () => void;
}

let toastSeq = 0;

export function LibraryView(props: Props) {
  const { visible, folder } = props;
  const [selection, setSelection] = useState<sel.SelectionState>(sel.emptySelection);
  const [lightboxId, setLightboxId] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [folderCount, setFolderCount] = useState<number | 'loading' | 'error' | undefined>();
  const [running, setRunning] = useState<Running | null>(null);
  const [toast, setToast] = useState<ToastData | null>(null);
  const byId = useRef(new Map<string, DriveNode>());
  const rootRef = useRef<HTMLDivElement>(null);
  const returnFocusTo = useRef<string | null>(null);

  // 全画面プレビューを閉じたら元のマスにフォーカスを戻す（キー操作を続けられるように）
  useEffect(() => {
    if (lightboxId !== null || returnFocusTo.current === null) return;
    const id = returnFocusTo.current;
    returnFocusTo.current = null;
    const root = rootRef.current;
    const btn = root?.querySelector<HTMLElement>(`.ap-tile[data-id="${CSS.escape(id)}"] .ap-tile-main`);
    (btn ?? root?.querySelector<HTMLElement>('.ap-grid-scroll'))?.focus({ preventScroll: true });
  }, [lightboxId]);
  // Lightbox から削除したあとに出す1枚（確認ダイアログを挟むので一時的に覚えておく）
  const pendingLightboxNext = useRef<string | null>(null);

  useEffect(() => {
    // 見えなくなった（絞り込み・削除）ものを選択から外す。ノードは覚えておく（元に戻す用）
    visible.forEach((n) => byId.current.set(n.id, n));
    setSelection((s) => sel.retain(s, new Set(visible.map((n) => n.id))));
  }, [visible]);

  const files = useMemo(() => visible.filter((n) => !isFolder(n)), [visible]);
  const hasJpg = useMemo(() => files.some((n) => nodeCategory(n) === 'jpg'), [files]);
  const orderedIds = useMemo(() => props.sections.flatMap((s) => s.items.map((n) => n.id)), [props.sections]);
  const lightboxIndex = lightboxId ? files.findIndex((n) => n.id === lightboxId) : -1;

  const showToast = (t: Omit<ToastData, 'id'>) => setToast({ ...t, id: ++toastSeq });
  const reloadAction = { label: '元の画面を再読み込み', onClick: () => location.reload() };

  const nodesOf = (ids: Iterable<string>) => [...ids].map((id) => byId.current.get(id)).filter((n): n is DriveNode => !!n);
  const toTargets = (nodes: DriveNode[]): MutationTarget[] =>
    nodes.map((n) => ({ id: n.id, name: n.name, parentId: folder?.id ?? n.parents[0] }));

  const checkLimit = (n: number) => {
    if (n <= MAX_ITEMS_PER_OPERATION) return true;
    showToast({ message: `1回に処理できるのは ${MAX_ITEMS_PER_OPERATION} 件までです（${n} 件選択中）。分けて実行してください。`, duration: 0 });
    return false;
  };

  // ---------------------------------------------------------- 削除・移動の開始

  const askTrash = (nodes: DriveNode[], fromLightbox = false) => {
    if (nodes.length === 0 || !checkLimit(nodes.length)) return;
    setPending({ kind: 'trash', nodes, fromLightbox });
  };

  const askMove = (nodes: DriveNode[]) => {
    if (!folder || nodes.length === 0 || !checkLimit(nodes.length)) return;
    setPending({ kind: 'pick', nodes });
  };

  const askDropMove = (dest: DriveNode, ids: string[]) => {
    if (!folder) return;
    const nodes = nodesOf(ids);
    if (nodes.length === 0 || !checkLimit(nodes.length)) return;
    setPending({
      kind: 'move',
      nodes,
      dest: { id: dest.id, name: dest.name, pathIds: [...folder.pathIds, folder.id], pathNames: [...folder.pathNames, folder.name] },
    });
  };

  // フォルダを含むときは中の件数を数える
  useEffect(() => {
    setFolderCount(undefined);
    if (!pending || pending.kind === 'pick') return;
    const folders = pending.nodes.filter(isFolder);
    if (folders.length === 0) return;
    const ctrl = new AbortController();
    setFolderCount('loading');
    Promise.all(folders.map((f) => countChildren(f.id, ctrl.signal)))
      .then((counts) => !ctrl.signal.aborted && setFolderCount(counts.reduce((a, b) => a + b, 0)))
      .catch(() => !ctrl.signal.aborted && setFolderCount('error'));
    return () => ctrl.abort();
  }, [pending]);

  // ---------------------------------------------------------- 実行

  const execute = async (kind: MutationKind, nodes: DriveNode[], title: string): Promise<BatchResult> => {
    const ctrl = new AbortController();
    return new Promise<BatchResult>((resolve) => {
      let finished: BatchResult | null = null;
      const close = () => {
        setRunning(null);
        if (finished) resolve(finished);
      };
      setRunning({ title, progress: { done: 0, total: nodes.length }, result: null, ctrl, onClose: close });
      runBatch(kind, toTargets(nodes), {
        signal: ctrl.signal,
        onProgress: (p) => setRunning((r) => (r ? { ...r, progress: p } : r)),
        onItemDone: (t, outcome) => {
          if (outcome === 'ok' && kind.op !== 'restore') props.onRemoved([t.id]);
        },
      })
        .catch((e): BatchResult => ({
          succeeded: [],
          failed: nodes.map((n) => ({ target: { id: n.id, name: n.name }, message: e instanceof Error ? e.message : String(e) })),
          skipped: [],
          aborted: false,
        }))
        .then((result) => {
          finished = result;
          const clean = result.failed.length === 0 && result.skipped.length === 0 && !result.aborted;
          if (clean) close();
          else setRunning((r) => (r ? { ...r, result } : r));
        });
    });
  };

  const doTrash = async (nodes: DriveNode[]) => {
    setPending(null);
    const result = await execute({ op: 'trash' }, nodes, 'ゴミ箱へ移動しています');
    const done = nodesOf(result.succeeded.map((t) => t.id));
    setSelection(sel.clear());
    if (done.length === 0) return;
    showToast({
      message: `${done.length} 件をゴミ箱へ移動しました`,
      actions: [{ label: '元に戻す', onClick: () => undoTrash(done) }, reloadAction],
    });
  };

  const undoTrash = async (nodes: DriveNode[]) => {
    const result = await execute({ op: 'restore' }, nodes, 'ゴミ箱から戻しています');
    const back = new Set(result.succeeded.map((t) => t.id));
    props.onRestored(nodes.filter((n) => back.has(n.id)));
    showToast({
      message: back.size === nodes.length ? `${back.size} 件を戻しました` : `${back.size} / ${nodes.length} 件を戻しました`,
      actions: [reloadAction],
    });
  };

  const doMove = async (nodes: DriveNode[], dest: FolderRef) => {
    setPending(null);
    void rememberDestination(dest);
    const result = await execute({ op: 'move', toParentId: dest.id }, nodes, `「${dest.name}」へ移動しています`);
    setSelection(sel.clear());
    if (result.succeeded.length === 0) return;
    showToast({ message: `${result.succeeded.length} 件を「${dest.name}」へ移動しました`, actions: [reloadAction] });
  };

  // ---------------------------------------------------------- 描画

  const selectedNodes = () => nodesOf(selection.ids);
  const lightboxSuspended = !!pending || !!running;

  return (
    <div class="ap-library" ref={rootRef}>
      <Grid
        sections={props.sections}
        tile={props.tile}
        ownerId={props.ownerId}
        selected={selection.ids}
        pairedIds={props.pairedIds}
        loading={props.loading}
        emptyText={props.emptyText}
        resetKey={props.resetKey}
        onEndReached={props.onEndReached}
        onToggle={(id, shift) => setSelection((s) => sel.handleClick(s, id, shift, orderedIds))}
        onSelectAll={() => setSelection(sel.selectAll(orderedIds))}
        onClearSelection={() => setSelection(sel.clear())}
        onOpen={(n) => (isFolder(n) ? props.onOpenFolder?.(n) : setLightboxId(n.id))}
        onDropToFolder={folder ? askDropMove : undefined}
      />

      {selection.ids.size > 0 && (
        <SelectionBar
          count={selection.ids.size}
          onDelete={() => askTrash(selectedNodes())}
          onMove={folder ? () => askMove(selectedNodes()) : undefined}
          onClear={() => setSelection(sel.clear())}
          onSelectAll={() => setSelection(sel.selectAll(orderedIds))}
          onSelectPairedJpg={hasJpg ? () => setSelection(sel.selectJpgsWithRaw(files, props.rawBasesForPairSelect)) : undefined}
        />
      )}

      {lightboxIndex >= 0 && (
        <Lightbox
          nodes={files}
          index={lightboxIndex}
          ownerId={props.ownerId}
          suspended={lightboxSuspended}
          onIndex={(i) => setLightboxId(files[i]?.id ?? null)}
          onClose={() => {
            returnFocusTo.current = lightboxId;
            setLightboxId(null);
          }}
          onOpenOriginal={props.onOpenOriginal}
          onDelete={(n) => {
            // 削除後は次の1枚を出す
            const next = files[lightboxIndex + 1] ?? files[lightboxIndex - 1];
            askTrash([n], true);
            pendingLightboxNext.current = next?.id ?? null;
          }}
        />
      )}

      {pending?.kind === 'trash' && (
        <ConfirmDialog
          title={pending.nodes.length === 1 ? `「${pending.nodes[0].name}」をゴミ箱へ移動しますか？` : `${pending.nodes.length} 件をゴミ箱へ移動しますか？`}
          confirmLabel="ゴミ箱へ移動"
          danger
          onCancel={() => setPending(null)}
          onConfirm={() => {
            if (pending.fromLightbox) setLightboxId(pendingLightboxNext.current);
            void doTrash(pending.nodes);
          }}
        >
          <SummaryList s={summarize(pending.nodes)} folderContents={folderCount} />
          <p class="ap-muted">完全には削除しません。直後の「元に戻す」か、Amazon Photos のゴミ箱から戻せます。</p>
        </ConfirmDialog>
      )}

      {pending?.kind === 'pick' && folder && (
        <FolderPicker
          root={folder.root}
          movingIds={new Set(pending.nodes.filter(isFolder).map((n) => n.id))}
          currentFolderId={folder.id}
          initialExpanded={[...folder.pathIds, folder.id]}
          onCancel={() => setPending(null)}
          onPick={(dest) => setPending({ kind: 'move', nodes: pending.nodes, dest })}
        />
      )}

      {pending?.kind === 'move' && (
        <ConfirmDialog
          title={`${pending.nodes.length} 件を「${pending.dest.name}」へ移動しますか？`}
          confirmLabel="移動する"
          onCancel={() => setPending(null)}
          onConfirm={() => void doMove(pending.nodes, pending.dest)}
        >
          <SummaryList s={summarize(pending.nodes)} folderContents={folderCount} />
          <p class="ap-muted">移動先：{[...pending.dest.pathNames, pending.dest.name].join(' / ')}</p>
          <p class="ap-muted">移動先に同じ名前のファイルがあるものはスキップし、最後に一覧で知らせます。</p>
        </ConfirmDialog>
      )}

      {running && (
        <ProgressDialog
          title={running.title}
          progress={running.progress}
          result={running.result}
          onAbort={() => running.ctrl.abort()}
          onClose={running.onClose}
        />
      )}

      {toast && <Toast toast={toast} onDismiss={() => setToast(null)} />}
    </div>
  );
}
