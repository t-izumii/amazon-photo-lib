import { describe, expect, it, vi } from 'vitest';
import { deps, request, resetClientState } from '../src/api/client';
import { shapeOf } from '../src/api/types';
import { parseDraggedIds } from '../src/ui/Grid';

describe('守りを固めた部分', () => {
  it('ドロップデータは文字列の配列だけを受け取り、壊れていれば空', () => {
    expect(parseDraggedIds('["a","b"]')).toEqual(['a', 'b']);
    expect(parseDraggedIds('["a",1,{"x":1}]')).toEqual(['a']);
    expect(parseDraggedIds('{"0":"a"}')).toEqual([]);
    expect(parseDraggedIds('not json')).toEqual([]);
    expect(parseDraggedIds(undefined)).toEqual([]);
  });

  it('ログ用の形は中身を出さない', () => {
    expect(shapeOf({ data: [{ name: 'DSC_0001.ARW' }], count: 1 })).toBe('{data,count}');
    expect(shapeOf([1, 2])).toBe('array(2)');
    expect(shapeOf(null)).toBe('null');
  });

  it('内部 API の呼び出しはリダイレクトを追いかけない', async () => {
    resetClientState();
    const init: RequestInit[] = [];
    deps.fetch = vi.fn(async (_: string, i?: RequestInit) => {
      init.push(i!);
      return new Response('{}', { status: 200 });
    }) as typeof deps.fetch;
    await request('/nodes');
    expect(init[0].redirect).toBe('error');
  });
});

describe('名前の索引の保存先', () => {
  it('拡張の保存領域に入れて、読み戻せる', async () => {
    const { clearMemoryStorage, getItem, KEYS } = await import('../src/core/storage');
    const { emptyIndex, addNamesToIndex, saveNameIndex, loadNameIndex } = await import('../src/core/nameIndex');
    clearMemoryStorage();
    const idx = emptyIndex();
    addNamesToIndex(idx, ['DSC_0001.ARW', 'DSC_0001.JPG', 'memo.txt']);
    await saveNameIndex(idx);
    expect(await getItem(KEYS.nameIndex, null)).toMatchObject({ rawBases: ['dsc_0001'], jpgBases: ['dsc_0001'] });
    const back = await loadNameIndex();
    expect([...back!.rawBases]).toEqual(['dsc_0001']);
  });
});
