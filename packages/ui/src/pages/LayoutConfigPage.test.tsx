// @vitest-environment happy-dom

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ThemeProvider } from '../hooks/useTheme';
import { cleanup, render } from '../test-harness';
import { LayoutConfigPage } from './LayoutConfigPage';
import { SystemTabContent } from './SystemTabContent';

beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = '';
});
afterEach(cleanup);

const night = () => document.documentElement.classList.contains('leo');

describe('Appearance', () => {
  it('starts at night, and switches to light and back', () => {
    const container = render(
      <ThemeProvider>
        <LayoutConfigPage />
      </ThemeProvider>
    );
    const [leo, light, system] = [...container.querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(system!.textContent).toContain('Match Windows');
    expect(leo!.getAttribute('aria-checked')).toBe('true');

    act(() => light!.click());
    expect(night()).toBe(false);
    expect(light!.getAttribute('aria-checked')).toBe('true');
    act(() => leo!.click());
    expect(night()).toBe(true);
  });

  it('offers the same three looks on the System page', () => {
    const container = render(
      <ThemeProvider>
        <SystemTabContent
          sandboxStatus={null}
          toolDeps={null}
          systemVersion="1.0.0"
          systemUptime={60}
          isLoadingSystem={false}
          isLoadingDeps={false}
          onLoadSystemStatus={() => {}}
          onLoadToolDependencies={() => {}}
          depsByCategory={[]}
        />
      </ThemeProvider>
    );
    const button = (text: string) =>
      [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
    expect(button('Night')).toBeTruthy();
    expect(button('Match Windows')).toBeTruthy();
    act(() => button('Light').click());
    expect(night()).toBe(false);
  });
});
