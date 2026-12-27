// @vitest-environment happy-dom

/** Opens every page in the menu while the server answers nothing. */

import { act } from 'react';
import { MemoryRouter, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { DialogProvider } from './components/ConfirmDialog';
import { ToastProvider } from './components/ToastProvider';
import { ALL_NAV_ITEMS } from './constants/nav-items';
import { CHAT_PATH } from './constants/routes';
import { ThemeProvider } from './hooks/useTheme';
import { cleanup, flushAsyncUpdates, render } from './test-harness';

vi.mock('./hooks/useAuth', () => ({
  useAuth: () => ({ isAuthenticated: true, passwordConfigured: false, isLoading: false }),
}));
vi.mock('./hooks/useWebSocket', () => ({
  useGateway: () => ({ subscribe: () => () => {}, send: () => {}, status: 'disconnected' }),
}));
vi.mock('./components/Layout', async () => {
  const { Outlet } = await import('react-router');
  return { Layout: () => <Outlet context={[]} /> };
});

// The conversation and the two voice screens have no page header.
const OWN_LAYOUT = new Set<string>([CHAT_PATH, '/today', '/voice', '/command-center']);
let goTo: (to: string) => void;
function Navigator() {
  goTo = useNavigate();
  return null;
}
vi.mock('./pages/AboutPage', () => ({
  AboutPage: () => {
    if (crash.on) throw new Error('broken page');
    return <h1>About</h1>;
  },
}));
const crash = vi.hoisted(() => ({ on: false }));

const PAGES = ALL_NAV_ITEMS.filter((item) => !OWN_LAYOUT.has(item.to));

const openAt = (to: string) => (
  <MemoryRouter initialEntries={[to]}>
    <ThemeProvider>
      <DialogProvider>
        <ToastProvider>
          <Navigator />
          <App />
        </ToastProvider>
      </DialogProvider>
    </ThemeProvider>
  </MemoryRouter>
);

async function heading(container: HTMLElement, selector = 'h1') {
  const giveUp = Date.now() + 20_000;
  while (!container.querySelector(selector) && Date.now() < giveUp) await flushAsyncUpdates();
  await flushAsyncUpdates();
}

describe('every page', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(PAGES.map((item) => [item.to, item.label]))(
    '%s opens as "%s" without a server',
    async (to, label) => {
      const container = render(openAt(to));
      await heading(container);
      expect([...container.querySelectorAll('h1')].map((h) => h.textContent)).toEqual([label]);
    },
    30_000
  );

  it('keeps a crash to its own page', async () => {
    crash.on = true;
    const container = render(openAt('/about'));
    await heading(container, 'h2');
    crash.on = false;
    expect(container.textContent).toContain('Page failed to load');

    act(() => goTo('/notes'));
    await heading(container);
    expect(container.querySelector('h1')?.textContent).toBe('Notes');
  }, 30_000);
});
