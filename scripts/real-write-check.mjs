/**
 * 実データでの書き込み試験（開発用。ユーザーの承認を得てから実行すること）。
 *
 *   npx rolldown scripts/real-write-entry.ts --format iife --file <出力.js>
 *   node scripts/real-write-check.mjs <プロファイルの保存先> <出力.js> <結果の保存先.json>
 *
 * 写真には触れない。ルートに空のフォルダ「amazon-photos-ext-test」を1つ作り、それだけを
 * ゴミ箱へ移動 → 戻す → 既存フォルダへ移動 → ルートへ戻す → ゴミ箱へ入れて片付ける。
 * 同じ名前のフォルダがすでにルートにあれば何もしない。
 */
import { chromium } from 'playwright-core';
import { readFileSync, writeFileSync } from 'node:fs';

const [profileDir, bundlePath, outFile] = process.argv.slice(2);
const bundle = readFileSync(bundlePath, 'utf8');
const context = await chromium.launchPersistentContext(profileDir, { channel: 'chrome', headless: false, viewport: null });
const page = context.pages()[0] ?? (await context.newPage());
await page.goto('https://www.amazon.co.jp/photos/folders');
await page.waitForTimeout(6000);
await page.evaluate(bundle);
const result = await page.evaluate(() => window.__apxRealWriteTest());
writeFileSync(outFile, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 1));
await context.close();
