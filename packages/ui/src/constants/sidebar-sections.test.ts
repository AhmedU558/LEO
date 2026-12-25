import { describe, expect, it, vi } from 'vitest';

const list = vi.fn();
vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  workflowsApi: { list: (...args: unknown[]) => list(...args) },
}));

import { SIDEBAR_DATA_SECTIONS } from './sidebar-sections';

describe('Workflows sidebar section', () => {
  it("lists five of the user's workflows and none of LEO's internal ones", async () => {
    const wf = (name: string) => ({ id: name, name, status: 'active' });
    list.mockResolvedValue({
      workflows: [wf('__system_social_publish'), ...'abcdef'.split('').map(wf)],
    });
    const items = await SIDEBAR_DATA_SECTIONS.workflows!.fetchItems();
    expect(items.map((i) => i.label)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});
