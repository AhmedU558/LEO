// @vitest-environment happy-dom

/**
 * AboutPage smoke test.
 *
 * The page is static, so there are no data calls to exercise. What it must get
 * right is identity: it presents LEO, loads LEO's logo, links LEO's repository,
 * and credits LEO as the project LEO is built on rather than presenting
 * LEO's author as LEO's.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, hasText, render } from '../test-harness';
import { AboutPage } from './AboutPage';

vi.mock('../components/icons', async () => {
  const { createIconStubs } = await import('../test-harness');
  return createIconStubs();
});

describe('AboutPage', () => {
  afterEach(() => cleanup());

  it('presents LEO with its name, expansion and logo', () => {
    const page = render(<AboutPage />);
    expect(page.querySelector('h1')?.textContent).toBe('LEO');
    expect(hasText(page, 'Logical Execution & Orchestration')).toBe(true);
    expect(hasText(page, 'understands, plans, authorizes, executes')).toBe(true);
    const logo = page.querySelector('img');
    // The PWA icon and this page share the same asset; a stale path is a broken image.
    expect(logo?.getAttribute('src')).toBe('/leo-logo.png');
    expect(logo?.getAttribute('alt')).toBe('LEO Logo');
  });

  it("links LEO's own repository", () => {
    const page = render(<AboutPage />);
    const hrefs = [...page.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('https://github.com/AhmedU558/LEO');
  });

  it('credits the author of the project LEO started from', () => {
    const page = render(<AboutPage />);
    expect(hasText(page, 'Open-source credits')).toBe(true);
    expect(hasText(page, 'Ersin KO')).toBe(true);
    // Credited for the original project, never as LEO's creator.
    expect(hasText(page, 'Created by')).toBe(false);
    const hrefs = [...page.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('https://github.com/AhmedU558/LEO');
  });
});
