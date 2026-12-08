/**
 * 写真を1枚開いたときの URL の形を確かめる（開発用。capture.mjs と同じプロファイルを使う）。
 *   node scripts/url-check.mjs <プロファイルの保存先> <フォルダID>
 * 写真タブとフォルダ画面で、最初のサムネイルをクリックして URL を出すだけ。書き込みはしない。
 */
import { chromium } from 'playwright-core';

const [profileDir, folderId] = process.argv.slice(2);
const context = await chromium.launchPersistentContext(profileDir, { channel: 'chrome', headless: false, viewport: { width: 1280, height: 900 } });
const page = context.pages()[0] ?? (await context.newPage());

async function openFirst(url) {
  await page.goto(url);
  const img = page.locator('img[src*="thumbnails-photos"]').first();
  await img.waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  const before = page.url();
  await img.click();
  await page.waitForTimeout(2500);
  return { from: before, after: page.url() };
}

for (const url of ['https://www.amazon.co.jp/photos/all', `https://www.amazon.co.jp/photos/folders/${folderId}`]) {
  try {
    console.log(JSON.stringify(await openFirst(url)));
  } catch (e) {
    console.log(JSON.stringify({ url, error: String(e.message ?? e).slice(0, 200) }));
  }
}
await context.close();
