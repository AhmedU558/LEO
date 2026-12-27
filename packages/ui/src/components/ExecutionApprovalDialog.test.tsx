// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { cleanup, hasText, render } from '../test-harness';
import { ExecutionApprovalDialog } from './ExecutionApprovalDialog';

const button = (root: HTMLElement, label: string) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent === label)!;

describe('ExecutionApprovalDialog', () => {
  afterEach(cleanup);

  it('shows a social post as readable text and approves it', async () => {
    const onResolve = vi.fn();
    const root = render(
      <ExecutionApprovalDialog
        approval={{
          approvalId: 'a1',
          category: 'publish_social_post',
          description: 'Publish this post publicly to the Aqvion Labs company page on linkedin?',
          code: 'Quantum is coming.\n\n#Quantum',
        }}
        onResolve={onResolve}
      />
    );

    expect(hasText(root, 'Approve post')).toBe(true);
    expect(hasText(root, 'Code Execution Approval')).toBe(false);
    expect(root.querySelector('pre')).toBeNull();
    expect(root.querySelector('p.whitespace-pre-wrap')?.textContent).toBe(
      'Quantum is coming.\n\n#Quantum'
    );

    await act(async () => button(root, 'Approve').click());
    expect(onResolve).toHaveBeenCalledWith(true);
  });

  it('keeps the code view for code execution', () => {
    const root = render(
      <ExecutionApprovalDialog
        approval={{ approvalId: 'a2', category: 'execute_shell', description: 'Run', code: 'ls' }}
        onResolve={vi.fn()}
      />
    );
    expect(hasText(root, 'Code Execution Approval')).toBe(true);
    expect(root.querySelector('pre')?.textContent).toBe('ls');
  });

  it('does not approve a command because the user pressed Enter while typing', async () => {
    const press = async (category: string) => {
      const onResolve = vi.fn();
      render(
        <ExecutionApprovalDialog
          approval={{ approvalId: category, category, description: 'Run this?', code: 'npm test' }}
          onResolve={onResolve}
        />
      );
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      });
      cleanup();
      return onResolve;
    };
    expect(await press('pc_command')).not.toHaveBeenCalled();
    expect(await press('pc_helper')).not.toHaveBeenCalled();
    expect(await press('execute_shell')).toHaveBeenCalledWith(true);
  });

  it('takes no answer from keys pressed in another field or on Reject', async () => {
    const onResolve = vi.fn();
    const root = render(
      <>
        <input />
        <ExecutionApprovalDialog
          approval={{ approvalId: 'a4', category: 'publish_social_post', description: 'Post?' }}
          onResolve={onResolve}
        />
      </>
    );
    await act(async () => {
      for (const target of [root.querySelector('input')!, button(root, 'Reject')]) {
        for (const key of ['Enter', 'Escape']) {
          target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        }
      }
    });
    expect(onResolve).not.toHaveBeenCalled();
  });

  it('shows a Chrome action as readable text', () => {
    const root = render(
      <ExecutionApprovalDialog
        approval={{
          approvalId: 'a3',
          category: 'chrome_action',
          description: 'Click “Send” on mail.google.com?',
          code: 'To: sam@example.com',
        }}
        onResolve={vi.fn()}
      />
    );
    expect(hasText(root, 'Approve action in Chrome')).toBe(true);
    expect(root.querySelector('pre')).toBeNull();
    expect(root.querySelector('p.whitespace-pre-wrap')?.textContent).toBe('To: sam@example.com');
  });
});
