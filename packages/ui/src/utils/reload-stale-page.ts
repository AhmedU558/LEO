const KEY = 'leo-stale-page-reload';

/**
 * After LEO is updated, a tab that was already open asks for page files that no
 * longer exist. Reload once to pick up the new version; if that doesn't help,
 * leave the error on screen instead of reloading forever.
 */
export function reloadStalePages(reload = () => window.location.reload()): void {
  window.addEventListener('vite:preloadError', () => {
    if (Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < 30_000) return;
    sessionStorage.setItem(KEY, String(Date.now()));
    reload();
  });
}
