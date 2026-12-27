// @vitest-environment happy-dom

import { act } from 'react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLACES } from '../constants/nav-items';
import { cleanup, flushAsyncUpdates, hasText, render } from '../test-harness';
import { PlacePage } from './PlacePage';

const auth = vi.hoisted(() => ({ passwordConfigured: true, logout: vi.fn() }));
vi.mock('../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../hooks/useChatStore', () => ({
  useChatStore: () => ({ isLoading: false, progressEvents: [], provider: 'groq', model: 'llama' }),
}));
vi.mock('../hooks/useWebSocket', () => ({ useGateway: () => ({ subscribe: () => () => {} }) }));
vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  clawsApi: {
    list: async () => ({
      claws: [{ id: 'c1', name: 'Price watch', session: { state: 'running' } }],
    }),
  },
  channelsApi: { list: async () => ({ channels: [] }) },
}));
vi.mock('../api/endpoints/mcp', () => ({ mcpApi: { list: async () => ({ servers: [] }) } }));
vi.mock('../api/endpoints/pc-folders', () => ({
  pcFoldersApi: { list: async () => ({ folders: [{ path: 'D:/x' }] }) },
}));
vi.mock('../api/endpoints/workflows', () => ({
  workflowsApi: { recentLogs: async () => Promise.reject(new Error('offline')) },
}));

afterEach(cleanup);

describe('PlacePage', () => {
  it.each(['work', 'connect', 'settings'] as const)('lists every page of %s', (id) => {
    const container = render(
      <MemoryRouter>
        <PlacePage id={id} />
      </MemoryRouter>
    );
    const place = PLACES.find((p) => p.id === id)!;
    expect(container.querySelector('h1')?.textContent).toBe(place.label);
    for (const item of place.groups.flatMap((g) => g.items)) {
      expect(container.querySelector(`a[href="${item.to}"]`)?.textContent).toContain(item.label);
    }
    expect(hasText(container, 'Log out')).toBe(id === 'settings');
  });

  const inLayout = (id: 'work' | 'connect') =>
    render(
      <MemoryRouter>
        <Routes>
          <Route
            element={
              <Outlet context={[{ id: 'n1', text: 'Approve the post', to: '/approvals' }]} />
            }
          >
            <Route index element={<PlacePage id={id} />} />
          </Route>
        </Routes>
      </MemoryRouter>
    );

  it('shows on Work what runs and what waits, even when one source fails', async () => {
    const container = inLayout('work');
    await flushAsyncUpdates();
    expect(hasText(container, 'Price watch')).toBe(true);
    expect(hasText(container, 'Approve the post')).toBe(true);
  });

  it('shows on Connect what LEO can use', async () => {
    const container = inLayout('connect');
    await flushAsyncUpdates();
    expect(hasText(container, 'llama')).toBe(true);
    expect(hasText(container, '1 chosen')).toBe(true);
    expect(hasText(container, 'Not set up')).toBe(true);
  });

  it('logs out from Settings', () => {
    const container = render(
      <MemoryRouter>
        <PlacePage id="settings" />
      </MemoryRouter>
    );
    act(() => container.querySelector('button')!.click());
    expect(auth.logout).toHaveBeenCalledOnce();
  });
});
