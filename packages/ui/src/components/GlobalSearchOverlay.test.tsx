// @vitest-environment happy-dom

import { act } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLACES } from '../constants/nav-items';
import { cleanup, flushAsyncUpdates, hasText, render } from '../test-harness';
import { GlobalSearchOverlay } from './GlobalSearchOverlay';

vi.mock('../api/endpoints/workflows', () => ({
  workflowsApi: { list: async () => ({ workflows: [] }) },
}));
vi.mock('../api/endpoints/chat', () => ({
  chatApi: { listHistory: async () => ({ conversations: [] }) },
}));

let path = '';
function Where() {
  path = useLocation().pathname;
  return null;
}

afterEach(cleanup);

describe('Find', () => {
  it('lists every page before typing, then opens the first match with Enter', async () => {
    const onClose = vi.fn();
    const container = render(
      <MemoryRouter>
        <GlobalSearchOverlay onClose={onClose} />
        <Where />
      </MemoryRouter>
    );
    await flushAsyncUpdates();
    for (const page of PLACES.flatMap((p) => p.groups.flatMap((g) => g.items))) {
      expect(hasText(container, page.label), page.label).toBe(true);
    }

    const input = container.querySelector('input')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        'tasks'
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(path).toBe('/tasks');
    expect(onClose).toHaveBeenCalled();
  });
});
