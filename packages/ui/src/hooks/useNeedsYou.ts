import { useEffect } from 'react';
import { clawsApi, summaryApi } from '../api';
import { workflowsApi } from '../api/endpoints/workflows';
import { listFleetAttention } from '../utils/fleet-attention';
import { useChatStore } from './useChatStore';
import { useDebouncedCallback } from './useDebouncedCallback';
import { usePageData } from './usePageData';
import { useGateway } from './useWebSocket';

export interface NeedItem {
  id: string;
  text: string;
  detail?: string;
  to: string;
}

const EVENTS = [
  'approval:required',
  'approval:decided',
  'claw:update',
  'claw:started',
  'claw:stopped',
  'claw:escalation',
  'data:changed',
];

const settled = <T>(result: PromiseSettledResult<T>) =>
  result.status === 'fulfilled' ? result.value : null;

/** Everything waiting for the user, kept current. One source for the badge and the side panel. */
export function useNeedsYou(): NeedItem[] {
  const { pendingApproval } = useChatStore();
  const { subscribe } = useGateway();
  const { data, refetch } = usePageData(async () => {
    const [approvals, claws, summary] = await Promise.allSettled([
      workflowsApi.pendingApprovals({ limit: '20' }),
      clawsApi.list(),
      summaryApi.get(),
    ]);
    const items: NeedItem[] = [];
    for (const approval of settled(approvals)?.approvals ?? []) {
      items.push({
        id: `approval-${approval.id}`,
        text: approval.message || 'A workflow is waiting for your answer',
        to: '/approvals?tab=approvals',
      });
    }
    for (const { claw, detail } of listFleetAttention(settled(claws)?.claws ?? [])) {
      items.push({
        id: `claw-${claw.id}`,
        text: claw.name,
        detail,
        to: `/claws?claw=${claw.id}&tab=plan`,
      });
    }
    const overdue = settled(summary)?.tasks.overdue ?? 0;
    if (overdue > 0) {
      items.push({
        id: 'overdue',
        text: overdue === 1 ? '1 task is overdue' : `${overdue} tasks are overdue`,
        to: '/today',
      });
    }
    return items;
  });

  const refresh = useDebouncedCallback(() => void refetch({ silent: true }), 1000);
  useEffect(() => {
    const stops = EVENTS.map((event) => subscribe(event, refresh));
    return () => stops.forEach((stop) => stop());
  }, [subscribe, refresh]);

  const chat: NeedItem[] = pendingApproval
    ? [{ id: 'chat', text: 'LEO is waiting for your answer', to: '/' }]
    : [];
  return [...chat, ...(data ?? [])];
}
