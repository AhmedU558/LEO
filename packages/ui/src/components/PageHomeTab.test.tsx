// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { PageHomeTab } from './PageHomeTab';
import { Zap, CheckCircle2 } from './icons';

let root: Root | null = null;

function render(element: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  act(() => {
    root = createRoot(container);
    flushSync(() => root?.render(element));
  });
  return container;
}

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const defaultProps = {
  title: 'Welcome',
  subtitle: 'Get started with this feature',
  cta: { label: 'Get Started', icon: Zap, onClick: vi.fn() },
  features: [
    {
      icon: Zap,
      title: 'Fast',
      description: 'Lightning fast processing',
    },
    {
      icon: CheckCircle2,
      title: 'Reliable',
      description: 'Always works',
    },
  ],
  steps: [
    { title: 'Install', detail: 'Run npm install' },
    { title: 'Configure', detail: 'Set up your config' },
  ],
};

describe('PageHomeTab', () => {
  it('explains the page and leads back to it', () => {
    const onClick = vi.fn();
    const container = render(
      <PageHomeTab {...defaultProps} cta={{ label: 'Open it', icon: Zap, onClick }} />
    );
    for (const text of ['Welcome', 'What you can do', 'Fast', 'To start', 'Run npm install']) {
      expect(container.textContent).toContain(text);
    }
    act(() => container.querySelector('button')!.click());
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('renders quick actions when provided', () => {
    const onClick = vi.fn();
    const container = render(
      <PageHomeTab
        {...defaultProps}
        quickActions={[
          { icon: Zap, label: 'Action 1', description: 'First action', onClick },
          { icon: Zap, label: 'Action 2', description: 'Second action', onClick },
        ]}
      />
    );

    expect(container.textContent).toContain('Action 1');
    expect(container.textContent).toContain('Action 2');
  });

  it('calls quick action onClick when clicked', () => {
    const onClick = vi.fn();
    const container = render(
      <PageHomeTab
        {...defaultProps}
        quickActions={[{ icon: Zap, label: 'Run', description: 'Run now', onClick }]}
      />
    );

    const btn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Run')
    );
    act(() => btn!.click());
    expect(onClick).toHaveBeenCalled();
  });

  it('renders info box when provided', () => {
    const container = render(
      <PageHomeTab
        {...defaultProps}
        infoBox={{
          icon: Zap,
          title: 'Info Title',
          description: 'Info description text',
        }}
      />
    );

    expect(container.textContent).toContain('Info Title');
    expect(container.textContent).toContain('Info description text');
  });

  it('renders children when provided', () => {
    const container = render(
      <PageHomeTab {...defaultProps}>
        <div data-testid="custom-child">Custom content</div>
      </PageHomeTab>
    );

    expect(container.querySelector('[data-testid="custom-child"]')).toBeDefined();
    expect(container.textContent).toContain('Custom content');
  });

  it('handles empty features array', () => {
    const container = render(<PageHomeTab {...defaultProps} features={[]} />);

    expect(container.textContent).not.toContain('What you can do');
  });

  it('handles empty steps array', () => {
    const container = render(<PageHomeTab {...defaultProps} steps={[]} />);

    expect(container.textContent).not.toContain('To start');
  });
});
