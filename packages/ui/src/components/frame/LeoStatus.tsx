import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router';
import { channelsApi, clawsApi } from '../../api';
import { mcpApi } from '../../api/endpoints/mcp';
import { pcFoldersApi } from '../../api/endpoints/pc-folders';
import { workflowsApi } from '../../api/endpoints/workflows';
import { useChatStore } from '../../hooks/useChatStore';
import { useDebouncedCallback } from '../../hooks/useDebouncedCallback';
import type { NeedItem } from '../../hooks/useNeedsYou';
import { usePageData } from '../../hooks/usePageData';
import { useGateway } from '../../hooks/useWebSocket';

const settled = <T,>(result: PromiseSettledResult<T>) =>
  result.status === 'fulfilled' ? result.value : null;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-1.5 text-sm font-semibold text-text-primary">{title}</h2>
      {children}
    </section>
  );
}

const ROW =
  '-mx-2 flex items-start gap-2.5 rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-bg-tertiary';

function Dot({ tone }: { tone: 'gold' | 'on' | 'off' }) {
  const color = { gold: 'bg-heart', on: 'bg-success', off: 'bg-border' }[tone];
  return <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${color}`} />;
}

/** What is running and what LEO can reach, kept up to date. */
export function useLeoStatus() {
  const { subscribe } = useGateway();

  const { data, refetch } = usePageData(async () => {
    const [claws, runs, servers, folders, channels] = await Promise.allSettled([
      clawsApi.list(),
      workflowsApi.recentLogs({ limit: '20' }),
      mcpApi.list(),
      pcFoldersApi.list(),
      channelsApi.list(),
    ]);
    return {
      claws: (settled(claws)?.claws ?? []).filter((c) => c.session?.state === 'running'),
      runs: (settled(runs)?.logs ?? []).filter((r) => r.status === 'running'),
      chrome: settled(servers)?.servers.find((s) => s.name === 'chrome'),
      folders: settled(folders)?.folders.length ?? 0,
      channels: (settled(channels)?.channels ?? []).filter((c) => c.status === 'connected'),
    };
  });

  const refresh = useDebouncedCallback(() => void refetch({ silent: true }), 1000);
  useEffect(() => {
    const stops = ['claw:update', 'claw:started', 'claw:stopped', 'data:changed'].map((event) =>
      subscribe(event, refresh)
    );
    const timer = setInterval(refresh, 30_000);
    return () => {
      stops.forEach((stop) => stop());
      clearInterval(timer);
    };
  }, [subscribe, refresh]);

  return data;
}

type LeoStatus = ReturnType<typeof useLeoStatus>;

export function DoingNow({ data }: { data: LeoStatus }) {
  const { isLoading, progressEvents } = useChatStore();
  const tool = progressEvents.filter((e) => e.type === 'tool_start').at(-1)?.tool?.name;
  const busy = isLoading || Boolean(data?.claws.length || data?.runs.length);

  return (
    <Section title="Doing now">
      {isLoading && (
        <p className={ROW}>
          <Dot tone="gold" />
          <span className="min-w-0 break-words">
            {tool ? `Using ${tool.replace(/^.*\./, '').replaceAll('_', ' ')}` : 'Answering you'}
          </span>
        </p>
      )}
      {data?.claws.map((claw) => (
        <Link key={claw.id} to={`/claws?claw=${claw.id}`} className={ROW}>
          <Dot tone="gold" />
          <span className="min-w-0 truncate">{claw.name}</span>
        </Link>
      ))}
      {data?.runs.map((run) => (
        <Link key={run.id} to={`/workflows/logs/${run.id}`} className={ROW}>
          <Dot tone="gold" />
          <span className="min-w-0 truncate">{run.workflowName ?? 'Workflow'}</span>
        </Link>
      ))}
      {!busy && <p className="text-sm text-text-muted">Nothing. Ask me something.</p>}
    </Section>
  );
}

export function NeedsYou({ needs }: { needs: NeedItem[] }) {
  return (
    <Section title="Needs you">
      {needs.length === 0 ? (
        <p className="text-sm text-text-muted">Nothing is waiting for you.</p>
      ) : (
        needs.map((need) => (
          <Link key={need.id} to={need.to} className={ROW}>
            <Dot tone="gold" />
            <span className="min-w-0">
              <span className="block break-words">{need.text}</span>
              {need.detail && <span className="block text-xs text-text-muted">{need.detail}</span>}
            </span>
          </Link>
        ))
      )}
    </Section>
  );
}

export function CanUse({ data, wide }: { data: LeoStatus; wide?: boolean }) {
  const { provider, model } = useChatStore();
  const chromeReady = data?.chrome?.enabled && data.chrome.status === 'connected';

  const canUse = data && [
    {
      label: 'Model',
      value: model || 'None chosen',
      on: Boolean(provider && model),
      to: '/settings/ai-models',
    },
    {
      label: 'Chrome',
      value: chromeReady ? 'Ready' : data.chrome ? 'Not connected' : 'Not set up',
      on: Boolean(chromeReady),
      to: '/settings/mcp-servers',
    },
    {
      label: 'PC folders',
      value: data.folders === 0 ? 'None chosen' : `${data.folders} chosen`,
      on: data.folders > 0,
      to: '/settings/pc-folders',
    },
    {
      label: 'Messages',
      value: data.channels.map((c) => c.name).join(', ') || 'None connected',
      on: data.channels.length > 0,
      to: '/channels',
    },
  ];

  return (
    <Section title="Can use">
      <div className={wide ? 'grid grid-cols-2 gap-x-10 md:grid-cols-4' : undefined}>
        {canUse?.map((row) => (
          <Link key={row.label} to={row.to} className={ROW}>
            <Dot tone={row.on ? 'on' : 'off'} />
            <span className="min-w-0 flex-1">
              {row.label}
              <span className="block truncate text-xs text-text-muted">{row.value}</span>
            </span>
          </Link>
        ))}
      </div>
    </Section>
  );
}
