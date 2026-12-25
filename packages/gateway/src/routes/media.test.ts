import type { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';

const uploadMedia = vi.fn();
vi.mock('../services/media/service.js', () => ({
  MediaService: vi.fn(function () {
    return { uploadMedia };
  }),
}));

const { mediaRoutes } = await import('./media.js');

describe('media upload', () => {
  it('hands a file larger than the 1 MB API limit to storage intact', async () => {
    let size = 0;
    uploadMedia.mockImplementation(async (filename: string, type: string, stream: Readable) => {
      for await (const chunk of stream) size += (chunk as Uint8Array).length;
      return { id: 'm-1', filename, type };
    });
    const form = new FormData();
    form.append('file', new File([new Uint8Array(3_000_000)], 'clip.mp4', { type: 'video/mp4' }));

    const res = await mediaRoutes.request('/upload', { method: 'POST', body: form });
    expect((await res.json()).data).toEqual({ id: 'm-1', filename: 'clip.mp4', type: 'video/mp4' });
    expect(size).toBe(3_000_000);
  });

  it('refuses a file over 500 MB from its declared size', async () => {
    uploadMedia.mockClear();
    const res = await mediaRoutes.request('/upload', {
      method: 'POST',
      headers: { 'Content-Length': String(600 * 1024 * 1024) },
      body: 'x',
    });
    expect(res.status).toBe(413);
    expect((await res.json()).error.message).toBe('Files can be up to 500 MB');
    expect(uploadMedia).not.toHaveBeenCalled();
  });
});
