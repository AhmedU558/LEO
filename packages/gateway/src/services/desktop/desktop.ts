/**
 * Using the user's Windows apps.
 *
 * LEO asks once per app in a chat, then works in it. Before every step it asks
 * the app what the control really is and checks rules.ts, so deleting, sending,
 * saving and the like still wait for the user. Windows LEO may not use are never
 * read, and their titles are never shown to the model.
 */

import type { ToolContext, ToolExecutionResult } from '@ownpilot/core/tools';
import { getErrorMessage } from '@ownpilot/core/services';
import {
  ask,
  failed,
  inTurn,
  NOT_APPROVED,
  NOT_IN_CHAT,
  showHidden,
  userIsHere,
} from '../pc/ask.js';
import { callHelper, NoAnswerError, type Request } from './helper.js';
import {
  blockedEntry,
  blockedProgram,
  judgeClick,
  judgeKeys,
  judgeSpot,
  judgeType,
  parseKeys,
  showsControls,
  TEXT_ROLES,
  type AppWindow,
  type Control,
  type Verdict,
} from './rules.js';

const MAX_STEPS = 12;
const MAX_ITEMS = 250;
const MAX_TEXT = 5_000;
const MAX_RESULT = 30_000;
/** Models that call tools through use_tool never see the parameters, so the picture names them. */
const SPOT_STEPS =
  'Steps for use_app, in pixels: {do:"click",x,y,label}, {do:"drag",x,y,x2,y2,label}, ' +
  '{do:"scroll",x,y,up}. label says what is there.';
/**
 * Pictures are always this many pixels wide and high, with the window in the top left. Some models
 * give positions in pixels and others from 0 to 1000; at this size both mean the same spot.
 */
const PICTURE_SIZE = 1000;
const GRANT_MS = 30 * 60_000;
const OPEN_MS = 15_000;

interface Grant {
  expires: number;
  /** The message that last used it. Stop aborts this, and that ends the grant. */
  signal?: AbortSignal;
}
const grants = new Map<string, Grant>();

interface Seen {
  window: AppWindow;
  controls: Control[];
  /** Set when the model got a picture: the window's size in it, and how much it was shrunk. */
  shot?: { width: number; height: number; scale: number };
}
/** What the model last saw, per chat. Its ids are only valid for this. */
const seen = new Map<string, Seen>();

const STOPPED =
  'Stopped by the user. Steps before that may have been done, so look before going on.';

type Args = Record<string, unknown>;
type Step = Record<string, unknown>;

/** Ends the steps and tells the model why, with a fresh look at the window. */
class StopSteps extends Error {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const chatKey = (context: ToolContext, userId: string) => `${userId}|${context.conversationId}`;
const grantKey = (chat: string, app: AppWindow) => `${chat}|${app.path.toLowerCase()}`;
export const appName = (app: AppWindow) => app.about.trim().replace(/\.exe$/i, '') || app.exe;

function isGranted(chat: string, app: AppWindow, signal?: AbortSignal): boolean {
  const key = grantKey(chat, app);
  const grant = grants.get(key);
  if (!grant || grant.expires < Date.now() || grant.signal?.aborted) {
    grants.delete(key);
    return false;
  }
  grant.expires = Date.now() + GRANT_MS;
  grant.signal = signal;
  return true;
}

const grant = (chat: string, app: AppWindow, signal?: AbortSignal) =>
  grants.set(grantKey(chat, app), { expires: Date.now() + GRANT_MS, signal });

const RULES_SHOWN =
  'LEO can see its windows, press buttons and type in it during this chat. What it reads goes to ' +
  'the AI model you picked, including pictures of its windows.\nIt still asks before saving over, deleting, sending or sharing anything.';

async function allow(context: ToolContext, chat: string, app: AppWindow): Promise<boolean> {
  if (isGranted(chat, app, context.signal)) return true;
  const question = `Let LEO use ${showHidden(appName(app))} in this chat?`;
  if (!(await ask(context, 'pc_app', question, `${app.path}\n\n${RULES_SHOWN}`))) return false;
  grant(chat, app, context.signal);
  return true;
}

const windows = (signal?: AbortSignal) => callHelper<AppWindow[]>({ op: 'windows' }, signal);
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Windows of the app the model named, front one first. Titles only help for apps already allowed. */
export function findWindows(all: AppWindow[], name: string, allowed: (w: AppWindow) => boolean) {
  const wanted = plain(name);
  if (!wanted) return [];
  const names = (w: AppWindow) => [w.about, w.exe, ...(allowed(w) ? [w.title] : [])].map(plain);
  const exact = all.filter((w) => names(w).includes(wanted));
  const found = exact.length
    ? exact
    : all.filter((w) => names(w).some((n) => n && (n.includes(wanted) || wanted.includes(n))));
  // One app at a time: a loose name must not mix two programs.
  return found.filter((w) => w.path === found[0]!.path);
}

export function describe(controls: Control[], notShown: number, window: AppWindow): string {
  const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
  const lines = controls.map((c) => {
    const parts = [`[${c.id}] ${c.role} ${JSON.stringify(cut(c.name, 200))}`];
    if (c.password) parts.push('(password box, not for LEO)');
    else if (c.value) parts.push(`= ${JSON.stringify(cut(c.value, 2000))}`);
    if (c.state) parts.push(`(${c.state.toLowerCase()})`);
    if (c.selected) parts.push('(selected)');
    if (c.focused) parts.push('(focused)');
    if (c.disabled) parts.push('(disabled)');
    if (c.can.includes('scroll')) parts.push('(scrolls)');
    return parts.join(' ');
  });
  let text = lines.join('\n');
  if (text.length > MAX_RESULT) text = `${text.slice(0, MAX_RESULT)}\n… (cut)`;
  const more = notShown ? `\n${notShown} more are out of view. Scroll to see them.` : '';
  return `Window: ${window.title}\n${text}${more}`;
}

async function look(chat: string, window: AppWindow, signal?: AbortSignal, picture = false) {
  const { items, notShown } = await callHelper<{ items: Control[]; notShown: number }>(
    { op: 'read', handle: window.handle, max: MAX_ITEMS },
    signal
  );
  const now: Seen = { window, controls: items };
  const text = describe(items, notShown, window);
  if (!picture && showsControls(items)) {
    seen.set(chat, now);
    return { content: text };
  }
  const { data, ...shot } = await callHelper<{ data: string } & NonNullable<Seen['shot']>>(
    { op: 'picture', handle: window.handle, size: PICTURE_SIZE },
    signal
  );
  seen.set(chat, { ...now, shot });
  return {
    content:
      `${text}\nA picture follows, ${PICTURE_SIZE} by ${PICTURE_SIZE} pixels. The window fills the ` +
      `top left ${shot.width} by ${shot.height} of it; the rest is empty. ${SPOT_STEPS}`,
    metadata: { picture: { type: 'image', data, mediaType: 'image/jpeg' } },
  };
}

/** Wait for a program LEO just opened; only a window that belongs to it counts. */
async function waitForWindow(entry: string, id: string, before: AppWindow[], signal?: AbortSignal) {
  const old = new Set(before.map((w) => w.handle));
  let found: AppWindow | undefined;
  for (const end = Date.now() + OPEN_MS; Date.now() < end; await sleep(500)) {
    const fresh = (await windows(signal)).filter((w) => !old.has(w.handle));
    const match = findWindows(fresh, entry, () => true)[0];
    const byPath = fresh.find((w) => w.path && plain(id).includes(plain(w.exe)));
    const now = match ?? byPath;
    // Twice in a row, so a start-up picture is not taken for the app.
    if (now && now.handle === found?.handle) return now;
    found = now;
  }
  return found;
}

async function openApp(name: string, chat: string, context: ToolContext) {
  const { signal } = context;
  const menu = await callHelper<Array<{ name: string; id: string }>>({ op: 'startMenu' }, signal);
  const wanted = plain(name);
  const entry =
    menu.find((m) => plain(m.name) === wanted) ??
    menu.find((m) => wanted.length > 2 && plain(m.name).startsWith(wanted));
  if (!entry) {
    return failed(`There is no app called “${name}” in the Start menu. Use list_apps to search.`);
  }
  const blocked = blockedEntry(entry.name, entry.id);
  if (blocked) return failed(blocked);

  const before = await windows(signal);
  const already = findWindows(before, entry.name, () => true)[0];
  if (already) {
    const reason = blockedProgram(already.exe, already.path);
    if (reason) return failed(reason);
    if (!(await allow(context, chat, already))) return failed(NOT_APPROVED);
    return look(chat, already, signal);
  }
  const question = `Open ${showHidden(entry.name)} and let LEO use it in this chat?`;
  if (!(await ask(context, 'pc_app', question, `${entry.id}\n\n${RULES_SHOWN}`))) {
    return failed(signal?.aborted ? STOPPED : NOT_APPROVED);
  }
  await callHelper({ op: 'open', id: entry.id }, signal);
  const window = await waitForWindow(entry.name, entry.id, before, signal);
  if (!window) {
    return failed(`${entry.name} was opened, but no window of it appeared yet. Try read_app soon.`);
  }
  const reason = blockedProgram(window.exe, window.path);
  if (reason) return failed(reason);
  grant(chat, window, signal);
  await sleep(800);
  return look(chat, window, signal);
}

async function check(verdict: Verdict, what: string, app: AppWindow, context: ToolContext) {
  if (verdict.kind === 'free') return;
  if (verdict.kind === 'refuse') throw new StopSteps(verdict.why);
  const question = `Let LEO do this in ${showHidden(appName(app))}?`;
  const details = `${what}\n\n${verdict.why}\n\nWindow: ${app.title}`;
  if (!(await ask(context, 'pc_app_action', question, showHidden(details)))) {
    throw new StopSteps(context.signal?.aborted ? STOPPED : NOT_APPROVED);
  }
}

/** The id of the one control with this name. Models mix up ids more easily than names. */
function idOf(step: Step, controls: Control[]): string | undefined {
  const { name } = step;
  if (typeof name !== 'string' || !name.trim()) return undefined;
  const wanted = name.trim().toLowerCase();
  const found = controls.filter((c) => c.name.trim().toLowerCase() === wanted);
  // A label, its list and its text box often share a name.
  const boxes = step.do === 'type' ? found.filter((c) => TEXT_ROLES.has(c.role)) : [];
  const usable = found.filter((c) => c.can.length);
  const matches = boxes.length ? boxes : usable.length ? usable : found;
  if (matches.length === 1) return matches[0]!.id;
  if (!matches.length) throw new StopSteps(`There is no “${name}” in the window now.`);
  const list = matches.map((c) => `[${c.id}] ${c.role}`).join(', ');
  throw new StopSteps(`Several controls are called “${name}”: ${list}. Use the id.`);
}

/** Run one step. Every step first makes sure the window the model saw is still the front one. */
async function doStep(step: Step, chat: string, context: ToolContext): Promise<string> {
  const { signal } = context;
  if (step.do === 'wait') {
    await sleep(Math.min(Math.max(Number(step.seconds) || 1, 0.2), 10) * 1000);
    signal?.throwIfAborted();
    return 'Waited.';
  }
  const { window, controls, shot } = seen.get(chat)!;
  const send = <T>(request: Request) => callHelper<T>(request, signal);
  const front = (await windows(signal)).find((w) => w.path === window.path && !w.minimized);
  if (front && front.handle !== window.handle) {
    seen.set(chat, { window: front, controls: [] });
    throw new StopSteps(
      `a different window of the app is in front now, “${front.title}”. It is shown below.`
    );
  }
  const { handle } = window;
  const id = step.id == null ? idOf(step, controls) : String(step.id).replace(/[^\d]/g, '');
  // Without this, a wrong id would type wherever the cursor happens to be.
  if (id === '')
    throw new StopSteps(`“${String(step.id)}” is not an id. Use a number from the list.`);
  const control = async () => {
    if (!controls.some((c) => c.id === id)) throw new Error('CHANGED');
    return send<Control>({ op: 'describe', handle, id });
  };
  /** The user may take a while to answer, so the control is checked again after that. */
  const approve = async (verdict: Verdict, what: string, now: Control | null) => {
    await check(verdict, what, window, context);
    if (verdict.kind !== 'ask' || !now || !id) return;
    const after = await control();
    if (after.name !== now.name || after.value !== now.value) throw new Error('CHANGED');
  };

  /** What typing would go into. The app has to be in front, or this is about another program. */
  const cursor = async () => {
    await send({ op: 'front', handle });
    return send<Control | null>({ op: 'focused', handle });
  };
  const approveAtCursor = async (verdict: Verdict, what: string, was: Control | null) => {
    await check(verdict, what, window, context);
    if (verdict.kind !== 'ask') return;
    const now = await cursor();
    if (now?.name !== was?.name || now?.role !== was?.role) throw new Error('CHANGED');
  };

  /** A position in the picture as one in the window. */
  const spot = (x: unknown, y: unknown) => {
    if (!shot) throw new StopSteps('Positions need a picture. Use read_app with picture: true.');
    if (!(Number(x) >= 0 && Number(x) < shot.width && Number(y) >= 0 && Number(y) < shot.height)) {
      throw new StopSteps(
        `x ${String(x)}, y ${String(y)} is not in the window, which is ${shot.width} by ${shot.height}. ${SPOT_STEPS}`
      );
    }
    return { x: Math.round(Number(x) / shot.scale), y: Math.round(Number(y) / shot.scale) };
  };
  const label = String(step.label ?? '').slice(0, 200);
  const approveSpot = async (at: { x: number; y: number }, what: string) => {
    await send({ op: 'front', handle });
    const real = await send<Control>({ op: 'at', handle, ...at });
    await check(judgeSpot(label, real, window), `${what} (LEO's own description)`, window, context);
  };

  switch (step.do) {
    case 'click': {
      if (!id) {
        const at = spot(step.x, step.y);
        await approveSpot(at, `Click “${label}”`);
        const kind = ['double', 'right'].includes(String(step.button)) ? step.button : 'left';
        await send({ op: 'mouse', handle, kind, ...at });
        return `Clicked “${label}”.`;
      }
      const now = await control();
      await approve(
        judgeClick(now, controls, window),
        `Click “${now.name}” (${now.role.toLowerCase()})`,
        now
      );
      await send({ op: 'click', handle, id });
      return `Clicked “${now.name}”.`;
    }
    case 'type': {
      const text = typeof step.text === 'string' ? step.text.replace(/\r\n/g, '\n') : '';
      if (!text) throw new StopSteps('Give the text to type.');
      if (text.length > MAX_TEXT) throw new StopSteps(`Type at most ${MAX_TEXT} characters.`);
      if (id && step.replace === true) {
        const now = await control();
        await approve(judgeType(now, text, controls, window), `Type:\n${text}`, now);
        await send({ op: 'setText', handle, id, text });
        return `Filled in “${now.name}”.`;
      }
      if (id) {
        await control();
        await send({ op: 'focus', handle, id });
      }
      const field = await cursor();
      if (!field) throw new StopSteps('LEO cannot tell where that would be typed. Give a box id.');
      await approveAtCursor(judgeType(field, text, controls, window), `Type:\n${text}`, field);
      // In parts, so moving the mouse or pressing Stop also interrupts long text.
      const parts = text.match(/[\s\S]{1,300}/gu) ?? [];
      for (const [i, part] of parts.entries()) {
        if (i > 0) {
          const now = await cursor();
          if (now?.name !== field.name || now?.role !== field.role) throw new Error('CHANGED');
        }
        await send({ op: 'typeText', handle, text: part });
      }
      return 'Typed the text.';
    }
    case 'keys': {
      const keys = parseKeys(String(step.keys ?? ''));
      if (!keys) throw new StopSteps(`LEO cannot press “${String(step.keys)}”.`);
      const field = await cursor();
      const verdict = judgeKeys(keys.name, field, controls, window);
      await approveAtCursor(verdict, `Press ${keys.name}`, field);
      await send({ op: 'keys', handle, codes: keys.codes });
      return `Pressed ${keys.name}.`;
    }
    case 'drag': {
      const from = spot(step.x, step.y);
      const to = spot(step.x2, step.y2);
      await approveSpot(from, `Drag “${label}”`);
      await send({ op: 'mouse', handle, kind: 'drag', ...from, x2: to.x, y2: to.y });
      return `Dragged “${label}”.`;
    }
    case 'scroll':
      if (!id) {
        const at = spot(step.x, step.y);
        const notches = step.up === true ? 5 : -5;
        await send({ op: 'mouse', handle, kind: 'wheel', notches, ...at });
        return 'Scrolled.';
      }
      await control();
      await send({ op: 'scroll', handle, id, up: step.up === true });
      return 'Scrolled.';
    default:
      throw new StopSteps('Each step needs do: click, type, keys, scroll, drag or wait.');
  }
}

const EXPLAIN: Record<string, string> = {
  CHANGED: 'The app changed since you last looked, so that control is not the same any more.',
  USER_ACTIVE: 'The user is using the mouse or keyboard, so LEO paused. Ask them before going on.',
  NO_VALUE: 'That box cannot be filled in directly. Use type without replace.',
};

async function runSteps(
  steps: Step[],
  chat: string,
  context: ToolContext
): Promise<ToolExecutionResult> {
  const done: string[] = [];
  let problem = '';
  for (const step of steps) {
    try {
      done.push(await doStep(step, chat, context));
    } catch (err) {
      if (context.signal?.aborted) return failed(STOPPED);
      problem =
        err instanceof NoAnswerError
          ? 'may or may not have happened: the app did not answer in time. Look before repeating it.'
          : `was NOT done, and nothing after it: ${EXPLAIN[getErrorMessage(err)] ?? getErrorMessage(err)}`;
      break;
    }
    await sleep(150);
  }
  await sleep(350);
  const { window, shot } = seen.get(chat)!;
  let view: ToolExecutionResult = { content: 'The app has no open window now.' };
  try {
    const now = (await windows(context.signal)).find((w) => w.path === window.path);
    if (now) view = await look(chat, now, context.signal, !!shot);
    else seen.delete(chat);
  } catch (err) {
    if (context.signal?.aborted) return failed(STOPPED);
    // What was done still has to reach the model, or it would do it again.
    view = { content: `The app could not be read afterwards: ${getErrorMessage(err)}` };
  }
  const summary = [
    ...done.map((line, i) => `${i + 1}. ${line}`),
    ...(problem ? [`Step ${done.length + 1} of ${steps.length} ${problem}`] : []),
  ].join('\n');
  return {
    content: `${summary}\n\n${String(view.content)}`,
    // Errors carry no picture, and without one the model would be blind.
    isError: !!problem && done.length === 0 && !view.metadata,
    metadata: view.metadata,
  };
}

async function listApps(query: string, chat: string, signal?: AbortSignal) {
  const open = (await windows(signal)).filter((w) => !blockedProgram(w.exe, w.path));
  const names = [...new Set(open.map(appName))];
  const wanted = plain(query);
  const menu = wanted
    ? (await callHelper<Array<{ name: string; id: string }>>({ op: 'startMenu' }, signal))
        .filter((m) => plain(m.name).includes(wanted) && !blockedEntry(m.name, m.id))
        .map((m) => m.name)
        .slice(0, 20)
    : [];
  return {
    content: JSON.stringify({
      openNow: names,
      allowedInThisChat: [...new Set(open.filter((w) => isGranted(chat, w, signal)).map(appName))],
      ...(wanted && { inStartMenu: menu }),
    }),
  };
}

export async function runDesktopTool(
  tool: string,
  args: Args,
  userId: string,
  context?: ToolContext
): Promise<ToolExecutionResult> {
  if (!context || !userIsHere(context)) return failed(NOT_IN_CHAT.replace('PC folders', 'apps'));
  const ctx: ToolContext = context;
  const chat = chatKey(ctx, userId);
  const name = String(args.app ?? '').trim();

  return inTurn(async () => {
    try {
      if (tool === 'list_apps') return await listApps(String(args.search ?? ''), chat, ctx.signal);
      if (!name) return failed('Say which app.');
      if (tool === 'open_app') return await openApp(name, chat, ctx);

      const all = await windows(ctx.signal);
      const window = findWindows(all, name, (w) => isGranted(chat, w, ctx.signal))[0];
      if (!window) return failed(`${name} is not open. Use open_app to open it.`);
      const blocked = blockedProgram(window.exe, window.path);
      if (blocked) return failed(blocked);
      if (!(await allow(ctx, chat, window))) {
        return failed(ctx.signal?.aborted ? STOPPED : NOT_APPROVED);
      }
      if (tool === 'read_app') {
        return await look(chat, window, ctx.signal, args.picture === true);
      }

      const steps = Array.isArray(args.steps) ? (args.steps as Step[]) : [];
      if (steps.length === 0) return failed('Give the steps to do.');
      if (steps.length > MAX_STEPS) return failed(`Do at most ${MAX_STEPS} steps at a time.`);
      if (seen.get(chat)?.window.path !== window.path) {
        const view = await look(chat, window, ctx.signal);
        const why = 'Nothing was done yet, because you had not looked at the app.';
        return { ...view, content: `${why}\n\n${view.content}` };
      }
      return await runSteps(steps, chat, ctx);
    } catch (err) {
      return failed(ctx.signal?.aborted ? STOPPED : getErrorMessage(err));
    }
  });
}
