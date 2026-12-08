/**
 * ビルドした content script を実際の Amazon Photos に注入して、読み取りの操作だけで動作を確かめる（開発用）。
 *
 *   node scripts/live-check.mjs <プロファイルの保存先> <スクリーンショットの保存先フォルダ> <フォルダID>
 *
 * インストール済みの Chrome は外から拡張を読み込ませられないので、dist の content script を
 * ページに直接流し込む（isolated world ではなくページ側で動く点だけが拡張と違う）。
 * 押すのは「グリッド」「RAW」などの表示の切り替え、サムネイル（プレビュー）、Esc だけ。削除・移動は押さない。
 */
import { chromium } from 'playwright-core';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [profileDir, shotDir, folderId] = process.argv.slice(2);
const bundleName = readdirSync('dist/assets').find((f) => f.startsWith('src-content-index') && f.endsWith('.js'));
const bundle = readFileSync(join('dist/assets', bundleName), 'utf8');

const context = await chromium.launchPersistentContext(profileDir, { channel: 'chrome', headless: false, viewport: { width: 1400, height: 900 } });
const page = context.pages()[0] ?? (await context.newPage());
const warnings = [];
page.on('console', (m) => {
  if (m.text().includes('amazon-photos-ext')) warnings.push(`${m.type()}: ${m.text().slice(0, 300)}`);
});
page.on('pageerror', (e) => warnings.push(`pageerror: ${e.message.slice(0, 300)}`));

const report = {};
const shot = async (name) => page.screenshot({ path: join(shotDir, `${name}.png`) });
const root = () => page.locator('#amazon-photos-ext-root');

async function open(url) {
  await page.goto(url);
  await page.waitForTimeout(5000);
  await page.evaluate(bundle);
  await page.waitForTimeout(2500);
}

// 1. フォルダ画面
await open(`https://www.amazon.co.jp/photos/folders/${folderId}`);
report.folderToolbar = await root().locator('.ap-toolbar').innerText().catch((e) => `なし: ${e.message}`);
await shot('1-folder-list');
await root().getByRole('radio', { name: 'グリッド' }).click();
await page.waitForTimeout(6000);
report.folderGridToolbar = await root().locator('.ap-toolbar').innerText();
report.folderTiles = await root().locator('.ap-tile').count();
report.folderThumbsLoaded = await root().locator('.ap-tile img').count();
report.folderPlaceholders = await root().locator('.ap-thumb-placeholder.is-error').count();
await shot('2-folder-grid');

// ホバー
const firstFile = root().locator('.ap-tile:not(.is-folder)').first();
await firstFile.hover();
await page.waitForTimeout(2500);
report.hoverShown = await root().locator('.ap-hover').count();
await shot('3-folder-hover');
await page.mouse.move(5, 5);

// RAW で絞り込み
await root().getByRole('radio', { name: 'RAW' }).first().click();
await page.waitForTimeout(2500);
report.folderRawTiles = await root().locator('.ap-tile').count();
report.folderRawBadges = await root().locator('.ap-badge-raw').count();
await shot('4-folder-raw');
await root().getByRole('radio', { name: 'すべて' }).first().click();
await page.waitForTimeout(1000);

// プレビュー
await root().locator('.ap-tile:not(.is-folder) .ap-tile-main').first().click();
await page.waitForTimeout(3000);
report.lightboxInfo = await root().locator('.ap-lightbox-info').innerText().catch(() => 'なし');
await shot('5-lightbox');
await page.keyboard.press('ArrowRight');
await page.waitForTimeout(2000);
report.lightboxAfterArrow = await root().locator('.ap-lb-count').innerText().catch(() => 'なし');
await page.keyboard.press('Escape');
await page.waitForTimeout(800);
report.lightboxClosed = (await root().locator('.ap-lightbox').count()) === 0;

// 2. フォルダ一覧のトップ
await open('https://www.amazon.co.jp/photos/folders');
await root().getByRole('radio', { name: 'グリッド' }).click().catch(() => undefined);
await page.waitForTimeout(4000);
report.rootTiles = await root().locator('.ap-tile').count();
report.rootFolderNames = await root().locator('.ap-folder-name').allInnerTexts();
await shot('6-root-grid');

// 3. 写真タブ
await open('https://www.amazon.co.jp/photos/all');
report.photosToolbar = await root().locator('.ap-toolbar').innerText().catch((e) => `なし: ${e.message}`);
await root().getByRole('radio', { name: 'RAW' }).first().click();
await page.waitForTimeout(8000);
report.photosRawToolbar = await root().locator('.ap-toolbar').innerText();
report.photosRawTiles = await root().locator('.ap-tile').count();
report.photosRawHeaders = await root().locator('.ap-grid-header').allInnerTexts();
report.photosRawNonRaw = await root().locator('.ap-badge-jpg, .ap-badge-other').count();
await shot('7-photos-raw');
await root().getByRole('radio', { name: 'JPG' }).first().click();
await page.waitForTimeout(8000);
report.photosJpgTiles = await root().locator('.ap-tile').count();
report.photosJpgHeaders = await root().locator('.ap-grid-header').allInnerTexts();
await shot('8-photos-jpg');
await root().getByRole('radio', { name: 'すべて' }).first().click();
await page.waitForTimeout(1000);
report.overlayClosedOnAll = (await root().locator('.ap-overlay').count()) === 0;

report.warnings = warnings;
console.log(JSON.stringify(report, null, 1));
await context.close();
