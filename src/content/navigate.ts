import { NAVIGATE_WITH_RELOAD } from '../api/endpoints';

let onNavigated: (() => void) | null = null;

export function setNavigationListener(fn: () => void): void {
  onNavigated = fn;
}

/** 元の画面の中で URL を移す。SPA のルーターに popstate で知らせる */
export function navigateInPage(path: string): void {
  if (NAVIGATE_WITH_RELOAD) {
    location.assign(path);
    return;
  }
  history.pushState(history.state, '', path);
  window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
  onNavigated?.();
}
