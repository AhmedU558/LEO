// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { render, cleanup } from '../test-harness';
import { ThemeProvider, useTheme, type Theme } from './useTheme';

let api: ReturnType<typeof useTheme>;
function Probe() {
  api = useTheme();
  return null;
}

const mount = () =>
  render(
    <ThemeProvider>
      <Probe />
    </ThemeProvider>
  );

const classes = () => [...document.documentElement.classList].sort();

describe('useTheme', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.className = '';
  });
  afterEach(cleanup);

  it('defaults to the LEO theme when nothing is saved', () => {
    mount();
    expect(api.theme).toBe('leo');
    expect(api.resolvedTheme).toBe('leo');
    expect(classes()).toEqual(['leo']);
  });

  it('keeps an explicit saved choice', () => {
    localStorage.setItem('theme', 'light');
    mount();
    expect(api.theme).toBe('light');
    expect(classes()).toEqual([]);
  });

  it.each(['dark', 'claude', 'neon'])('uses the LEO look when the saved one is %s', (saved) => {
    localStorage.setItem('theme', saved);
    mount();
    expect(api.theme).toBe('leo');
  });

  it.each<[Theme, string[]]>([
    ['light', []],
    ['leo', ['leo']],
  ])('switching to %s applies exactly its class and persists it', (theme, expected) => {
    mount();
    act(() => api.setTheme(theme));
    expect(classes()).toEqual(expected);
    expect(localStorage.getItem('theme')).toBe(theme);
  });
});
