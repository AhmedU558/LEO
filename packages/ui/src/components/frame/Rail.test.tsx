// @vitest-environment happy-dom

import { act } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLACES } from '../../constants/nav-items';
import { cleanup, render } from '../../test-harness';
import { PlaceNav } from './PlaceNav';
import { Rail } from './Rail';

const logout = vi.hoisted(() => vi.fn());
vi.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({ passwordConfigured: true, logout }),
}));

const mount = (path: string, needs = 0, onFind = () => {}) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Rail needs={needs} status="connected" onFind={onFind} />
    </MemoryRouter>
  );

afterEach(cleanup);

describe('Rail', () => {
  it('marks the place the open page belongs to', () => {
    const container = mount('/tasks');
    expect(container.querySelectorAll('a')).toHaveLength(5);
    expect(container.querySelector('[aria-current="page"]')?.textContent).toBe('Today');
  });

  it('counts what waits for the user, and shows nothing when nothing does', () => {
    expect(mount('/', 3).textContent).toContain('3 waiting for you');
    cleanup();
    expect(mount('/').textContent).not.toContain('waiting');
  });

  it('opens Find and logs out', () => {
    const onFind = vi.fn();
    const container = mount('/', 0, onFind);
    const button = (text: string) =>
      [...container.querySelectorAll('button')].find(
        (b) => b.textContent === text || b.getAttribute('aria-label') === text
      )!;
    act(() => button('Find').click());
    act(() => button('Log out').click());
    expect(onFind).toHaveBeenCalledOnce();
    expect(logout).toHaveBeenCalledOnce();
  });
});

describe('PlaceNav', () => {
  it('lists the pages of the place with their unread counts', () => {
    const today = PLACES.find((p) => p.id === 'today')!;
    const container = render(
      <MemoryRouter initialEntries={['/tasks']}>
        <PlaceNav place={today} badges={{ '/tasks': 120 }} />
      </MemoryRouter>
    );
    const tasks = container.querySelector('a[href="/tasks"]')!;
    expect(tasks.textContent).toContain('99+');
    expect(tasks.getAttribute('aria-current')).toBe('page');
    expect(container.querySelectorAll('a')).toHaveLength(
      today.groups.reduce((n, g) => n + g.items.length, 0)
    );
  });
});
