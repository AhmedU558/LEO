import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolContext } from '@ownpilot/core/tools';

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

const { FILE_SYSTEM_TOOLS } = await import('@ownpilot/core/tools');
const { asChatWindow, showHidden } = await import('./ask.js');
const { addPcFolder, isSecretPath, removePcFolder, withPcFoldersPrompt } =
  await import('./folders.js');
const { describeChange, withPcFolders } = await import('./files.js');
const { commandProblem, namesSecretFile, runPcCommand } = await import('./command.js');

const isWindows = process.platform === 'win32';
const USER = 'user-1';
let base: string;
let folder: string;
let outside: string;
let approve: ReturnType<typeof vi.fn>;
let context: ToolContext;

const run = (tool: string, args: Record<string, unknown>, ctx: ToolContext = context) => {
  const original = FILE_SYSTEM_TOOLS.find((t) => t.definition.name === tool)!.executor;
  return withPcFolders(tool, original, USER)(args, ctx);
};
const file = (name: string) => path.join(folder, name);
const read = (name: string) => fs.readFile(file(name), 'utf-8');
const shown = () => (approve.mock.calls.at(-1)![3] as { code: string }).code;

beforeEach(async () => {
  // Beside the package, not in the temp folder: program data folders are refused on purpose.
  base = await fs.realpath(await fs.mkdtemp(path.join(os.homedir(), 'leo-pc-test-')));
  folder = path.join(base, 'Invoices');
  outside = path.join(base, 'Private');
  await fs.mkdir(folder);
  await fs.mkdir(outside);
  await fs.writeFile(file('a.txt'), 'one\ntwo\nthree\n');
  await fs.writeFile(path.join(outside, 'diary.txt'), 'private words');
  saved.clear();
  await addPcFolder(USER, folder);
  approve = vi.fn().mockResolvedValue(true);
  context = {
    callId: 'c',
    conversationId: 'v',
    userId: USER,
    requestApproval: asChatWindow(approve as never),
  };
});
afterEach(() => fs.rm(base, { recursive: true, force: true }));

describe('choosing folders', () => {
  it('refuses drives, system and program folders, and folders that contain them', async () => {
    const refused = [path.parse(base).root, os.homedir(), process.cwd()];
    if (isWindows) refused.push(process.env.SystemRoot!, process.env.APPDATA!);
    for (const bad of refused) await expect(addPcFolder(USER, bad)).rejects.toThrow();
    await expect(addPcFolder(USER, 'Documents')).rejects.toThrow('full path');
    await expect(addPcFolder(USER, file('missing'))).rejects.toThrow('does not exist');
  });

  it('accepts a quoted path, keeps users apart, and forgets a removed folder', async () => {
    expect(await addPcFolder(USER, `"${outside}"`)).toEqual([folder, outside]);
    expect(await removePcFolder(USER, folder)).toEqual([outside]);
    expect((await run('read_file', { path: file('a.txt') })).isError).toBe(true);
    const stranger = { ...context, userId: 'someone-else' };
    expect(
      (await run('read_file', { path: path.join(outside, 'diary.txt') }, stranger)).isError
    ).toBe(true);
  });

  it('keeps the list of folders in the prompt current, before the sections rebuilt later', () => {
    const start = 'You are LEO.\n\n## Code Execution\nDISABLED\n\n## Suggested Tools\n- x';
    const once = withPcFoldersPrompt(start, USER);
    expect(once).toContain(folder);
    expect(once.indexOf(folder)).toBeLessThan(once.indexOf('## Code Execution'));
    expect(withPcFoldersPrompt(once, USER)).toBe(once);
    saved.clear();
    const without = withPcFoldersPrompt(once, USER);
    expect(without).not.toContain(folder);
    expect(without).toBe(withPcFoldersPrompt(start, USER));
    // The section about apps is only there on Windows.
    expect(without.replace(/\n\n## The user's apps\n.*/, '')).toBe(start);
  });
});

describe('reading', () => {
  it('is free inside a chosen folder and refused outside it', async () => {
    expect((await run('read_file', { path: file('a.txt') })).content).toContain('two');
    expect((await run('list_directory', { path: folder })).content).toContain('a.txt');
    for (const target of [path.join(outside, 'diary.txt'), file('../Private/diary.txt')]) {
      const result = await run('read_file', { path: target });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).not.toContain('private words');
    }
    expect(approve).not.toHaveBeenCalled();
  });

  it('does not follow a link out of the folder', async () => {
    await fs.symlink(outside, file('link'), 'junction');
    expect((await run('read_file', { path: file('link/diary.txt') })).isError).toBe(true);
    expect((await run('write_file', { path: file('link/new.txt'), content: 'x' })).isError).toBe(
      true
    );
    expect(approve).not.toHaveBeenCalled();
  });

  it('works only while the user is in the chat window', async () => {
    const background = { ...context, requestApproval: vi.fn().mockResolvedValue(true) };
    expect((await run('read_file', { path: file('a.txt') }, background)).content).toContain(
      'chat window'
    );
    expect(
      (await runPcCommand({ command: 'echo hi', folder }, USER, background)).content
    ).toContain('chat window');
  });

  it('never opens password and key files, by any name for them', async () => {
    await fs.writeFile(file('.env'), 'KEY=hunter2');
    await fs.writeFile(file('server.key'), 'hunter2');
    await fs.writeFile(file('notes.txt'), 'hunter2 is not here');
    const names = ['.env', 'server.key', ...(isWindows ? ['.ENV', '.env.', '.env::$DATA'] : [])];
    for (const name of names) {
      const result = await run('read_file', { path: `${folder}${path.sep}${name}` });
      expect(result.isError, name).toBe(true);
      expect(JSON.stringify(result.content)).not.toContain('hunter2');
    }
    const found = String((await run('search_files', { path: folder, query: 'hunter2' })).content);
    expect(found).toContain('notes.txt');
    expect(found).not.toContain('server.key');
    expect(
      (await run('copy_file', { source: file('.env'), destination: file('b.txt') })).isError
    ).toBe(true);
    expect(isSecretPath('C:\\x\\.env.example')).toBe(false);
    expect(namesSecretFile('type .\\config\\.env')).toBe(true);
    expect(namesSecretFile('npm run build')).toBe(false);
  });
});

describe('changing', () => {
  it('shows the exact change and does nothing without a yes', async () => {
    approve.mockResolvedValue(false);
    const attempts: Array<[string, Record<string, unknown>]> = [
      ['write_file', { path: file('new.txt'), content: 'hello' }],
      ['write_file', { path: file('a.txt'), content: 'gone' }],
      ['edit_file', { path: file('a.txt'), oldText: 'two', newText: '2' }],
      ['delete_file', { path: file('a.txt') }],
      ['create_directory', { path: file('sub') }],
      ['copy_file', { source: file('a.txt'), destination: file('b.txt') }],
      ['move_file', { source: file('a.txt'), destination: file('b.txt') }],
    ];
    for (const [tool, args] of attempts) expect((await run(tool, args)).isError, tool).toBe(true);
    expect(approve).toHaveBeenCalledTimes(attempts.length);
    expect(await fs.readdir(folder)).toEqual(['a.txt']);
    expect(await read('a.txt')).toBe('one\ntwo\nthree\n');
  });

  it('writes, edits, appends, copies and moves once approved', async () => {
    await run('edit_file', { path: file('a.txt'), oldText: 'two', newText: '2' });
    expect(shown()).toBe(`${file('a.txt')}\n\nFrom line 2:\n- two\n+ 2`);
    expect(await read('a.txt')).toBe('one\n2\nthree\n');
    await run('write_file', { path: file('deep/new.txt'), content: 'hello' });
    expect(shown()).toContain('hello');
    await run('write_file', { path: file('deep/new.txt'), content: ' again', append: true });
    expect(await read('deep/new.txt')).toBe('hello again');
    await run('copy_file', { source: file('a.txt'), destination: file('deep') });
    await run('move_file', { source: file('a.txt'), destination: file('b.txt') });
    expect(await read('deep/a.txt')).toBe(await read('b.txt'));
    expect((await fs.readdir(folder)).sort()).toEqual(['b.txt', 'deep']);
  });

  it('does nothing if the file changed while the user was deciding', async () => {
    approve.mockImplementation(async () => {
      await fs.writeFile(file('a.txt'), 'the user saved this');
      return true;
    });
    const result = await run('write_file', { path: file('a.txt'), content: 'LEO text' });
    expect(result.isError).toBe(true);
    expect(await read('a.txt')).toBe('the user saved this');
  });

  it('never replaces a file by copying, moves files out, or touches the folder itself', async () => {
    await fs.writeFile(file('b.txt'), 'keep me');
    const copy = { source: file('a.txt'), destination: file('b.txt'), overwrite: true };
    expect((await run('copy_file', copy)).isError).toBe(true);
    expect((await run('delete_file', { path: folder, recursive: true })).isError).toBe(true);
    const own = { ...context, workspaceDir: outside };
    const out = { source: file('a.txt'), destination: 'a.txt' };
    expect((await run('move_file', out, own)).isError).toBe(true);
    expect(approve).not.toHaveBeenCalled();
    expect((await run('copy_file', out, own)).isError).toBeFalsy();
    expect(await read('b.txt')).toBe('keep me');
  });

  it('leaves files that are not plain text alone', async () => {
    await fs.writeFile(file('photo.jpg'), Buffer.from([0xff, 0xd8, 0x00, 0x01]));
    expect((await run('write_file', { path: file('photo.jpg'), content: 'x' })).content).toContain(
      'plain text'
    );
  });

  it('answers the question with a no when the user presses Stop', async () => {
    const stop = new AbortController();
    approve.mockImplementation(() => new Promise(() => stop.abort()));
    const result = await run(
      'delete_file',
      { path: file('a.txt') },
      { ...context, signal: stop.signal }
    );
    expect(result.isError).toBe(true);
    expect(await read('a.txt')).toContain('one');
  });

  it('spells out hidden characters and describes only the changed lines', () => {
    expect(showHidden('a\u202Eb')).toBe('a[U+202E]b');
    expect(describeChange('a\nb\nc', 'a\nb\nx\nc')).toBe('From line 3:\n+ x');
  });

  it.runIf(isWindows)(
    'deletes to the Recycle Bin, showing what is in a folder',
    async () => {
      await fs.mkdir(file('old'));
      await fs.writeFile(file('old/x.txt'), 'x');
      const result = await run('delete_file', { path: file('old'), recursive: true });
      expect(result.content).toContain('Recycle Bin');
      expect(shown()).toContain('x.txt');
      expect(await fs.readdir(folder)).toEqual(['a.txt']);
    },
    30_000
  );
});

describe('commands', () => {
  const command = (text: string, extra: object = {}, ctx: ToolContext = context) =>
    runPcCommand({ command: text, folder, ...extra }, USER, ctx);

  it('shows the exact command, then runs it in the folder', async () => {
    const text = isWindows ? 'Write-Output "it\'s $((Get-Location).Path)"' : 'echo "it\'s $(pwd)"';
    const result = await command(text);
    expect(approve).toHaveBeenCalledWith('pc', 'pc_command', `Run this command in ${folder}?`, {
      code: text,
    });
    const { exitCode, output } = JSON.parse(String(result.content));
    expect(exitCode).toBe(0);
    expect(output.trim()).toBe(`it's ${folder}`);
  }, 30_000);

  it('runs nothing without a yes', async () => {
    approve.mockResolvedValue(false);
    expect((await command('echo hi > made.txt')).isError).toBe(true);
    expect(await fs.readdir(folder)).toEqual(['a.txt']);
  });

  // Checked as text only: a test must never hand a dangerous command to something that runs it.
  it('recognises commands that must not run', () => {
    const bad = [
      '',
      'echo hi \u202E',
      'cat .env',
      'x'.repeat(5000),
      'Restart-Computer',
      'diskpart',
    ];
    for (const text of bad) expect(commandProblem(text), text).not.toBeNull();
    const fine = ['npm run build', 'Get-ChildItem | Sort-Object Length', 'git log > log.txt'];
    for (const text of fine) expect(commandProblem(text), text).toBeNull();
  });

  it('refuses without asking: hidden characters, or a folder the user did not choose', async () => {
    approve.mockResolvedValue(false);
    expect((await command('echo hi \u202E')).isError).toBe(true);
    expect((await command('echo hi', { folder: outside })).isError).toBe(true);
    expect(approve).not.toHaveBeenCalled();
  });

  it('warns when a command deletes for good', async () => {
    approve.mockResolvedValue(false);
    await command('Remove-Item a.txt');
    expect(approve.mock.calls[0]![2]).toContain('without the Recycle Bin');
  });

  it("does not hand over LEO's keys or its port, and reports failure", async () => {
    vi.stubEnv('OPENAI_API_KEY', 'leo-key');
    vi.stubEnv('PORT', '8199');
    const text = isWindows
      ? 'Write-Output "[$env:OPENAI_API_KEY$env:PORT]"; exit 3'
      : 'echo "[$OPENAI_API_KEY$PORT]"; exit 3';
    const result = await command(text);
    vi.unstubAllEnvs();
    expect(result.isError).toBe(true);
    expect(JSON.parse(String(result.content))).toMatchObject({ exitCode: 3 });
    expect(result.content).toContain('[]');
  }, 30_000);

  it('Stop ends the command and the programs it started', async () => {
    const stop = new AbortController();
    const child = `"${process.execPath}" -e "setInterval(()=>require('fs').appendFileSync('tick.txt','.'),100)"`;
    const running = command(
      isWindows ? `& ${child}` : child,
      {},
      {
        ...context,
        signal: stop.signal,
      }
    );
    await vi.waitFor(() => fs.access(file('tick.txt')), { timeout: 20_000, interval: 100 });
    stop.abort();
    expect((await running).content).toContain('Stopped by the user');
    await new Promise((r) => setTimeout(r, 300));
    const ticks = (await read('tick.txt')).length;
    await new Promise((r) => setTimeout(r, 500));
    expect((await read('tick.txt')).length).toBe(ticks);
  }, 40_000);
});
