import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NAV_DESCRIPTIONS } from './nav-descriptions';
import { ALL_NAV_ITEMS, PLACES, placeFor } from './nav-items';

const app = readFileSync(resolve(__dirname, '../App.tsx'), 'utf8');

describe('places', () => {
  it('are the five the user knows', () => {
    expect(PLACES.map((p) => p.label)).toEqual(['LEO', 'Today', 'Work', 'Connect', 'Settings']);
  });

  it('list every page once', () => {
    const pages = ALL_NAV_ITEMS.map((i) => i.to);
    expect(new Set(pages).size).toBe(pages.length);
  });

  it.each(ALL_NAV_ITEMS.filter((i) => i.to !== '/').map((i) => i.to))(
    '%s has an address and says what it is for',
    (to) => {
      expect(app).toContain(`path="${to.slice(1)}"`);
      expect(NAV_DESCRIPTIONS[to]).toBeTruthy();
    }
  );

  it.each([
    ['/', 'leo'],
    ['/history/abc', 'leo'],
    ['/today', 'today'],
    ['/tasks', 'today'],
    ['/workflows/123', 'work'],
    ['/settings/ai-models', 'connect'],
    ['/settings', 'settings'],
    ['/settings/layout', 'settings'],
    ['/nowhere', 'leo'],
  ])('%s belongs to %s', (path, place) => {
    expect(placeFor(path).id).toBe(place);
  });
});
