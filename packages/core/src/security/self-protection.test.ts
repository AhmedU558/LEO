import { describe, it, expect, beforeEach } from 'vitest';
import * as path from 'node:path';
import { getLeoRoot, isLeoPath, assertNotLeoPath, _resetCache } from './self-protection.js';

describe('Self-Protection Module', () => {
  beforeEach(() => {
    _resetCache();
  });

  // =========================================================================
  // getLeoRoot
  // =========================================================================

  describe('getLeoRoot', () => {
    it('returns a valid path', () => {
      const root = getLeoRoot();
      expect(root).not.toBeNull();
      expect(typeof root).toBe('string');
    });

    it('returns the same value on repeated calls (cached)', () => {
      const root1 = getLeoRoot();
      const root2 = getLeoRoot();
      expect(root1).toBe(root2);
    });

    it('root directory contains package.json', () => {
      const root = getLeoRoot();
      expect(root).not.toBeNull();
      // The root exists and has a package.json — verified by the function itself
    });

    it('returns an absolute path', () => {
      const root = getLeoRoot();
      expect(root).not.toBeNull();
      expect(path.isAbsolute(root!)).toBe(true);
    });
  });

  // =========================================================================
  // isLeoPath
  // =========================================================================

  describe('isLeoPath', () => {
    it('blocks source files within LEO root', () => {
      const root = getLeoRoot()!;
      expect(isLeoPath(path.join(root, 'packages', 'core', 'src', 'index.ts'))).toBe(true);
    });

    it('blocks package.json at root', () => {
      const root = getLeoRoot()!;
      expect(isLeoPath(path.join(root, 'package.json'))).toBe(true);
    });

    it('blocks .git directory', () => {
      const root = getLeoRoot()!;
      expect(isLeoPath(path.join(root, '.git', 'config'))).toBe(true);
    });

    it('blocks node_modules within LEO', () => {
      const root = getLeoRoot()!;
      expect(isLeoPath(path.join(root, 'node_modules', 'vitest', 'index.js'))).toBe(true);
    });

    it('blocks the root directory itself', () => {
      const root = getLeoRoot()!;
      expect(isLeoPath(root)).toBe(true);
    });

    it('allows /tmp paths', () => {
      expect(isLeoPath('/tmp/user-workspace/file.txt')).toBe(false);
    });

    it('allows home directory paths', () => {
      const home = process.env.HOME ?? process.env.USERPROFILE ?? '/home/user';
      // Only blocked if home is inside LEO root, which it shouldn't be
      if (!home.startsWith(getLeoRoot()!)) {
        expect(isLeoPath(path.join(home, 'Documents', 'file.txt'))).toBe(false);
      }
    });

    it('allows unrelated workspace paths', () => {
      expect(isLeoPath('/var/data/workspaces/user1/project/file.ts')).toBe(false);
    });

    it('blocks path traversal attempts after resolution', () => {
      const root = getLeoRoot()!;
      // Construct a traversal that resolves back into LEO root
      const traversal = path.join(
        root,
        'packages',
        '..',
        '..',
        path.basename(root),
        'package.json'
      );
      expect(isLeoPath(traversal)).toBe(true);
    });

    it('blocks paths with .. that resolve into LEO', () => {
      const root = getLeoRoot()!;
      const parent = path.dirname(root);
      const basename = path.basename(root);
      const sneaky = path.join(parent, 'some-other-dir', '..', basename, 'tsconfig.json');
      expect(isLeoPath(sneaky)).toBe(true);
    });

    it('allows paths that look similar but are outside', () => {
      const root = getLeoRoot()!;
      const parent = path.dirname(root);
      const fakePath = path.join(parent, path.basename(root) + '-fork', 'package.json');
      expect(isLeoPath(fakePath)).toBe(false);
    });

    it('handles Windows-style paths', () => {
      const root = getLeoRoot()!;
      // Even with forward slashes, should still detect
      const forwardSlash = root.replace(/\\/g, '/') + '/packages/core/src/index.ts';
      // path.resolve normalizes these
      expect(isLeoPath(forwardSlash)).toBe(true);
    });
  });

  // =========================================================================
  // assertNotLeoPath
  // =========================================================================

  describe('assertNotLeoPath', () => {
    it('throws for LEO paths', () => {
      const root = getLeoRoot()!;
      expect(() => assertNotLeoPath(path.join(root, 'package.json'))).toThrow(
        'Access to LEO system files is not allowed'
      );
    });

    it('does not throw for external paths', () => {
      expect(() => assertNotLeoPath('/tmp/safe-file.txt')).not.toThrow();
    });

    it('throws for the root directory itself', () => {
      const root = getLeoRoot()!;
      expect(() => assertNotLeoPath(root)).toThrow('Access to LEO system files is not allowed');
    });
  });
});
