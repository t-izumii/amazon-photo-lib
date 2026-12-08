/**
 * 実データでの書き込み試験の入口（開発用。拡張のビルドには入らない）。
 * scripts/real-write-check.mjs がこれを IIFE にまとめて実際の画面に流し込み、window.__apxRealWriteTest() を呼ぶ。
 *
 * 写真には触れない。ルートに空のテスト用フォルダを1つ作り、そのフォルダだけを対象に
 * ゴミ箱へ移動 → 戻す → 既存フォルダへ移動 → ルートへ戻す → 最後にゴミ箱へ入れて片付ける。
 * 書き込みはすべて拡張の runBatch を通す。
 */
import { deps, getNode, getRoot, listAllChildren, request } from '../src/api/client';
import { BASE_BODY } from '../src/api/endpoints';
import { runBatch, type MutationKind, type MutationTarget } from '../src/api/mutations';

const TEST_NAME = 'amazon-photos-ext-test';

interface Step {
  step: string;
  result?: unknown;
  node?: { status?: string; parents: string[] };
  ok?: boolean;
}

async function realWriteTest(): Promise<unknown> {
  const writes: Array<{ method: string; path: string; status: number; body: string }> = [];
  const origFetch = deps.fetch;
  deps.fetch = (async (input: string, init?: RequestInit) => {
    const res = await origFetch(input, init);
    const method = init?.method ?? 'GET';
    if (method !== 'GET') {
      const body = await res.clone().text();
      writes.push({ method, path: new URL(input, location.origin).pathname, status: res.status, body: body.slice(0, 300) });
    }
    return res;
  }) as typeof deps.fetch;

  const steps: Step[] = [];
  const root = await getRoot();
  const rootFolders: Array<{ id: string; name: string }> = [];
  await listAllChildren(root.id, (p) => rootFolders.push(...p.items), { foldersOnly: true });
  if (rootFolders.some((f) => f.name === TEST_NAME)) {
    return { aborted: `ルートに「${TEST_NAME}」がすでにあるので、何もしない` };
  }
  const dest = rootFolders.find((f) => f.name !== TEST_NAME);
  if (!dest) return { aborted: '移動先に使える既存フォルダがない' };

  // 1. 空のテスト用フォルダを作る（試験のためだけの操作）
  const created = (await request('/nodes', {
    method: 'POST',
    body: { kind: 'FOLDER', name: TEST_NAME, parents: [root.id], ...BASE_BODY },
  })) as { id?: string };
  const testId = created?.id;
  if (!testId) return { aborted: 'フォルダの作成結果に id がない', created, writes };

  const target = (parentId: string): MutationTarget => ({ id: testId, name: TEST_NAME, parentId });
  const look = async () => {
    const n = await getNode(testId);
    return { status: n.status, parents: n.parents };
  };
  const run = async (label: string, kind: MutationKind, parentId: string, expect: (n: { status?: string; parents: string[] }) => boolean) => {
    const r = await runBatch(kind, [target(parentId)]);
    await new Promise((res) => setTimeout(res, 1500));
    const node = await look();
    steps.push({
      step: label,
      result: { succeeded: r.succeeded.length, failed: r.failed.map((f) => f.message), skipped: r.skipped.map((s) => s.reason), aborted: r.aborted },
      node,
      ok: r.succeeded.length === 1 && expect(node),
    });
  };

  try {
    steps.push({ step: '作成', node: await look(), ok: true });
    await run('ゴミ箱へ移動', { op: 'trash' }, root.id, (n) => n.status === 'TRASH');
    await run('ゴミ箱から戻す', { op: 'restore' }, root.id, (n) => n.status === 'AVAILABLE' && n.parents.includes(root.id));
    await run('既存フォルダへ移動', { op: 'move', toParentId: dest.id }, root.id, (n) => n.parents.includes(dest.id) && !n.parents.includes(root.id));
    await run('ルートへ戻す', { op: 'move', toParentId: root.id }, dest.id, (n) => n.parents.includes(root.id) && !n.parents.includes(dest.id));
    await run('片付け（ゴミ箱へ）', { op: 'trash' }, root.id, (n) => n.status === 'TRASH');
  } catch (e) {
    steps.push({ step: '例外で中断', result: String(e), node: await look().catch(() => undefined), ok: false });
  }
  deps.fetch = origFetch;
  return { testId, rootId: root.id, destId: dest.id, steps, writes };
}

(window as unknown as { __apxRealWriteTest: typeof realWriteTest }).__apxRealWriteTest = realWriteTest;
