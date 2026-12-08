import type { DriveNode } from '../api/types';
import { categoryOf, extensionOf, isVideoName, type Category } from './classify';
import { parseDate } from './layout';

export function formatBytes(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export function formatDateTime(s: string | undefined): string {
  const d = parseDate(s);
  if (!d) return '—';
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 撮影日：EXIF の撮影日時 → contentDate → 作成日の順で使う */
export function takenDateOf(n: DriveNode): string | undefined {
  return n.contentProperties?.image?.dateTimeOriginal ?? n.contentProperties?.contentDate ?? n.createdDate;
}

export function cameraOf(n: DriveNode): string | undefined {
  const img = n.contentProperties?.image;
  if (!img?.model) return undefined;
  if (img.make && !img.model.toLowerCase().startsWith(img.make.toLowerCase())) return `${img.make} ${img.model}`;
  return img.model;
}

export function nodeCategory(n: DriveNode): Category {
  return categoryOf(n.name);
}

export function nodeExtension(n: DriveNode): string {
  return n.contentProperties?.extension?.toLowerCase() || extensionOf(n.name);
}

export function isVideoNode(n: DriveNode): boolean {
  const ct = n.contentProperties?.contentType;
  if (ct) return ct.startsWith('video/');
  return !!n.contentProperties?.video || isVideoName(n.name);
}

export function sizeOf(n: DriveNode): number {
  return n.contentProperties?.size ?? 0;
}

/**
 * 縦横比（幅 / 高さ）。分からなければ 1。
 * 内部 API の image.width / height は向き（orientation）を反映済みで、縦位置の写真は縦長の値になっている（確認済み）。
 */
export function aspectOf(n: DriveNode): number {
  const m = n.contentProperties?.image ?? n.contentProperties?.video;
  const w = Number(m?.width);
  const h = Number(m?.height);
  return w > 0 && h > 0 ? w / h : 1;
}
