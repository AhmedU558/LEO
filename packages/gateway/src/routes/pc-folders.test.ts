import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const folders = vi.hoisted(() => ({
  listPcFolders: vi.fn(),
  addPcFolder: vi.fn(),
  removePcFolder: vi.fn(),
}));
vi.mock('../services/pc/folders.js', () => folders);
const { pcFoldersRoutes } = await import('./pc-folders.js');

const app = new Hono();
app.use('*', async (c, next) => {
  c.set('userId' as never, 'user-1' as never);
  await next();
});
app.route('/', pcFoldersRoutes);
const post = (path: string, body: unknown) =>
  app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('PC folders routes', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists, adds and removes for the signed-in user', async () => {
    folders.listPcFolders.mockReturnValue(['C:\\A']);
    folders.addPcFolder.mockResolvedValue(['C:\\A', 'C:\\B']);
    folders.removePcFolder.mockResolvedValue(['C:\\B']);
    const listed = (await (await app.request('/')).json()) as { data: unknown };
    expect(listed.data).toEqual({ folders: ['C:\\A'] });
    expect((await post('/', { path: 'C:\\B' })).status).toBe(201);
    expect((await post('/remove', { path: 'C:\\A' })).status).toBe(200);
    expect(folders.addPcFolder).toHaveBeenCalledWith('user-1', 'C:\\B');
    expect(folders.removePcFolder).toHaveBeenCalledWith('user-1', 'C:\\A');
  });

  it('passes on why a folder was refused', async () => {
    folders.addPcFolder.mockRejectedValue(new Error('Choose a folder, not a whole drive.'));
    const res = await post('/', { path: 'C:\\' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain('not a whole drive');
    expect((await post('/', {})).status).toBe(400);
  });
});
