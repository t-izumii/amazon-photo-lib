import { defineManifest } from '@crxjs/vite-plugin';
import pkg from '../package.json' with { type: 'json' };

// content_scripts は amazon.co.jp/photos 配下だけ。permissions は storage のみ。
// サムネイルは <img> で読み込むので host_permissions は不要（fetch で読む場合だけ足す）。
export default defineManifest({
  manifest_version: 3,
  name: 'Amazon Photos フォルダプレビュー / RAW・JPG 絞り込み',
  version: pkg.version,
  description: 'Amazon Photos Web版にグリッド表示、RAW/JPG 絞り込み、ゴミ箱への移動とフォルダ移動を追加する個人用拡張',
  permissions: ['storage'],
  content_scripts: [
    {
      matches: ['https://www.amazon.co.jp/photos/*'],
      js: ['src/content/index.ts'],
      run_at: 'document_idle',
    },
  ],
});
