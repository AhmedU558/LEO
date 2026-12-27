import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolContext } from '@leo/core/tools';

const saved = new Map<string, unknown>();
vi.mock('../../db/repositories/settings/index.js', () => ({
  settingsRepo: {
    get: (key: string) => saved.get(key) ?? null,
    set: async (key: string, value: unknown) => void saved.set(key, value),
  },
}));
vi.mock('../../paths/index.js', () => ({
  getDataPaths: () => ({ root: path.join(os.homedir(), 'leo-data-for-tests') }),
}));
vi.mock('@leo/core/services', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getExtensionService: () => ({
    getSystemPromptSectionsForIds: ([id]: string[]) => (id === 'blog' ? ['Write plainly.'] : []),
  }),
}));

// A small script stands in for Google's program, so no test uses the user's plan.
let script = '';
vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>();
  return {
    ...real,
    execFile: (file: string, args: string[], ...rest: never[]) =>
      file === 'taskkill'
        ? real.execFile(file, args, ...rest)
        : real.execFile(process.execPath, ['-e', script, '--', ...args], ...rest),
  };
});

const { asChatWindow } = await import('./ask.js');
const { addPcFolder } = await import('./folders.js');
const { askAntigravity } = await import('./antigravity.js');

const USER = 'user-1';
const ID = 'eda9c345-335a-4dc5-ae63-2c246b623afb';
/** Answers with what it was given, the way the real program prints it. */
const ECHO = `console.log(JSON.stringify({ conversation_id: '${ID}', status: 'SUCCESS',
  response: JSON.stringify({ args: process.argv.slice(1), cwd: process.cwd(), env: [process.env.OPENAI_API_KEY, process.env.PORT, process.env.CLAUDECODE] }) }))`;
let base: string;
let folder: string;
let approve: ReturnType<typeof vi.fn>;
let context: ToolContext;

const give = (args: Record<string, unknown>, ctx: ToolContext = context) =>
  askAntigravity({ task: 'Write a post', ...args }, USER, ctx);
const seen = (content: unknown) => {
  const { answer, conversationId } = JSON.parse(String(content));
  return { ...JSON.parse(answer), conversationId };
};

beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(os.homedir(), 'leo-agy-test-')));
  folder = path.join(base, 'Site');
  await fs.mkdir(folder);
  saved.clear();
  await addPcFolder(USER, folder);
  script = ECHO;
  approve = vi.fn().mockResolvedValue(true);
  context = {
    callId: 'c',
    conversationId: 'v',
    userId: USER,
    requestApproval: asChatWindow(approve as never),
  };
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(base, { recursive: true, force: true });
});

describe('askAntigravity', () => {
  it('shows the job, then runs it in the folder without skipping permissions', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'leo-key');
    vi.stubEnv('PORT', '8199');
    vi.stubEnv('CLAUDECODE', '1');
    const result = await give({ folder, skill: 'blog', model: 'claude-opus-5-5-high' });
    const [, action, question, details] = approve.mock.calls[0]!;
    expect(action).toBe('pc_helper');
    expect(question).toContain(folder);
    expect(details.code).toBe('Write a post\n\nSkill: blog\n\nModel: claude-opus-5-5-high');

    const { args, cwd, env, conversationId } = seen(result.content);
    expect(cwd).toBe(folder);
    expect(args[1]).toContain('Write plainly.');
    expect(args[1]).toContain('Write a post');
    expect(args.join(' ')).toContain(`--add-dir ${folder}`);
    expect(args.join(' ')).toContain('--mode accept-edits');
    expect(args.join(' ')).toContain('--model claude-opus-5-5-high');
    expect(args).not.toContain('--dangerously-skip-permissions');
    expect(env).toEqual([null, null, null]);
    expect(conversationId).toBe(ID);
  });

  it('stays out of the chosen folders when none is given, and can continue a job', async () => {
    const { args, cwd } = seen((await give({ conversationId: ID })).content);
    expect(approve.mock.calls[0]![2]).not.toContain(folder);
    expect(cwd).not.toContain(folder);
    expect(args.join(' ')).toContain(`--conversation ${ID}`);
  });

  it('starts nothing without a yes from the chat window', async () => {
    script = `require('fs').writeFileSync('made.txt', 'x')`;
    approve.mockResolvedValue(false);
    expect((await give({ folder })).content).toContain('did not approve');
    const background = { ...context, requestApproval: vi.fn().mockResolvedValue(true) };
    expect((await give({ folder }, background)).content).toContain('chat window');
    expect(await fs.readdir(folder)).toEqual([]);
  });

  it('refuses without asking: bad input, or a folder the user did not choose', async () => {
    const bad = [
      { task: ' ' },
      { task: 'x'.repeat(13_000) },
      { task: 'a\u202Eb' },
      { model: '--dangerously-skip-permissions' },
      { conversationId: 'latest' },
      { skill: 'missing' },
      { folder: base },
    ];
    for (const args of bad) expect((await give(args)).isError, JSON.stringify(args)).toBe(true);
    expect(approve).not.toHaveBeenCalled();
  });

  it('says why a job failed', async () => {
    script = `console.log('{"status":"ERROR","error":"Limit reached"}'); process.exit(1)`;
    expect(await give({})).toEqual({
      content: 'Antigravity could not finish: Limit reached',
      isError: true,
    });
    script = `console.error('Not signed in'); process.exit(1)`;
    expect((await give({})).content).toContain('Not signed in');
    script = `console.error('re-run with --dangerously-skip-permissions'); console.log(JSON.stringify({
      conversation_id: '${ID}', status: 'SUCCESS', response: '', denied_actions: [{ action: 'command' }] }))`;
    const refused = await give({});
    expect(refused.isError).toBe(true);
    expect(refused.content).toContain(`(command)`);
    expect(refused.content).toContain(ID);
    expect(refused.content).not.toContain('dangerously');
  });

  it('Stop ends the job', async () => {
    script = `require('fs').writeFileSync('started.txt', ''); setInterval(() => {}, 1000)`;
    const stop = new AbortController();
    const running = give({ folder }, { ...context, signal: stop.signal });
    await vi.waitFor(() => fs.access(path.join(folder, 'started.txt')), { timeout: 10_000 });
    stop.abort();
    expect((await running).content).toContain('Stopped by the user');
  }, 20_000);
});
