// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { reloadStalePages } from './reload-stale-page';

it('reloads once when a page file is gone, not in a loop', () => {
  sessionStorage.clear();
  const reload = vi.fn();
  reloadStalePages(reload);
  window.dispatchEvent(new Event('vite:preloadError'));
  window.dispatchEvent(new Event('vite:preloadError'));
  expect(reload).toHaveBeenCalledOnce();
});
