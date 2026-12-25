// @vitest-environment happy-dom

import { act } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, flushAsyncUpdates, hasText, render } from '../test-harness';
import { LoginPage } from './LoginPage';

const login = vi.fn();
const auth = { isAuthenticated: false, passwordConfigured: true, isLoading: false, login };
vi.mock('../hooks/useAuth', () => ({ useAuth: () => auth }));

const show = () =>
  render(
    <MemoryRouter initialEntries={['/login']}>
      <LoginPage />
    </MemoryRouter>
  );

async function submit(page: HTMLElement, password: string) {
  const input = page.querySelector<HTMLInputElement>('input[type="password"]')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setValue.call(input, password);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => {
    page
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await flushAsyncUpdates();
}

describe('LoginPage', () => {
  beforeEach(() => {
    login.mockReset().mockResolvedValue(undefined);
    auth.isAuthenticated = false;
  });
  afterEach(cleanup);

  it('signs in with the typed password', async () => {
    const page = show();
    expect(hasText(page, 'Sign in')).toBe(true);
    await submit(page, 'test-password');
    expect(login).toHaveBeenCalledWith('test-password');
  });

  it('shows why signing in failed', async () => {
    login.mockRejectedValue(new Error('Invalid password'));
    const page = show();
    await submit(page, 'wrong');
    expect(page.querySelector('[role="alert"]')?.textContent).toBe('Invalid password');
  });

  it('leaves the page once signed in', () => {
    auth.isAuthenticated = true;
    expect(show().querySelector('form')).toBeNull();
  });
});
