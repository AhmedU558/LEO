/**
 * LEO Command Center — the home page.
 *
 * Every panel reads real LEO data (health, host metrics, summary, agents,
 * providers, tasks, memory, workflow runs). The core orb is the push-to-talk
 * control, and "Hey Leo" starts a hands-free turn via local Whisper.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import {
  Activity,
  AlertTriangle,
  Bot,
  Brain,
  CalendarDays,
  Cpu,
  Ear,
  ListChecks,
  MessageSquare,
  Play,
  Power,
  Radio,
  Send,
  SlidersHorizontal,
  Sparkles,
  Wifi,
  WifiOff,
  Workflow,
  XCircle,
} from 'lucide-react';
import { useVoiceSession, type SpeechOutput } from '../hooks/useVoiceSession';
import { useWakeWord, useSilenceStop } from '../hooks/useWakeWord';
import { usePageData } from '../hooks/usePageData';
import { LeoOrb, orbStateFor } from '../components/leo/LeoOrb';
import { Constellation, LEO_STARS, REGULUS, type LeoStar } from '../components/leo/Constellation';
import { VoiceWaveform } from '../components/leo/VoiceWaveform';
import { systemApi } from '../api/endpoints/misc';
import { summaryApi } from '../api/endpoints/summary';
import { agentsApi } from '../api/endpoints/agents';
import { modelsApi } from '../api/endpoints/models';
import { providersApi } from '../api/endpoints/providers';
import { tasksApi } from '../api/endpoints/tasks';
import { memoriesApi } from '../api/endpoints/personal-data';
import { workflowsApi } from '../api/endpoints/workflows';
import { STORAGE_KEYS } from '../constants/storage-keys';
import { CHAT_PATH } from '../constants/routes';

// ---------------------------------------------------------------------------
// Data hooks
// ---------------------------------------------------------------------------

interface Health {
  status: string;
  checks: Array<{ name: string; status: string }>;
}

/** Public gateway health, refreshed every 30 s. */
function useGatewayHealth(): Health | null | 'unreachable' {
  const [health, setHealth] = useState<Health | null | 'unreachable'>(null);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch('/health');
        const json = await res.json();
        if (!cancelled) setHealth(json.data ?? 'unreachable');
      } catch {
        if (!cancelled) setHealth('unreachable');
      }
    };
    void load();
    const timer = setInterval(load, 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);
  return health;
}

type Metrics = Awaited<ReturnType<typeof systemApi.metrics>>;

function useHostMetrics(): Metrics | null {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      systemApi
        .metrics()
        .then((m) => !cancelled && setMetrics(m))
        .catch(() => undefined);
    void load();
    const timer = setInterval(load, 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);
  return metrics;
}

function useClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

function readWakePref(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEYS.WAKE_WORD) === '1';
  } catch {
    return false;
  }
}

/** Short rising chime when "Hey Leo" is heard. */
function chime() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(990, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.26);
    osc.onended = () => void ctx.close();
  } catch {
    // No audio output; the visual state change still shows the wake.
  }
}

// ---------------------------------------------------------------------------
// Panel primitives
// ---------------------------------------------------------------------------

function Panel({
  title,
  icon,
  to,
  className = '',
  children,
}: {
  title: string;
  icon: ReactNode;
  /** Page with the full list. */
  to?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className={`flex flex-col rounded-2xl border border-border bg-bg-primary/70 p-4 shadow-card ${className}`}
    >
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <span className="text-text-muted">{icon}</span>
          {title}
        </h2>
        {to && (
          <Link to={to} className="text-xs font-medium text-primary hover:underline">
            View all
          </Link>
        )}
      </header>
      {children}
    </section>
  );
}

function Dot({ ok }: { ok: boolean | null }) {
  return (
    <span
      aria-hidden
      className={`size-2 shrink-0 rounded-full ${
        ok === null ? 'bg-text-muted' : ok ? 'bg-success' : 'bg-error'
      }`}
    />
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-2 text-sm text-text-muted">{children}</p>;
}

function Ring({ label, percent }: { label: string; percent: number | null }) {
  const r = 32;
  const c = 2 * Math.PI * r;
  const value = percent ?? 0;
  const color =
    value > 85
      ? 'var(--color-error)'
      : value > 65
        ? 'var(--color-warning)'
        : 'var(--color-primary)';
  return (
    <div className="flex flex-col items-center gap-1.5">
      <svg
        viewBox="0 0 80 80"
        className="size-20"
        role="img"
        aria-label={`${label} ${percent ?? '—'}%`}
      >
        <circle
          cx="40"
          cy="40"
          r={r}
          fill="none"
          stroke="var(--color-bg-tertiary)"
          strokeWidth="7"
        />
        <circle
          cx="40"
          cy="40"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - value / 100)}
          transform="rotate(-90 40 40)"
          style={{ transition: 'stroke-dashoffset .6s, stroke .6s' }}
        />
        <text x="40" y="45" textAnchor="middle" className="fill-text-primary text-[15px] font-bold">
          {percent === null ? '—' : `${percent}%`}
        </text>
      </svg>
      <span className="text-xs text-text-muted">{label}</span>
    </div>
  );
}

/** A healthy system shines; one that isn't running yet is a hollow star. */
const STAR_TONE: Record<string, string> = {
  true: 'bg-white shadow-[0_0_14px_3px_rgb(169_196_255/0.85)]',
  false: 'bg-error shadow-[0_0_14px_3px_rgb(255_122_128/0.7)]',
  null: 'border border-text-secondary bg-[#0a1030]',
};

/** Which side of its star each label sits on, clear of the lines. */
const STAR_LABEL: Partial<Record<LeoStar, string>> = {
  denebola: '@3xl:left-0 @3xl:bottom-3 @3xl:-translate-x-1/2 @3xl:text-center',
  zosma: '@3xl:left-0 @3xl:bottom-3 @3xl:-translate-x-1/2 @3xl:text-center',
  chertan: '@3xl:bottom-1 @3xl:left-4',
  algieba: '@3xl:top-2.5 @3xl:right-2.5 @3xl:text-right',
  rasalas: '@3xl:-top-4 @3xl:left-4',
  algenubi: '@3xl:-top-4 @3xl:left-4',
};

const FEED_TONE = { warn: 'bg-warning', ok: 'bg-success', info: 'bg-primary' } as const;

const PICKER =
  'h-9 rounded-lg border border-border bg-bg-primary px-2 text-text-secondary transition-colors hover:border-primary disabled:opacity-60';

/** Due dates arrive as `2026-10-26` or a full timestamp; show the calendar day either way. */
const formatDay = (date: string) =>
  new Date(`${date.slice(0, 10)}T00:00`).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

const greeting = (d: Date) => {
  const h = d.getHours();
  return h < 5
    ? 'Good night'
    : h < 12
      ? 'Good morning'
      : h < 18
        ? 'Good afternoon'
        : 'Good evening';
};

interface VoiceModel {
  name: string;
  cloud: boolean;
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

const HINT: Record<ReturnType<typeof orbStateFor>, string> = {
  offline: 'Press the core — or say "Hey Leo" — to bring LEO online.',
  idle: 'Hold the core or Space and speak.',
  listening: 'Listening…',
  thinking: 'Working on it…',
  speaking: 'Speaking. Hold the core to interrupt.',
  error: 'Something needs attention — see the message above.',
};

const PRIORITY_COLOR: Record<string, string> = {
  urgent: 'text-error',
  high: 'text-warning',
  normal: 'text-text-primary',
  low: 'text-text-secondary',
};

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function LeoConsolePage() {
  const voice = useVoiceSession();
  const [conversationMode, setConversationMode] = useState(true);
  const panelsRef = useRef<HTMLDivElement>(null);
  const togglePanels = () => setConversationMode((value) => !value);
  // The panels open below the fold; bring them into view.
  useEffect(() => {
    if (!conversationMode) panelsRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [conversationMode]);
  const health = useGatewayHealth();
  const metrics = useHostMetrics();
  const now = useClock();
  const online = useOnline();

  const summary = usePageData(() => summaryApi.get(), []);
  const agents = usePageData(() => agentsApi.list(), []);
  const providers = usePageData(() => providersApi.list(), []);
  const tasks = usePageData(() => tasksApi.list({ status: ['pending', 'in_progress'] }), []);
  const memory = usePageData(() => memoriesApi.stats(), []);
  const runs = usePageData(() => workflowsApi.recentLogs({ limit: '4' }), []);
  const voiceModels = usePageData(
    async () => {
      const res = await fetch('/api/v1/voice/models');
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? 'Could not list Ollama models');
      return json.data as { models?: VoiceModel[]; default?: string };
    },
    [],
    { errorMessage: 'Could not list Ollama models' }
  );
  // Models from LEO's connected providers (OpenAI, Google, OpenRouter, …), grouped for the picker.
  const providerModels = usePageData(() => modelsApi.list(), [], {
    errorMessage: 'Could not list AI models',
  });
  const cloudProviderIds = new Set(providerModels.data?.availableProviders ?? []);
  const modelsByProvider = new Map<string, { id: string; name: string }[]>();
  for (const m of providerModels.data?.models ?? []) {
    if (!cloudProviderIds.has(m.provider)) continue; // local providers: listed under Ollama
    if (m.capabilities && !m.capabilities.includes('chat')) continue;
    modelsByProvider.set(m.provider, [...(modelsByProvider.get(m.provider) ?? []), m]);
  }

  const live = Boolean(voice.session) && voice.status !== 'disconnected';
  const connecting = voice.status === 'connecting';
  const orbState = live ? orbStateFor(voice.status) : 'offline';
  const busy =
    voice.status === 'listening' || voice.status === 'processing' || voice.status === 'speaking';
  const gatewayOk = health !== null && health !== 'unreachable' && health.status === 'healthy';

  // --- "Hey Leo" hands-free flow -------------------------------------------
  const [wakeEnabled, setWakeEnabled] = useState(readWakePref);
  const [handsFree, setHandsFree] = useState(false);
  // State, not a ref: when the session is already connected, a wake changes
  // nothing else the turn-start effect watches, so a ref never re-ran it and
  // only the first "Hey Leo" (which also started the session) worked.
  const [pendingTurn, setPendingTurn] = useState(false);
  const liveRef = useRef(live);
  useEffect(() => {
    liveRef.current = live;
  });

  const toggleWake = () => {
    const next = !wakeEnabled;
    setWakeEnabled(next);
    try {
      localStorage.setItem(STORAGE_KEYS.WAKE_WORD, next ? '1' : '0');
    } catch {
      // Preference only.
    }
  };

  const onWake = useCallback(() => {
    chime();
    setPendingTurn(true);
    if (!liveRef.current) void voice.startSession();
  }, [voice]);

  const wake = useWakeWord({
    enabled: wakeEnabled,
    paused: (live && voice.status !== 'connected') || voice.isPressing,
    onWake,
  });

  // Start the hands-free turn once the session is ready.
  const { startRecording, stopRecording } = voice;
  useEffect(() => {
    if (pendingTurn && live && voice.status === 'connected' && !voice.isPressing) {
      setPendingTurn(false);
      setHandsFree(true);
      void startRecording();
    }
  }, [pendingTurn, live, voice.status, voice.isPressing, startRecording]);

  // --- Typed turns: LEO answers out loud, like a spoken turn ----------------
  const [typed, setTyped] = useState('');
  const [pendingText, setPendingText] = useState<string | null>(null);
  const { sendText } = voice;
  const submitTyped = (e: FormEvent) => {
    e.preventDefault();
    const text = typed.trim();
    if (!text) return;
    setTyped('');
    // Sent once the session is connected and idle (starting it if needed).
    setPendingText(text);
    if (!live) void voice.startSession();
  };
  useEffect(() => {
    if (pendingText && live && voice.status === 'connected' && !voice.isPressing) {
      setPendingText(null);
      void sendText(pendingText);
    }
  }, [pendingText, live, voice.status, voice.isPressing, sendText]);

  useSilenceStop(voice.micStream, handsFree, () => {
    setHandsFree(false);
    void stopRecording();
  });

  const pressCore = () => {
    if (!live) void voice.startSession();
    else void voice.startRecording();
  };

  // --- Derived panel data ---------------------------------------------------
  const providerList = providers.data?.providers ?? [];
  const connected = providerList.filter(
    (p) => 'isConfigured' in p && p.isConfigured && p.isEnabled
  );
  const timeline = [...(tasks.data ?? [])]
    .filter((t) => t.dueDate)
    .sort((a, b) =>
      `${a.dueDate}${a.dueTime ?? ''}`.localeCompare(`${b.dueDate}${b.dueTime ?? ''}`)
    )
    .slice(0, 5);

  const feed: Array<{ text: string; to: string; tone: 'warn' | 'info' | 'ok' }> = [];
  if (health === 'unreachable') feed.push({ text: 'Gateway unreachable', to: '/', tone: 'warn' });
  const s = summary.data;
  if (s?.tasks.overdue)
    feed.push({ text: `${s.tasks.overdue} tasks overdue`, to: '/tasks', tone: 'warn' });
  if (s?.tasks.dueToday)
    feed.push({ text: `${s.tasks.dueToday} tasks due today`, to: '/tasks', tone: 'info' });
  if (s?.calendar.today)
    feed.push({ text: `${s.calendar.today} events today`, to: '/calendar', tone: 'info' });
  if (s?.habits?.totalToday)
    feed.push({
      text: `Habits ${s.habits.completedToday}/${s.habits.totalToday} done today`,
      to: '/habits',
      tone: s.habits.completedToday === s.habits.totalToday ? 'ok' : 'info',
    });
  for (const log of runs.data?.logs ?? [])
    feed.push({
      text: `${log.workflowName === '__system_social_publish' ? 'Social post' : (log.workflowName ?? 'Workflow')} ${log.status}`,
      to: '/workflows',
      tone: log.status === 'failed' ? 'warn' : 'ok',
    });

  const dbCheck =
    health && health !== 'unreachable' ? health.checks.find((c) => c.name === 'database') : null;
  const disk = metrics?.disk
    ? pct(metrics.disk.total - metrics.disk.free, metrics.disk.total)
    : null;

  const overview: Array<{
    label: string;
    value: string;
    ok: boolean | null;
    to: string;
    star: LeoStar;
  }> = [
    {
      label: 'Gateway',
      star: 'denebola',
      value: health === null ? 'Checking' : gatewayOk ? 'Online' : 'Degraded',
      ok: health === null ? null : gatewayOk,
      to: '/',
    },
    {
      label: 'Memory',
      star: 'algieba',
      value: memory.data ? `${memory.data.total} stored` : '—',
      ok: memory.data ? true : null,
      to: '/memories',
    },
    {
      label: 'Voice',
      star: 'algenubi',
      value: live ? voice.status : wakeEnabled ? 'Wake word on' : 'Offline',
      ok: live ? voice.status !== 'error' : null,
      to: '/voice',
    },
    {
      label: 'Agents',
      star: 'zosma',
      value: agents.data ? `${agents.data.length} ready` : '—',
      ok: agents.data ? true : null,
      to: '/agents',
    },
    {
      label: 'AI models',
      star: 'chertan',
      value: providers.data ? `${connected.length} connected` : '—',
      ok: providers.data ? connected.length > 0 : null,
      to: '/settings',
    },
    {
      label: 'System',
      star: 'rasalas',
      value: dbCheck ? (dbCheck.status === 'pass' ? 'Optimal' : 'Check database') : '—',
      ok: dbCheck ? dbCheck.status === 'pass' : null,
      to: '/settings',
    },
  ];

  return (
    <div className="leo sky @container flex h-full flex-col overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 pt-4 @2xl:px-8">
        <p className="text-sm text-text-secondary">
          {now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
          <span
            className="ml-3 font-semibold tabular-nums text-text-primary"
            aria-label="Local time"
          >
            {now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </span>
        </p>
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-2 text-sm text-text-secondary">
            <Dot ok={health === null ? null : gatewayOk} />
            System {health === null ? 'checking' : gatewayOk ? 'optimal' : 'degraded'}
          </span>
          <button
            type="button"
            aria-pressed={!conversationMode}
            onClick={togglePanels}
            className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-text-primary transition-colors hover:border-primary hover:bg-primary/10"
          >
            {conversationMode ? 'Show system panels' : 'Focus on conversation'}
          </button>
        </div>
      </header>

      {voice.permissionError && (
        <div
          role="alert"
          className="mx-4 mt-3 flex items-center gap-3 rounded-xl border border-error/40 bg-error/10 px-4 py-2.5 text-sm @2xl:mx-8"
        >
          <AlertTriangle className="size-4 shrink-0 text-error" />
          <span>{voice.permissionError}</span>
        </div>
      )}

      <main className="min-h-0 flex-1 overflow-y-auto px-4 py-6 @2xl:px-8">
        {/* LEO is the star Regulus; the systems it depends on are the other stars. */}
        <section
          aria-label="Voice control"
          className="relative mx-auto flex max-w-5xl flex-col items-center gap-8 @3xl:block @3xl:aspect-[2/1]"
        >
          <Constellation
            active={busy || connecting}
            className="absolute inset-0 hidden size-full @3xl:block"
          />

          <div
            className="z-10 @3xl:absolute @3xl:-translate-x-1/2 @3xl:-translate-y-22"
            style={{ left: `${REGULUS.x / 2}%`, top: `${REGULUS.y}%` }}
          >
            <LeoOrb
              state={orbState}
              label={
                connecting
                  ? 'Checking voice setup'
                  : live
                    ? 'Hold to talk to LEO'
                    : 'Start a voice session'
              }
              disabled={connecting || voice.status === 'error'}
              onPress={pressCore}
              onRelease={() => void voice.stopRecording()}
              onKeyDown={voice.handleKeyDown}
              onKeyUp={voice.handleKeyUp}
            />
          </div>

          <div className="w-full @3xl:absolute @3xl:bottom-0 @3xl:left-0 @3xl:w-[56%]">
            <h1 className="text-3xl font-bold @3xl:text-4xl">{greeting(now)}</h1>
            <p role="status" className="mt-1.5 text-sm text-text-secondary">
              {connecting ? 'Checking your microphone and voice provider…' : HINT[orbState]}
            </p>
            <form
              onSubmit={submitTyped}
              className="mt-4 flex items-center gap-2 rounded-2xl border border-border bg-bg-primary/80 p-1.5 pl-4 backdrop-blur transition-[border-color,box-shadow] focus-within:border-primary focus-within:shadow-[0_0_32px_-8px_var(--color-primary)]"
            >
              <input
                type="text"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                maxLength={2000}
                placeholder="Ask LEO anything, or say “open YouTube”"
                aria-label="Type a message to LEO"
                className="min-w-0 flex-1 bg-transparent py-1.5 text-sm outline-none! placeholder:text-text-muted"
              />
              <button
                type="submit"
                disabled={!typed.trim() || pendingText !== null}
                aria-label="Send to LEO"
                className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary transition-colors hover:bg-primary-dark disabled:opacity-35"
              >
                <Send className="size-4" />
              </button>
            </form>
          </div>

          <ul
            aria-label="System status"
            className="grid w-full grid-cols-2 gap-2 @lg:grid-cols-3 @3xl:contents"
          >
            {overview.map((row) => {
              const star = LEO_STARS[row.star];
              return (
                <li
                  key={row.label}
                  className="@3xl:absolute @3xl:size-0"
                  style={{ left: `${star.x / 2}%`, top: `${star.y}%` }}
                >
                  <Link
                    to={row.to}
                    className="group flex items-center gap-2.5 rounded-lg border border-border px-3 py-2 @3xl:border-0 @3xl:p-0"
                  >
                    <span
                      aria-hidden
                      className={`size-2.5 shrink-0 rounded-full transition-transform duration-300 group-hover:scale-150 @3xl:absolute @3xl:top-0 @3xl:left-0 @3xl:-translate-1/2 ${STAR_TONE[String(row.ok)]}`}
                    />
                    <span
                      className={`text-xs leading-tight whitespace-nowrap @3xl:absolute ${STAR_LABEL[row.star]}`}
                    >
                      <span className="block font-semibold text-text-primary group-hover:text-primary">
                        {row.label}
                      </span>
                      <span className="block text-text-muted first-letter:uppercase">
                        {row.value}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>

        <div className="mx-auto mt-8 max-w-5xl space-y-3">
          {live && (
            <VoiceWaveform
              state={orbState}
              micStream={voice.micStream}
              getOutputAnalyser={voice.getOutputAnalyser}
            />
          )}
          {busy && (
            <button
              type="button"
              onClick={() => void voice.cancelActiveTurn()}
              className="flex items-center gap-1.5 rounded-lg border border-warning/40 bg-warning/10 px-3 py-1.5 text-sm font-medium text-warning hover:bg-warning/20"
            >
              <XCircle className="size-4" /> Stop response
            </button>
          )}
          {voice.blockedLink && (
            <p
              role="alert"
              className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm"
            >
              Your browser blocked the new tab.{' '}
              <a
                href={voice.blockedLink}
                target="_blank"
                rel="noopener noreferrer"
                onClick={voice.dismissBlockedLink}
                className="font-semibold text-primary underline"
              >
                Open {new URL(voice.blockedLink).hostname}
              </a>
              . To let LEO open sites hands-free, allow pop-ups for this page: click the blocked
              pop-up icon at the right of the address bar and choose &quot;Always allow&quot;.
            </p>
          )}
          <div
            className="max-h-96 space-y-3 overflow-y-auto rounded-2xl border border-border bg-bg-primary/60 p-4"
            role="log"
            aria-label="Conversation transcript"
            tabIndex={0}
          >
            {voice.transcripts.length === 0 && !voice.streamingDelta ? (
              <p className="py-2 text-sm text-text-muted">
                Your words and LEO&apos;s replies appear here.
              </p>
            ) : (
              voice.transcripts.map((t) => (
                <p
                  key={t.id}
                  className={`w-fit max-w-[85%] rounded-2xl px-3.5 py-2 text-sm ${
                    t.role === 'user'
                      ? 'ml-auto rounded-br-md bg-bg-tertiary'
                      : 'rounded-bl-md bg-heart/12'
                  }`}
                >
                  <span className="sr-only">{t.role === 'user' ? 'You' : 'LEO'}: </span>
                  {t.text}
                </p>
              ))
            )}
            {voice.streamingDelta && (
              <p className="w-fit max-w-[85%] rounded-2xl rounded-bl-md bg-heart/12 px-3.5 py-2 text-sm">
                {voice.streamingDelta}
              </p>
            )}
          </div>
        </div>

        <div
          ref={panelsRef}
          hidden={conversationMode}
          className="mx-auto mt-8 grid max-w-5xl scroll-mt-4 gap-4 @2xl:grid-cols-2 @4xl:grid-cols-3"
        >
          <Panel title="AI Core Overview" icon={<Cpu className="size-4" />}>
            <ul className="-mx-2">
              {overview.map((row) => (
                <li key={row.label}>
                  <Link
                    to={row.to}
                    className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-bg-tertiary"
                  >
                    <span className="flex items-center gap-2.5 text-text-secondary">
                      <Dot ok={row.ok} />
                      {row.label}
                    </span>
                    <span className="font-medium first-letter:uppercase">{row.value}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel title="Live Intelligence" icon={<Radio className="size-4" />}>
            {feed.length === 0 ? (
              <Empty>All quiet. Nothing needs your attention.</Empty>
            ) : (
              <ul className="-mx-2">
                {feed.slice(0, 7).map((item, i) => (
                  <li key={i}>
                    <Link
                      to={item.to}
                      className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-bg-tertiary"
                    >
                      <span
                        aria-hidden
                        className={`size-1.5 shrink-0 rounded-full ${FEED_TONE[item.tone]}`}
                      />
                      {item.text}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Quick Commands" icon={<SlidersHorizontal className="size-4" />}>
            <div className="grid grid-cols-2 gap-2 text-sm">
              {[
                { to: '/tasks', icon: ListChecks, label: 'New task' },
                { to: '/calendar', icon: CalendarDays, label: 'Calendar' },
                { to: CHAT_PATH, icon: MessageSquare, label: 'Chat' },
                { to: '/workflows', icon: Workflow, label: 'Workflows' },
              ].map(({ to, icon: Icon, label }) => (
                <Link
                  key={to}
                  to={to}
                  className="flex flex-col gap-2 rounded-xl bg-bg-tertiary/60 px-3 py-2.5 font-medium transition-colors hover:bg-primary/20"
                >
                  <Icon className="size-4 text-primary" />
                  {label}
                </Link>
              ))}
            </div>
          </Panel>

          <Panel title="System Monitor" icon={<Activity className="size-4" />}>
            <div className="flex justify-around gap-2">
              <Ring label="CPU" percent={metrics ? metrics.cpu.percent : null} />
              <Ring
                label="RAM"
                percent={metrics ? pct(metrics.memory.used, metrics.memory.total) : null}
              />
              <Ring label="Disk" percent={disk} />
            </div>
            {metrics && (
              <p className="mt-3 text-center text-xs text-text-muted">
                {metrics.cpu.cores} cores, up {Math.floor(metrics.uptime / 3600)} h
              </p>
            )}
          </Panel>

          <Panel title="Mission Timeline" icon={<CalendarDays className="size-4" />} to="/tasks">
            {timeline.length === 0 ? (
              <Empty>No upcoming deadlines.</Empty>
            ) : (
              <ol className="ml-1 space-y-3 border-l border-border pl-4">
                {timeline.map((t) => (
                  <li key={t.id} className="relative text-sm">
                    <span
                      aria-hidden
                      className="absolute top-1.5 -left-[21px] size-2 rounded-full bg-primary"
                    />
                    <span className={`block ${PRIORITY_COLOR[t.priority] ?? ''}`}>{t.title}</span>
                    <span className="text-xs tabular-nums text-text-muted">
                      {t.dueDate && formatDay(t.dueDate)}
                      {t.dueTime ? ` ${t.dueTime}` : ''}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </Panel>

          <Panel title="Memory Insights" icon={<Brain className="size-4" />} to="/memories">
            {!memory.data ? (
              <Empty>{memory.isLoading ? 'Loading…' : 'Memory unavailable.'}</Empty>
            ) : (
              <div className="space-y-2.5">
                <p className="text-sm text-text-muted">
                  <span className="mr-2 text-3xl font-bold tabular-nums text-text-primary">
                    {memory.data.total}
                  </span>
                  memories
                </p>
                {Object.entries(memory.data.byType)
                  .filter(([, n]) => n > 0)
                  .sort((a, b) => b[1] - a[1])
                  .slice(0, 4)
                  .map(([type, n]) => (
                    <div key={type} className="text-xs">
                      <div className="flex justify-between text-text-secondary">
                        <span className="capitalize">{type}</span>
                        <span className="tabular-nums">{n}</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-bg-tertiary">
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{ width: `${pct(n, memory.data!.total)}%` }}
                        />
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </Panel>

          <Panel title="Agents" icon={<Bot className="size-4" />} to="/agents">
            {agents.isLoading ? (
              <Empty>Loading…</Empty>
            ) : !agents.data?.length ? (
              <Empty>No agents yet.</Empty>
            ) : (
              <ul className="space-y-2.5">
                {agents.data.slice(0, 5).map((a) => (
                  <li key={a.id} className="min-w-0 text-sm">
                    <p className="truncate font-medium">{a.name}</p>
                    <p className="truncate text-xs text-text-muted">{a.model || a.provider}</p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel
            title="LLM Status"
            icon={<Sparkles className="size-4" />}
            to="/settings/providers"
            className="@2xl:col-span-2 @4xl:col-span-2"
          >
            {!providers.data ? (
              <Empty>{providers.isLoading ? 'Loading…' : 'Providers unavailable.'}</Empty>
            ) : connected.length === 0 ? (
              <Empty>No AI providers connected. Add one in Settings.</Empty>
            ) : (
              <ul className="grid gap-x-4 gap-y-2.5 @2xl:grid-cols-3">
                {connected.slice(0, 12).map((p) => (
                  <li key={p.id} className="flex items-center gap-2.5 text-sm">
                    <Dot ok />
                    <span className="truncate">{p.name}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </main>

      {wake.error && wakeEnabled && (
        <p
          role="status"
          className="mx-4 mb-2 rounded-xl border border-warning/40 bg-warning/10 px-4 py-2 text-sm text-warning @2xl:mx-8"
        >
          {wake.error}
        </p>
      )}

      {/* Voice controls */}
      <footer className="flex flex-wrap items-center gap-2 border-t border-border/60 px-4 py-3 text-xs @2xl:px-8">
        <div className="mr-auto flex items-center gap-4 text-text-muted">
          <span className="flex items-center gap-1.5">
            {online ? (
              <Wifi className="size-3.5 text-success" />
            ) : (
              <WifiOff className="size-3.5 text-error" />
            )}
            {online ? 'Network online' : 'Offline'}
          </span>
          <span className="hidden @2xl:inline">
            {live ? 'Voice connected' : 'Voice not connected'}
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={wakeEnabled}
          onClick={toggleWake}
          title={wake.error ?? 'Listen for "Hey Leo" (audio is checked by local Whisper only)'}
          className={`flex h-9 items-center gap-2 rounded-lg border px-3 font-medium transition-colors ${
            wakeEnabled
              ? 'border-heart/50 bg-heart/10 text-heart'
              : 'border-border text-text-secondary hover:border-primary'
          }`}
        >
          <Ear className="size-4" />
          Hey Leo: {wakeEnabled ? (wake.state === 'error' ? 'error' : wake.state) : 'off'}
        </button>
        <label className="sr-only" htmlFor="leo-voice-model">
          Reply model
        </label>
        <select
          id="leo-voice-model"
          value={voice.voiceModel}
          disabled={live || connecting}
          onChange={(e) => voice.chooseVoiceModel(e.target.value)}
          title="Model LEO answers with. Cloud and provider models need little memory on this PC; your words are sent to that service."
          className={`max-w-52 ${PICKER}`}
        >
          <option value="">
            Default model ({voiceModels.data?.default ?? 'qwen3:4b-instruct'})
          </option>
          <optgroup label="Ollama">
            {(voiceModels.data?.models ?? []).map((m) => (
              <option key={m.name} value={`ollama::${m.name}`}>
                {m.name} · {m.cloud ? 'cloud' : 'this PC'}
              </option>
            ))}
            {voiceModels.error && (
              <option disabled>Ollama not running — start it to list models</option>
            )}
          </optgroup>
          {[...modelsByProvider].map(([provider, models]) => (
            <optgroup key={provider} label={provider}>
              {models.map((m) => (
                <option key={m.id} value={`${provider}::${m.id}`}>
                  {m.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <label className="sr-only" htmlFor="leo-speech-output">
          Speech output
        </label>
        <select
          id="leo-speech-output"
          value={voice.speechOutput}
          disabled={live || connecting}
          onChange={(e) => voice.chooseSpeechOutput(e.target.value as SpeechOutput)}
          className={PICKER}
        >
          <option value="local">Windows speech (offline)</option>
          <option value="local-gradium">Gradium voice clone (cloud)</option>
        </select>
        {live ? (
          <button
            type="button"
            onClick={() => void voice.endSession()}
            className="flex h-9 items-center gap-1.5 rounded-lg border border-error/40 bg-error/10 px-3 font-semibold text-error hover:bg-error/20"
          >
            <Power className="size-3.5" /> End session
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void voice.startSession()}
            disabled={connecting}
            className="flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 font-semibold transition-colors hover:bg-primary-dark"
          >
            <Play className="size-3.5" /> {connecting ? 'Connecting…' : 'Start session'}
          </button>
        )}
      </footer>
    </div>
  );
}
