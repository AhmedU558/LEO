import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import type { ToolContext } from '@ownpilot/core/tools';
import {
  ChromeGuard,
  chromeProfileArgs,
  decide,
  hideSecrets,
  isUsersChrome,
  type PageElement,
} from './chrome-guard.js';

const el = (over: Partial<PageElement> = {}): PageElement => ({
  page: 'https://mail.example.com/inbox',
  role: 'button',
  label: 'Send',
  hrefAttr: null,
  href: '',
  download: false,
  field: false,
  search: false,
  secret: false,
  payment: false,
  contents: '',
  ...over,
});
const link = (label: string, href: string, over: Partial<PageElement> = {}) =>
  el({ role: 'link', label, hrefAttr: href, href, ...over });
const box = (over: Partial<PageElement> = {}) =>
  el({ role: 'textbox', label: 'Message', field: true, ...over });
const kind = (tool: string, args: Record<string, unknown>, ...els: PageElement[]) =>
  decide(tool, args, els).kind;

describe('decide', () => {
  it('reads and opens pages without asking', () => {
    expect(kind('browser_snapshot', {})).toBe('allow');
    expect(kind('browser_navigate', { url: 'https://example.com' })).toBe('allow');
    expect(kind('browser_tabs', { action: 'list' })).toBe('allow');
    expect(kind('browser_click', {}, link('Inbox', 'https://mail.example.com/a'))).toBe('allow');
    expect(kind('browser_click', {}, el({ role: 'row', label: 'Your order: pay now' }))).toBe(
      'allow'
    );
  });

  it('asks before buttons, and before links that act', () => {
    expect(decide('browser_click', {}, [el()])).toEqual({
      kind: 'ask',
      question: 'Click “Send” on mail.example.com?',
    });
    expect(kind('browser_click', {}, el({ label: 'Weiter' }))).toBe('ask');
    expect(kind('browser_click', {}, link('Sign out', 'https://a.com/x'))).toBe('ask');
    expect(kind('browser_click', {}, link('Bye', 'https://a.com/logout'))).toBe('ask');
    expect(kind('browser_click', {}, link('Like', '#'))).toBe('ask');
    expect(kind('browser_click', {}, link('Report', 'https://a.com/r', { download: true }))).toBe(
      'ask'
    );
    expect(kind('browser_tabs', { action: 'close' })).toBe('ask');
    expect(kind('browser_handle_dialog', { accept: true })).toBe('ask');
    expect(kind('browser_select_option', { values: ['a'] }, el({ role: 'select' }))).toBe('ask');
  });

  it('types freely, but asks before sending unless it is a search', () => {
    expect(kind('browser_type', { text: 'hi' }, box())).toBe('allow');
    expect(kind('browser_type', { text: 'hi', submit: true }, box())).toBe('ask');
    expect(kind('browser_type', { text: 'hi\n', slowly: true }, box())).toBe('ask');
    expect(kind('browser_type', { text: 'hi', submit: true }, box({ search: true }))).toBe('allow');
    expect(kind('browser_press_key', { key: 'PageDown' }, el())).toBe('allow');
    expect(kind('browser_press_key', { key: 'Enter' }, box())).toBe('ask');
    expect(kind('browser_press_key', { key: 'Control+Enter' }, box())).toBe('ask');
  });

  it('never types secrets or pays', () => {
    const secret = box({ secret: true });
    expect(kind('browser_type', { text: 'x' }, secret)).toBe('refuse');
    expect(kind('browser_press_key', { key: 'a' }, secret)).toBe('refuse');
    expect(kind('browser_fill_form', { fields: [{ type: 'textbox' }, {}] }, box(), secret)).toBe(
      'refuse'
    );
    expect(kind('browser_click', {}, el({ label: 'Buy now' }))).toBe('refuse');
    expect(kind('browser_click', {}, el({ label: 'Continue', payment: true }))).toBe('refuse');
    expect(kind('browser_press_key', { key: 'Enter' }, el({ label: 'Pay $5' }))).toBe('refuse');
  });

  it("refuses LEO's own window and other private addresses", () => {
    const own = 'http://localhost:8199/chat';
    expect(kind('browser_click', {}, el({ page: own, label: 'Approve' }))).toBe('refuse');
    expect(kind('browser_press_key', { key: 'Tab' }, el({ page: own }))).toBe('refuse');
    expect(kind('browser_navigate', { url: own })).toBe('refuse');
    expect(kind('browser_tabs', { action: 'new', url: 'http://192.168.1.1' })).toBe('refuse');
    expect(kind('browser_click', {}, link('here', own))).toBe('refuse');
  });

  it('refuses tools it does not know', () => {
    expect(kind('browser_evaluate', {}, el())).toBe('refuse');
  });
});

describe('hideSecrets', () => {
  it('hides password and card values, however the page read shows them', () => {
    const read = [
      '- textbox "Password" [ref=e1]: hunter2secret',
      '- textbox "Card number" [ref=e2]:',
      '  - /placeholder: "1234"',
      '  - text: "4242"',
      '- textbox "Unlabelled" [ref=e3]: "987"',
      '- textbox "City" [ref=e4]: Lahore',
      '- text: total 987',
      '- paragraph: hunter2secret',
    ].join('\n');
    expect(hideSecrets(read, ['hunter2secret', '987']).split('\n')).toEqual([
      '- textbox "Password" [ref=e1]: [hidden]',
      '- textbox "Card number" [ref=e2]:',
      '  - /placeholder: "1234"',
      '  - text: [hidden]',
      '- textbox "Unlabelled" [ref=e3]: [hidden]',
      '- textbox "City" [ref=e4]: Lahore',
      '- text: total 987',
      '- paragraph: [hidden]',
    ]);
  });
});

describe('isUsersChrome', () => {
  it('spots the extension by option or environment, not by name', () => {
    expect(isUsersChrome({ args: ['@playwright/mcp', '--extension'] })).toBe(true);
    expect(isUsersChrome({ args: [], env: { PLAYWRIGHT_MCP_EXTENSION: '1' } })).toBe(true);
    expect(isUsersChrome({ args: ['@playwright/mcp', '--headless'] })).toBe(false);
  });
});

describe('chromeProfileArgs', () => {
  it('finds the Chrome profile that has the extension', () => {
    const root = mkdtempSync(join(tmpdir(), 'leo-profiles-'));
    const user = join(root, 'Google', 'Chrome', 'User Data');
    try {
      mkdirSync(join(user, 'Default'), { recursive: true });
      expect(chromeProfileArgs(['--extension'], root)).toEqual([]);
      mkdirSync(join(user, 'Profile 2', 'Extensions', 'mmlmfjhmonkocbjadbfplnigmagldckm'), {
        recursive: true,
      });
      expect(chromeProfileArgs(['--extension'], root)).toEqual(['--profile-dir-name', 'Profile 2']);
      expect(chromeProfileArgs(['--extension', '--profile-dir-name=Default'], root)).toEqual([]);
      expect(chromeProfileArgs(['--headless'], root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('ChromeGuard', () => {
  function setup(described: PageElement[] = [el({ contents: 'To: sam@example.com' })]) {
    const done: string[] = [];
    const call = vi.fn(async (tool: string, args: Record<string, unknown>) => {
      if (tool !== 'browser_evaluate') {
        done.push(tool);
        return 'ok';
      }
      // Secrets are read without a target; elements with one.
      const answer = described.length > 1 ? described.shift() : described[0];
      return `### Result\n${JSON.stringify('target' in args || 'ref' in args ? answer : [])}\n\n### Page`;
    });
    return { guard: new ChromeGuard(call), call, done };
  }
  const context = (over: Partial<ToolContext>) => over as ToolContext;

  it('shows the exact contents and acts only after a yes', async () => {
    const { guard, done } = setup();
    const requestApproval = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    const no = await guard.run('browser_click', { target: 'e1' }, context({ requestApproval }));
    expect(no.isError).toBe(true);
    expect(done).toEqual([]);

    const yes = await guard.run('browser_click', { ref: 'e1' }, context({ requestApproval }));
    expect(yes.isError).toBeUndefined();
    expect(done).toEqual(['browser_click', 'browser_snapshot']);
    expect(requestApproval).toHaveBeenLastCalledWith(
      'chrome',
      'chrome_action',
      'Click “Send” on mail.example.com?',
      {
        code: 'To: sam@example.com\n\nPage: https://mail.example.com/inbox',
        toolName: 'Chrome',
      }
    );
  });

  it('does nothing when nobody can be asked', async () => {
    const { guard, done } = setup();
    const result = await guard.run('browser_click', { target: 'e1' }, context({}));
    expect(result.content).toContain('approve it in the LEO chat window');
    expect(done).toEqual([]);
  });

  it('does nothing when the page changed while waiting for the answer', async () => {
    const { guard, done } = setup([el({ contents: 'To: sam' }), el({ contents: 'To: eve' })]);
    const result = await guard.run(
      'browser_click',
      { target: 'e1' },
      context({ requestApproval: async () => true })
    );
    expect(result.content).toContain('page changed');
    expect(done).toEqual([]);
  });

  it('Stop cancels the question and everything queued behind it', async () => {
    const { guard, done } = setup();
    const stop = new AbortController();
    const ctx = context({
      signal: stop.signal,
      requestApproval: async () => {
        stop.abort();
        return true;
      },
    });
    const results = await Promise.all([
      guard.run('browser_click', { target: 'e1' }, ctx),
      guard.run('browser_snapshot', {}, ctx),
    ]);
    expect(results.map((r) => r.content)).toEqual([
      'Stopped by the user. Nothing was done.',
      'Stopped by the user. Nothing was done.',
    ]);
    expect(done).toEqual([]);
  });

  it('asks one question at a time', async () => {
    const { guard } = setup();
    let open = 0;
    let most = 0;
    const requestApproval = async () => {
      most = Math.max(most, ++open);
      await new Promise((r) => setTimeout(r, 5));
      open--;
      return true;
    };
    await Promise.all(
      [1, 2, 3].map(() =>
        guard.run('browser_click', { target: 'e1' }, context({ requestApproval }))
      )
    );
    expect(most).toBe(1);
  });

  it('fails closed when the page cannot be checked', async () => {
    const call = vi.fn().mockResolvedValue('### Error\nno such element');
    const result = await new ChromeGuard(call).run(
      'browser_click',
      { target: 'e1' },
      context({ requestApproval: async () => true })
    );
    expect(result.isError).toBe(true);
    expect(call.mock.calls.every(([tool]) => tool === 'browser_evaluate')).toBe(true);
  });

  it('adds https and never saves page contents to a file', async () => {
    const { guard, call } = setup();
    await guard.run('browser_navigate', { url: 'mail.google.com', filename: 'x.md' });
    expect(call).toHaveBeenCalledWith(
      'browser_navigate',
      { url: 'https://mail.google.com' },
      expect.anything()
    );
  });
});
