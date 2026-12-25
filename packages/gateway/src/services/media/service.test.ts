import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MediaService } from './service.js';
import { storageProvider } from '../storage/index.js';
import { LocalStorageProvider } from '../storage/local-provider.js';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('../../db/repositories/media.js', () => ({
  createMediaRepository: vi.fn(() => ({
    insert: vi.fn(),
    list: vi.fn(() => []),
    get: vi.fn(() => ({})),
    deleteAsset: vi.fn(),
  })),
}));

vi.mock('../storage/index.js', () => ({
  storageProvider: {
    upload: vi.fn(async (workspaceId, filename, stream) => {
      for await (const chunk of stream) {
      }
      return 'test_key';
    }),
    download: vi.fn(),
    delete: vi.fn(),
    init: vi.fn(),
  },
}));

describe('MediaService', () => {
  let service: MediaService;

  beforeEach(() => {
    service = new MediaService('user1', 'ws1');
    vi.clearAllMocks();
    process.env.APP_SECRET = 'test_secret';
    process.env.APP_URL = 'http://test.local';
  });

  it('rejects unsupported mime types', async () => {
    const stream = Readable.from(['data']);
    await expect(service.uploadMedia('test.txt', 'text/plain', stream)).rejects.toThrow(
      /Unsupported MIME type/
    );
  });

  it('uploads video and stores asset', async () => {
    const stream = Readable.from(['video_data']);
    const asset = await service.uploadMedia('video.mp4', 'video/mp4', stream);

    expect(asset.mediaType).toBe('video');
    expect(asset.mimeType).toBe('video/mp4');
    expect(asset.storageKey).toBe('test_key');
    expect(asset.status).toBe('READY');
    expect(storageProvider.upload).toHaveBeenCalled();
  });

  it('saves every byte of the file, not just its size and checksum', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'leo-media-'));
    try {
      const disk = new LocalStorageProvider(dir);
      vi.mocked(storageProvider.upload).mockImplementationOnce((...args) => disk.upload(...args));
      const file = new File([Buffer.alloc(200_000, 'leo')], 'clip.mp4', { type: 'video/mp4' });

      const asset = await service.uploadMedia(
        file.name,
        file.type,
        Readable.fromWeb(file.stream() as Parameters<typeof Readable.fromWeb>[0])
      );

      const saved = await readFile(join(dir, asset.storageKey));
      expect(saved.length).toBe(200_000);
      expect(asset.sizeBytes).toBe(200_000);
      expect(asset.checksum).toBe(createHash('sha256').update(saved).digest('hex'));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('fails when the incoming file breaks off', async () => {
    const broken = Readable.from(
      (async function* () {
        yield Buffer.from('start');
        throw new Error('connection lost');
      })()
    );
    await expect(service.uploadMedia('clip.mp4', 'video/mp4', broken)).rejects.toThrow(
      'connection lost'
    );
  });

  it('creates valid delivery URLs', () => {
    const url = service.createDeliveryUrl('asset_123', 1000);
    expect(url).toContain('http://test.local/api/v1/media/delivery/ws1/asset_123');
    expect(url).toContain('signature=');
    expect(url).toContain('expiresAt=');
  });

  it('validates authentic signatures', () => {
    const url = service.createDeliveryUrl('asset_123', 1000);
    const urlObj = new URL(url);
    const expiresAt = parseInt(urlObj.searchParams.get('expiresAt')!, 10);
    const signature = urlObj.searchParams.get('signature')!;

    const isValid = MediaService.validateDeliverySignature(
      'ws1',
      'asset_123',
      expiresAt,
      signature
    );
    expect(isValid).toBe(true);
  });

  it('rejects expired signatures', () => {
    const url = service.createDeliveryUrl('asset_123', -1000); // Already expired
    const urlObj = new URL(url);
    const expiresAt = parseInt(urlObj.searchParams.get('expiresAt')!, 10);
    const signature = urlObj.searchParams.get('signature')!;

    const isValid = MediaService.validateDeliverySignature(
      'ws1',
      'asset_123',
      expiresAt,
      signature
    );
    expect(isValid).toBe(false); // Should be false because Date.now() > expiresAt
  });

  it('rejects tampered signatures or wrong workspace isolation', () => {
    const url = service.createDeliveryUrl('asset_123', 10000);
    const urlObj = new URL(url);
    const expiresAt = parseInt(urlObj.searchParams.get('expiresAt')!, 10);
    const signature = urlObj.searchParams.get('signature')!;

    const isValid = MediaService.validateDeliverySignature(
      'ws2',
      'asset_123',
      expiresAt,
      signature
    );
    expect(isValid).toBe(false);
  });
});
