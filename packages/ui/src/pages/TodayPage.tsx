import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { calendarApi, habitsApi, tasksApi } from '../api';
import { Check, Plus } from '../components/icons';
import { QUICK_ADD_ITEMS, QuickAddModal, type QuickAddType } from '../components/QuickAddModal';
import { useToast } from '../components/ToastProvider';
import { useDebouncedCallback } from '../hooks/useDebouncedCallback';
import { usePageData } from '../hooks/usePageData';
import { useGateway } from '../hooks/useWebSocket';
import type { CalendarEvent } from '../api/types';
import type { Task } from '../types';
import { localDayString, parseLocalDay } from '../utils/formatters';

const DAYS_AHEAD = 7;

const dayLabel = (day: string) =>
  parseLocalDay(day).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

/** "14:30" in the user's own clock style; anything else is shown as it is. */
function timeLabel(time?: string): string {
  const match = time?.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return time ?? '';
  return new Date(2000, 0, 1, Number(match[1]), Number(match[2])).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function Section({ title, to, children }: { title: string; to: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-1.5 text-lg font-semibold">
        <Link to={to} className="hover:text-primary">
          {title}
        </Link>
      </h2>
      {children}
    </section>
  );
}

const Quiet = ({ children }: { children: ReactNode }) => (
  <p className="py-1.5 text-sm text-text-muted">{children}</p>
);

function CheckButton({
  label,
  done,
  onClick,
}: {
  label: string;
  done?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={done}
      disabled={done}
      onClick={onClick}
      className={`group/check grid size-6 shrink-0 place-items-center rounded-full border-2 transition-colors ${
        done ? 'border-success bg-success text-white' : 'border-border hover:border-success'
      }`}
    >
      <Check
        className={`size-3.5 ${done ? '' : 'opacity-0 transition-opacity group-hover/check:opacity-60'}`}
      />
    </button>
  );
}

export function TodayPage() {
  const toast = useToast();
  const { subscribe } = useGateway();
  const [adding, setAdding] = useState<QuickAddType | null>(null);
  const now = new Date();
  const today = localDayString(now);
  const last = localDayString(
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + DAYS_AHEAD)
  );

  const tasks = usePageData(() => tasksApi.list({ status: ['pending', 'in_progress'] }), [], {
    errorMessage: 'Your tasks could not be loaded.',
  });
  const events = usePageData(
    () => calendarApi.list({ startAfter: today, startBefore: last }),
    [today, last],
    { errorMessage: 'Your calendar could not be loaded.' }
  );
  const habits = usePageData(() => habitsApi.getToday(), [], {
    errorMessage: 'Your habits could not be loaded.',
  });

  const refreshAll = () => {
    void tasks.refetch({ silent: true });
    void events.refetch({ silent: true });
    void habits.refetch({ silent: true });
  };
  const refreshSoon = useDebouncedCallback(refreshAll, 1000);
  useEffect(() => subscribe('data:changed', refreshSoon), [subscribe, refreshSoon]);

  // Within a day, tasks with a time come first.
  const byDue = (a: Task, b: Task) =>
    `${a.dueDate} ${a.dueTime ?? '99'}`.localeCompare(`${b.dueDate} ${b.dueTime ?? '99'}`);
  const dated = (tasks.data ?? []).filter((t) => t.dueDate).sort(byDue);
  const overdue = dated.filter((t) => t.dueDate! < today);
  const dueToday = dated.filter((t) => t.dueDate === today);
  const undated = (tasks.data ?? []).filter((t) => !t.dueDate);
  const eventDay = (e: CalendarEvent) => e.startDate.slice(0, 10);
  const eventsToday = (events.data ?? []).filter((e) => eventDay(e) === today);

  const coming = [
    ...dated
      .filter((t) => t.dueDate! > today && t.dueDate! <= last)
      .map((t) => ({ id: t.id, day: t.dueDate!, time: t.dueTime, title: t.title, to: '/tasks' })),
    ...(events.data ?? [])
      .filter((e) => eventDay(e) > today)
      .map((e) => ({
        id: e.id,
        day: eventDay(e),
        time: e.isAllDay ? undefined : e.startTime,
        title: e.title,
        to: '/calendar',
      })),
  ].sort((a, b) => `${a.day}${a.time ?? ''}`.localeCompare(`${b.day}${b.time ?? ''}`));

  const completeTask = async (task: Task) => {
    try {
      await tasksApi.complete(task.id);
      tasks.setData((prev) => prev?.filter((t) => t.id !== task.id) ?? null);
      toast.success(`Done: ${task.title}`);
    } catch {
      toast.error('That task could not be completed.');
    }
  };

  const logHabit = async (id: string) => {
    try {
      await habitsApi.log(id);
      await habits.refetch({ silent: true });
    } catch {
      toast.error('That habit could not be saved.');
    }
  };

  const taskRow = (task: Task, late: boolean) => (
    <li key={task.id} className="flex items-center gap-3 py-1.5">
      <CheckButton label={`Complete ${task.title}`} onClick={() => void completeTask(task)} />
      <span className="min-w-0 flex-1 truncate">{task.title}</span>
      {late ? (
        <span className="shrink-0 rounded-full bg-heart px-2 py-0.5 text-xs font-medium text-[#2a1c00]">
          {dayLabel(task.dueDate!)}
        </span>
      ) : (
        <span className="shrink-0 text-sm text-text-muted tabular-nums">
          {timeLabel(task.dueTime)}
        </span>
      )}
    </li>
  );

  return (
    <div className="mx-auto w-full max-w-5xl px-5 py-8 md:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-3xl font-bold">
          {now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
        </h1>
        <div className="flex flex-wrap gap-1.5">
          {QUICK_ADD_ITEMS.map(({ type, label }) => (
            <button
              key={type}
              type="button"
              onClick={() => setAdding(type)}
              className="flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-sm transition-colors hover:border-primary hover:text-primary"
            >
              <Plus className="size-3.5" />
              {label}
            </button>
          ))}
        </div>
      </header>

      <div className="mt-8 grid gap-x-12 gap-y-8 lg:grid-cols-[3fr_2fr]">
        <div className="space-y-8">
          <Section title="To do" to="/tasks">
            {tasks.error ? (
              <Quiet>{tasks.error}</Quiet>
            ) : tasks.isLoading ? (
              <Quiet>Loading…</Quiet>
            ) : overdue.length + dueToday.length === 0 ? (
              <Quiet>
                Nothing is due today.
                {undated.length > 0 &&
                  ` ${undated.length} ${undated.length === 1 ? 'task has' : 'tasks have'} no date.`}
              </Quiet>
            ) : (
              <ul>
                {overdue.map((t) => taskRow(t, true))}
                {dueToday.map((t) => taskRow(t, false))}
              </ul>
            )}
          </Section>

          <Section title="Calendar" to="/calendar">
            {events.error ? (
              <Quiet>{events.error}</Quiet>
            ) : events.isLoading ? (
              <Quiet>Loading…</Quiet>
            ) : eventsToday.length === 0 ? (
              <Quiet>No events today.</Quiet>
            ) : (
              <ul>
                {eventsToday.map((e) => (
                  <li key={e.id} className="flex gap-4 py-1.5">
                    <span className="w-20 shrink-0 text-sm leading-6 text-text-muted tabular-nums">
                      {e.isAllDay || !e.startTime ? 'All day' : timeLabel(e.startTime)}
                    </span>
                    <span className="min-w-0">
                      {e.title}
                      {e.location && (
                        <span className="block text-sm text-text-muted">{e.location}</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>

        <div className="space-y-8">
          <Section title="Habits" to="/habits">
            {habits.error ? (
              <Quiet>{habits.error}</Quiet>
            ) : habits.isLoading ? (
              <Quiet>Loading…</Quiet>
            ) : !habits.data?.habits.length ? (
              <Quiet>No habits for today.</Quiet>
            ) : (
              <ul>
                {habits.data.habits.map((h) => (
                  <li key={h.id} className="flex items-center gap-3 py-1.5">
                    <CheckButton
                      label={h.completedToday ? `${h.name} is done` : `Log ${h.name}`}
                      done={h.completedToday}
                      onClick={() => void logHabit(h.id)}
                    />
                    <span className="min-w-0 flex-1 truncate">{h.name}</span>
                    <span className="shrink-0 text-sm text-text-muted tabular-nums">
                      {h.targetCount > 1
                        ? `${h.todayCount} of ${h.targetCount}`
                        : h.streakCurrent > 1 && `${h.streakCurrent} days`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Next 7 days" to="/calendar">
            {coming.length === 0 ? (
              <Quiet>
                {tasks.isLoading || events.isLoading ? 'Loading…' : 'Nothing planned yet.'}
              </Quiet>
            ) : (
              <ul>
                {coming.map((item) => (
                  <li key={item.id}>
                    <Link to={item.to} className="flex gap-4 py-1.5 hover:text-primary">
                      <span className="w-24 shrink-0 text-sm leading-6 text-text-muted">
                        {dayLabel(item.day)}
                      </span>
                      <span className="min-w-0 truncate">{item.title}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>

      {adding && (
        <QuickAddModal type={adding} onClose={() => setAdding(null)} onCreated={refreshAll} />
      )}
    </div>
  );
}
