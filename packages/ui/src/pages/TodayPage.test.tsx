// @vitest-environment happy-dom

import { act } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, flushAsyncUpdates, hasText, render } from '../test-harness';
import { localDayString } from '../utils/formatters';
import { TodayPage } from './TodayPage';

const mocks = vi.hoisted(() => ({
  tasks: vi.fn(),
  complete: vi.fn(),
  events: vi.fn(),
  habits: vi.fn(),
  log: vi.fn(),
  stop: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  tasksApi: { list: mocks.tasks, complete: mocks.complete },
  calendarApi: { list: mocks.events },
  habitsApi: { getToday: mocks.habits, log: mocks.log },
}));
vi.mock('../hooks/useWebSocket', () => ({ useGateway: () => ({ subscribe: () => mocks.stop }) }));
vi.mock('../components/ToastProvider', () => ({ useToast: () => mocks.toast }));

const day = (offset: number) => {
  const d = new Date();
  return localDayString(new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset));
};
const task = (id: string, title: string, dueDate?: string) => ({
  id,
  title,
  dueDate,
  status: 'pending',
  priority: 'normal',
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
});
const event = (id: string, title: string, startDate: string, startTime?: string) => ({
  id,
  title,
  startDate,
  startTime,
  isAllDay: !startTime,
  reminders: [],
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
});

const mount = async () => {
  const container = render(
    <MemoryRouter>
      <TodayPage />
    </MemoryRouter>
  );
  await flushAsyncUpdates();
  return container;
};
const button = (container: HTMLElement, label: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tasks.mockResolvedValue([]);
  mocks.events.mockResolvedValue([]);
  mocks.habits.mockResolvedValue({ habits: [] });
});
afterEach(cleanup);

describe('TodayPage', () => {
  it('says so when the day is free', async () => {
    const container = await mount();
    for (const text of [
      'Nothing is due today.',
      'No events today.',
      'No habits for today.',
      'Nothing planned yet.',
    ]) {
      expect(hasText(container, text)).toBe(true);
    }
  });

  it('separates today from what comes next and leaves later things out', async () => {
    mocks.tasks.mockResolvedValue([
      task('late', 'Pay rent', day(-2)),
      task('now', 'Call Sara', day(0)),
      { ...task('timed', 'Call the bank', day(0)), dueTime: '11:00' },
      task('next', 'Book flight', day(3)),
      task('far', 'Renew passport', day(40)),
    ]);
    mocks.events.mockResolvedValue([
      event('e1', 'Standup', day(0), '14:30'),
      event('e2', 'Dentist', day(2)),
    ]);
    const container = await mount();
    const section = (title: string) =>
      [...container.querySelectorAll('section')].find((s) =>
        s.querySelector('h2')?.textContent?.includes(title)
      )!.textContent!;
    expect(section('To do')).toMatch(/Pay rent.*Call the bank.*Call Sara/);
    expect(section('To do')).not.toContain('Book flight');
    expect(section('Calendar')).toContain('Standup');
    expect(section('Next 7 days')).toMatch(/Dentist.*Book flight/);
    expect(hasText(container, 'Renew passport')).toBe(false);
  });

  it('completes a task and takes it off the list', async () => {
    mocks.tasks.mockResolvedValue([task('t1', 'Call Sara', day(0))]);
    mocks.complete.mockResolvedValue({});
    const container = await mount();
    act(() => button(container, 'Complete Call Sara').click());
    await flushAsyncUpdates();
    expect(mocks.complete).toHaveBeenCalledWith('t1');
    expect(hasText(container, 'Call Sara')).toBe(false);
  });

  it('keeps a task that could not be completed', async () => {
    mocks.tasks.mockResolvedValue([task('t1', 'Call Sara', day(0))]);
    mocks.complete.mockRejectedValue(new Error('down'));
    const container = await mount();
    act(() => button(container, 'Complete Call Sara').click());
    await flushAsyncUpdates();
    expect(hasText(container, 'Call Sara')).toBe(true);
    expect(mocks.toast.error).toHaveBeenCalled();
  });

  it('logs a habit', async () => {
    mocks.habits.mockResolvedValue({
      habits: [
        {
          id: 'h1',
          name: 'Read',
          targetCount: 3,
          todayCount: 1,
          completedToday: false,
          streakCurrent: 4,
        },
      ],
    });
    mocks.log.mockResolvedValue({});
    const container = await mount();
    expect(hasText(container, '1 of 3')).toBe(true);
    act(() => button(container, 'Log Read').click());
    await flushAsyncUpdates();
    expect(mocks.log).toHaveBeenCalledWith('h1');
  });

  it('shows the rest when one part fails, and stops listening when closed', async () => {
    mocks.events.mockRejectedValue(new Error('down'));
    const container = await mount();
    expect(hasText(container, 'Your calendar could not be loaded.')).toBe(true);
    expect(hasText(container, 'Nothing is due today.')).toBe(true);
    cleanup();
    expect(mocks.stop).toHaveBeenCalled();
  });
});
