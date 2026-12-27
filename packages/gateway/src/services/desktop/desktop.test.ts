import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolContext } from '@ownpilot/core/tools';
import type { AppWindow, Control } from './rules.js';

const callHelper = vi.hoisted(() => vi.fn());
vi.mock('./helper.js', () => ({ callHelper, NoAnswerError: class extends Error {} }));
const { runDesktopTool } = await import('./desktop.js');
const { asChatWindow } = await import('../pc/ask.js');
const { blockedEntry, blockedProgram, judgeClick, judgeKeys, judgeType, parseKeys } =
  await import('./rules.js');

const NOTES: AppWindow = {
  handle: 1,
  pid: 10,
  title: 'Plan - Notes',
  minimized: false,
  exe: 'Notes',
  path: 'C:\\Apps\\Notes.exe',
  about: 'Notes',
};
const CHROME = { ...NOTES, handle: 2, exe: 'chrome', path: 'C:\\c\\chrome.exe', about: 'Chrome' };
const control = (over: Partial<Control>): Control => ({
  id: '1',
  role: 'Button',
  name: 'Bold',
  can: ['press'],
  ...over,
});

let open: AppWindow[];
let controls: Control[];
let focused: Control | null;
let sent: Array<Record<string, unknown>>;
let approve: ReturnType<typeof vi.fn>;
let chat = 0;
let context: ToolContext;

beforeEach(() => {
  open = [CHROME, NOTES];
  controls = [
    control({}),
    control({ id: '2', name: 'Delete note' }),
    control({ id: '3', role: 'Edit', name: 'Body', can: ['value'] }),
    control({ id: '4', role: 'Edit', name: 'Lock code', password: true, can: ['value'] }),
  ];
  focused = controls[2]!;
  sent = [];
  callHelper.mockReset();
  callHelper.mockImplementation(async (r: Record<string, unknown>) => {
    if (r.op === 'windows') return open;
    if (r.op === 'read') return { items: controls, notShown: 0 };
    if (r.op === 'describe') return controls.find((c) => c.id === r.id);
    if (r.op === 'focused') return focused;
    if (r.op === 'startMenu') return [{ name: 'Notes', id: 'Vendor.Notes!App' }];
    if (r.op === 'picture') return { data: 'aGk=', width: 640, height: 400, scale: 0.5 };
    if (r.op === 'at') return control({ role: 'Window', name: 'Editor', can: [] });
    if (r.op !== 'front') sent.push(r);
    return undefined;
  });
  approve = vi.fn().mockResolvedValue(true);
  context = {
    callId: 'c',
    conversationId: `chat-${++chat}`,
    userId: 'u',
    requestApproval: asChatWindow((...a: unknown[]) => approve(...a) as Promise<boolean>),
  };
});

const run = (tool: string, args: Record<string, unknown>, ctx = context) =>
  runDesktopTool(tool, args, 'u', ctx);
const use = (...steps: object[]) => run('use_app', { app: 'Notes', steps });
const asked = () => approve.mock.calls.map((c) => c[1]);

describe('permission', () => {
  it('asks once per app in a chat, showing which program it is', async () => {
    expect((await run('read_app', { app: 'Notes' })).content).toContain('[1] Button "Bold"');
    await run('read_app', { app: 'Notes' });
    expect(asked()).toEqual(['pc_app']);
    expect(approve.mock.calls[0]![3].code).toContain(NOTES.path);

    await run('read_app', { app: 'Notes' }, { ...context, conversationId: 'another' });
    expect(asked()).toEqual(['pc_app', 'pc_app']);
  });

  it('reads nothing without a yes, outside the chat window, or in a blocked program', async () => {
    approve.mockResolvedValue(false);
    expect((await run('read_app', { app: 'Notes' })).isError).toBe(true);
    const background = { ...context, requestApproval: async () => true };
    expect((await run('read_app', { app: 'Notes' }, background)).isError).toBe(true);
    expect((await run('read_app', { app: 'Chrome' })).content).toContain('Chrome tools');
    expect(callHelper.mock.calls.map((c) => c[0].op)).not.toContain('read');
  });

  it('does not tell the model the titles of windows it may not see', async () => {
    const list = String((await run('list_apps', {})).content);
    expect(list).toContain('Notes');
    expect(list).not.toContain('Plan');
    expect(list).not.toContain('Chrome');
  });

  it('forgets the permission when the user pressed Stop', async () => {
    const stop = new AbortController();
    await run('read_app', { app: 'Notes' });
    // A later message, not the one the permission was given in.
    await run('read_app', { app: 'Notes' }, { ...context, signal: stop.signal });
    stop.abort();
    await run('read_app', { app: 'Notes' });
    expect(asked()).toEqual(['pc_app', 'pc_app']);
  });

  it('opens an app after asking and only takes a window that belongs to it', async () => {
    open = [];
    const original = callHelper.getMockImplementation()!;
    callHelper.mockImplementation(async (r: Record<string, unknown>) => {
      if (r.op === 'open') open = [{ ...CHROME, handle: 9 }, NOTES];
      return original(r);
    });
    const result = await run('open_app', { app: 'notes' });
    expect(result.content).toContain('Window: Plan - Notes');
    expect(asked()).toEqual(['pc_app']);
  });
});

describe('steps', () => {
  beforeEach(async () => {
    await run('read_app', { app: 'Notes' });
    approve.mockClear();
  });

  it('works freely in an allowed app', async () => {
    const result = await use({ do: 'click', id: '[1]' }, { do: 'type', id: '3', text: 'hello' });
    expect(asked()).toEqual([]);
    expect(sent).toEqual([
      { op: 'click', handle: 1, id: '1' },
      { op: 'focus', handle: 1, id: '3' },
      { op: 'typeText', handle: 1, text: 'hello' },
    ]);
    expect(result.content).toContain('1. Clicked “Bold”.');
  });

  it('finds a control by its name, and asks for the id when two share it', async () => {
    await use(
      { do: 'click', name: 'bold' },
      { do: 'type', name: 'Body', text: 'x', replace: true }
    );
    expect(sent.map((r) => [r.op, r.id])).toEqual([
      ['click', '1'],
      ['setText', '3'],
    ]);
    expect((await use({ do: 'click', name: 'Italic' })).content).toContain('There is no “Italic”');
    controls = [
      ...controls,
      control({ id: '8', role: 'ComboBox', name: 'Body', can: ['expand'] }),
      control({ id: '9' }),
    ];
    await run('read_app', { app: 'Notes' });
    expect((await use({ do: 'click', name: 'Bold' })).content).toContain('[1] Button, [9] Button');
    await use({ do: 'type', name: 'Body', text: 'y', replace: true });
    expect(sent.map((r) => r.id)).toEqual(['1', '3', '3']);
  });

  it('asks before deleting, and does not go on after a no', async () => {
    approve.mockResolvedValue(false);
    const result = await use({ do: 'click', id: '2' }, { do: 'click', id: '1' });
    expect(asked()).toEqual(['pc_app_action']);
    expect(approve.mock.calls[0]![3].code).toContain('Click “Delete note”');
    expect(sent).toEqual([]);
    expect(result.content).toContain('Step 1 of 2 was NOT done');
  });

  it('presses nothing if the button changed while the user was deciding', async () => {
    approve.mockImplementation(async () => {
      controls[1] = control({ id: '2', name: 'Delete everything' });
      return true;
    });
    expect((await use({ do: 'click', id: '2' })).content).toContain('changed');
    expect(sent).toEqual([]);
  });

  it('never types into a password box, even when the cursor is just there', async () => {
    focused = controls[3]!;
    expect((await use({ do: 'type', text: '1234' })).content).toContain('does not fill in');
    expect((await use({ do: 'type', id: '4', text: '1', replace: true })).isError).toBe(true);
    focused = null;
    expect((await use({ do: 'type', text: '1234' })).content).toContain('cannot tell where');
    expect(sent.filter((r) => r.op !== 'focus')).toEqual([]);
  });

  it('does not type at the cursor when the id makes no sense', async () => {
    expect((await use({ do: 'type', id: 'Body', text: 'hi' })).content).toContain('is not an id');
    focused = controls[1]!;
    await use({ do: 'type', text: 'a b' });
    expect(asked()).toEqual(['pc_app_action']);
  });

  it('refuses ids it did not see, and stops when another window opens', async () => {
    expect((await use({ do: 'click', id: '77' })).isError).toBe(true);
    open = [{ ...NOTES, handle: 5, title: 'Delete note?' }, NOTES];
    expect((await use({ do: 'click', id: '1' })).content).toContain('a different window');
    expect(sent).toEqual([]);
  });

  it('must look at an app before using it', async () => {
    const other = { ...NOTES, handle: 7, path: 'C:\\Apps\\Draw.exe', exe: 'Draw', about: 'Draw' };
    open = [other, NOTES];
    const result = await run('use_app', { app: 'Draw', steps: [{ do: 'click', id: '1' }] });
    expect(result.content).toContain('had not looked');
    expect(sent).toEqual([]);
  });
});

describe('apps that only show a picture', () => {
  beforeEach(async () => {
    // All that Windows knows about such an app is its frame.
    controls = [
      control({ role: 'Window', name: 'Editor' }),
      control({ role: 'MenuItem', name: 'System', can: ['expand'] }),
    ];
    const { content, metadata } = await run('read_app', { app: 'Notes' });
    expect(content).toContain('top left 640 by 400');
    expect(content).toContain('{do:"drag",x,y,x2,y2,label}');
    expect(metadata?.picture).toMatchObject({ type: 'image', data: 'aGk=' });
    approve.mockClear();
  });

  it('clicks and drags at positions in the picture, and returns the next picture', async () => {
    const result = await use(
      { do: 'click', x: 10, y: 20, label: 'Text tab' },
      { do: 'drag', x: 10, y: 20, x2: 30, y2: 40, label: 'First clip' }
    );
    expect(sent).toEqual([
      { op: 'mouse', handle: 1, kind: 'left', x: 20, y: 40 },
      { op: 'mouse', handle: 1, kind: 'drag', x: 20, y: 40, x2: 60, y2: 80 },
    ]);
    expect(asked()).toEqual([]);
    expect(result.metadata?.picture).toBeDefined();
  });

  it('refuses positions outside the window', async () => {
    for (const at of [{ x: 640, y: 1 }, { x: 1, y: 400 }, { x: -1, y: 1 }, { x: 'a', y: 1 }, {}]) {
      const { content } = await use({ do: 'click', label: 'Text tab', ...at });
      expect(content).toContain('not in the window, which is 640 by 400');
    }
    expect(sent).toEqual([]);
  });

  it('asks for risky spots and refuses payments, passwords and spots without a label', async () => {
    approve.mockResolvedValue(false);
    await use({ do: 'click', x: 1, y: 1, label: 'Export' });
    expect(asked()).toEqual(['pc_app_action']);
    for (const label of ['Buy now', 'Password', undefined]) {
      await use({ do: 'click', x: 1, y: 1, label });
    }
    expect(asked()).toHaveLength(1);
    expect(sent).toEqual([]);
  });
});

describe('rules', () => {
  const kind = (v: { kind: string }) => v.kind;

  it('blocks programs that would get around the other rules', () => {
    for (const exe of [
      'chrome',
      'WindowsTerminal',
      'python3',
      'explorer',
      'Bitwarden',
      'regedit',
    ]) {
      expect(blockedProgram(exe, 'C:\\x.exe'), exe).not.toBeNull();
    }
    expect(blockedProgram('Notes', '')).toContain('administrator');
    expect(blockedProgram('CapCut', 'C:\\CapCut.exe')).toBeNull();
    expect(blockedEntry('Uninstall CapCut', 'x')).not.toBeNull();
    expect(blockedEntry('Command Prompt', 'x')).not.toBeNull();
    expect(blockedEntry('Notepad', 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App')).toBeNull();
  });

  it('judges a button by what it says and what the dialog asks', () => {
    const click = (name: string, around: Control[] = [], app = NOTES) =>
      kind(judgeClick(control({ name }), around, app));
    expect(['Bold', 'Close', 'Two'].map((n) => click(n))).toEqual(['free', 'free', 'free']);
    for (const n of ['Save', 'Send', 'Export', "Don't save", 'Delete', '']) {
      expect(click(n), n).toBe('ask');
    }
    for (const n of ['Buy now', 'Subscribe', 'Join Pro']) expect(click(n), n).toBe('refuse');
    const question = control({ role: 'Text', name: 'a.txt exists. Replace it?', can: [] });
    expect([click('Yes'), click('Yes', [question])]).toEqual(['free', 'ask']);
  });

  it('asks before changing Windows settings and leaves security settings alone', () => {
    const settings = { ...NOTES, exe: 'SystemSettings', title: 'Settings' };
    const page = control({ role: 'ListItem', name: 'Bluetooth', can: ['select'] });
    expect(kind(judgeClick(page, [], settings))).toBe('free');
    expect(kind(judgeClick(control({ name: 'Bluetooth' }), [], settings))).toBe('ask');
    expect(kind(judgeClick(control({ name: 'Firewall' }), [], settings))).toBe('refuse');
  });

  it('knows what Enter would do', () => {
    const box = control({ role: 'Edit', name: 'Message' });
    const enter = (app: AppWindow, around = [control({})], at: Control | null = box) =>
      kind(judgeKeys('enter', at, around, app));
    expect(enter(NOTES)).toBe('free');
    expect(enter({ ...NOTES, exe: 'WhatsApp' })).toBe('ask');
    expect(enter(NOTES, [control({ name: 'Send' })])).toBe('ask');
    expect(enter(NOTES, undefined, control({ name: 'Delete' }))).toBe('ask');
    expect(enter(NOTES, undefined, null)).toBe('ask');
    // An app that shows no controls could have any dialog open.
    expect(enter(NOTES, [])).toBe('ask');
    expect(kind(judgeType(box, 'hi\n', [], { ...NOTES, exe: 'WhatsApp' }))).toBe('ask');
  });

  it('refuses secrets and shortcuts that leave the app', () => {
    const box = control({ role: 'Edit', name: 'File name' });
    expect(kind(judgeType(box, 'C:\\work\\.env', [], NOTES))).toBe('refuse');
    expect(kind(judgeType(control({ name: 'Address: Documents' }), 'cmd', [], NOTES))).toBe(
      'refuse'
    );
    expect(kind(judgeType(control({ name: 'Card number' }), '4111', [], NOTES))).toBe('refuse');
    for (const keys of ['Alt+Tab', 'Shift+Alt+Tab', 'Ctrl+Shift+Esc', 'Alt+F11']) {
      expect(kind(judgeKeys(parseKeys(keys)!.name, box, [], NOTES)), keys).toBe('refuse');
    }
    expect(kind(judgeKeys(parseKeys('ctrl+S')!.name, box, [], NOTES))).toBe('ask');
    expect(parseKeys('Win+R')).toBeNull();
    expect(parseKeys('Ctrl+Shift+K')).toEqual({ codes: [0x11, 0x10, 0x4b], name: 'ctrl+shift+k' });
  });
});
