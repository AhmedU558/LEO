// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, flushAsyncUpdates, hasText, render } from '../test-harness';

const api = { list: vi.fn(), add: vi.fn(), remove: vi.fn() };
vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  pcFoldersApi: api,
}));
const { PcFoldersPage } = await import('./PcFoldersPage');

const FOLDER = 'C:\\Users\\sam\\Invoices';

const mount = async () => {
  const root = render(<PcFoldersPage />);
  await flushAsyncUpdates();
  return root;
};

const addFolder = async (root: HTMLElement, value: string) => {
  const input = root.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    root
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await flushAsyncUpdates();
};

describe('PcFoldersPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.list.mockResolvedValue({ folders: [] });
  });
  afterEach(cleanup);

  it('says LEO sees nothing yet, then adds a folder', async () => {
    api.add.mockResolvedValue({ folders: [FOLDER] });
    const root = await mount();
    expect(hasText(root, 'No folders yet')).toBe(true);

    await addFolder(root, FOLDER);
    expect(api.add).toHaveBeenCalledWith(FOLDER);
    expect(hasText(root, FOLDER)).toBe(true);
    expect(root.querySelector('input')!.value).toBe('');
  });

  it('shows why a folder was refused and keeps what was typed', async () => {
    api.add.mockRejectedValue(new Error('Choose a folder, not a whole drive.'));
    const root = await mount();
    await addFolder(root, 'C:\\');
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('not a whole drive');
    expect(root.querySelector('input')!.value).toBe('C:\\');
  });

  it('removes a folder', async () => {
    api.list.mockResolvedValue({ folders: [FOLDER] });
    api.remove.mockResolvedValue({ folders: [] });
    const root = await mount();
    await act(async () =>
      [...root.querySelectorAll('button')]
        .find((b) => b.getAttribute('aria-label') === `Stop LEO using ${FOLDER}`)!
        .click()
    );
    await flushAsyncUpdates();
    expect(api.remove).toHaveBeenCalledWith(FOLDER);
    expect(hasText(root, 'No folders yet')).toBe(true);
  });

  it('does not pretend the list is empty when loading fails', async () => {
    api.list.mockRejectedValue(new Error('down'));
    const root = await mount();
    expect(hasText(root, 'Could not load your folders.')).toBe(true);
    expect(hasText(root, 'No folders yet')).toBe(false);
  });
});
