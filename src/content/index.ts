/**
 * content script の入口。画面ごとに UI を付け外しする。
 * API の形が想定と違うときは UI を出さず、console.warn だけ出して元の画面のままにする。
 */
import { h } from 'preact';
import { getRoot } from '../api/client';
import { ApiShapeError, shapeOf } from '../api/types';
import { rememberAlbumFromUrl } from './albumMode';
import { FolderApp } from './pages/folder';
import { PhotosApp } from './pages/photos';
import { mountApp, unmountApp } from './mount';
import { setNavigationListener } from './navigate';
import { watchRoute, type Route } from './router';

const TAG = '[amazon-photos-ext]';
let generation = 0;
/** 一度失敗した画面では、再読み込みまで UI を出さない */
let disabled = false;

function fatal(e: unknown): void {
  disabled = true;
  unmountApp();
  if (e instanceof ApiShapeError) console.warn(TAG, '内部APIのレスポンスが想定と違うため、拡張の UI を出しません。', e.message, shapeOf(e.sample));
  else console.warn(TAG, '内部APIを呼べなかったため、拡張の UI を出しません。', e);
}

async function onRoute(route: Route): Promise<void> {
  const gen = ++generation;
  unmountApp();
  if (disabled || route.kind === 'other') return;
  try {
    // 先に API の形を確かめてから UI を出す
    await getRoot();
  } catch (e) {
    fatal(e);
    return;
  }
  if (gen !== generation) return;
  if (route.kind === 'folder') mountApp(h(FolderApp, { key: route.folderId ?? 'root', folderId: route.folderId, onFatal: fatal }));
  else mountApp(h(PhotosApp, { onFatal: fatal }));
}

const watcher = watchRoute((r) => void onRoute(r), rememberAlbumFromUrl);
setNavigationListener(watcher.check);
