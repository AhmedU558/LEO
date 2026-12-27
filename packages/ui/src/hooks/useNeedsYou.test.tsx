// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, flushAsyncUpdates, render } from '../test-harness';
import { useNeedsYou, type NeedItem } from './useNeedsYou';

const mocks = vi.hoisted(() => ({
  approvals: vi.fn(),
  claws: vi.fn(),
  summary: vi.fn(),
  pendingApproval: null as unknown,
}));
vi.mock('../api', () => ({
  clawsApi: { list: mocks.claws },
  summaryApi: { get: mocks.summary },
}));
vi.mock('../api/endpoints/workflows', () => ({
  workflowsApi: { pendingApprovals: mocks.approvals },
}));
vi.mock('./useChatStore', () => ({
  useChatStore: () => ({ pendingApproval: mocks.pendingApproval }),
}));
vi.mock('./useWebSocket', () => ({ useGateway: () => ({ subscribe: () => () => {} }) }));

let needs: NeedItem[] = [];
function Probe() {
  needs = useNeedsYou();
  return null;
}

beforeEach(() => {
  mocks.pendingApproval = null;
  mocks.approvals.mockResolvedValue({ approvals: [] });
  mocks.claws.mockResolvedValue({ claws: [] });
  mocks.summary.mockResolvedValue({ tasks: { overdue: 0 } });
});
afterEach(cleanup);

describe('useNeedsYou', () => {
  it('is empty when nothing waits', async () => {
    render(<Probe />);
    await flushAsyncUpdates();
    expect(needs).toEqual([]);
  });

  it('puts the question in the open chat first', async () => {
    mocks.pendingApproval = { approvalId: 'a' };
    mocks.approvals.mockResolvedValue({ approvals: [{ id: '1', message: 'Send the report?' }] });
    mocks.summary.mockResolvedValue({ tasks: { overdue: 2 } });
    render(<Probe />);
    await flushAsyncUpdates();
    expect(needs.map((n) => n.text)).toEqual([
      'LEO is waiting for your answer',
      'Send the report?',
      '2 tasks are overdue',
    ]);
  });

  it('still shows the rest when one source fails', async () => {
    mocks.claws.mockRejectedValue(new Error('down'));
    mocks.summary.mockResolvedValue({ tasks: { overdue: 1 } });
    render(<Probe />);
    await flushAsyncUpdates();
    expect(needs.map((n) => n.text)).toEqual(['1 task is overdue']);
  });
});
