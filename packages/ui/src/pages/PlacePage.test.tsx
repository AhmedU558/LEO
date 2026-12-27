// @vitest-environment happy-dom

import { act } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLACES } from '../constants/nav-items';
import { cleanup, hasText, render } from '../test-harness';
import { PlacePage } from './PlacePage';

const auth = vi.hoisted(() => ({ passwordConfigured: true, logout: vi.fn() }));
vi.mock('../hooks/useAuth', () => ({ useAuth: () => auth }));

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
