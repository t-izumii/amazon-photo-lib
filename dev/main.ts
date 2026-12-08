/**
 * 確認用ページの入口。内部APIとサムネイルをモックに差し替えてから、拡張の content script をそのまま読み込む。
 */
import { deps } from '../src/api/client';
import { THUMBNAIL } from '../src/api/endpoints';
import { mockFetch, seed } from './mockApi';

seed();
deps.fetch = mockFetch;
(THUMBNAIL as { origin: string }).origin = location.origin;

await import('../src/content/index.ts');
