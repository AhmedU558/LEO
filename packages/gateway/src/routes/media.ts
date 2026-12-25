import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getUserId, getWorkspaceId, apiResponse, apiError, ERROR_CODES } from './helpers.js';
import { MediaService } from '../services/media/service.js';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import {
  DEFAULT_BODY_LIMIT_BYTES,
  HTTP_PAYLOAD_TOO_LARGE,
  MAX_MEDIA_BYTES,
} from '../config/defaults.js';

export const mediaRoutes = new Hono();

// The app-wide limit skips this route (see app.ts). The extra covers the multipart wrapping.
const uploadLimit = bodyLimit({
  maxSize: MAX_MEDIA_BYTES + DEFAULT_BODY_LIMIT_BYTES,
  onError: (c) =>
    apiError(
      c,
      { code: 'PAYLOAD_TOO_LARGE', message: 'Files can be up to 500 MB' },
      HTTP_PAYLOAD_TOO_LARGE
    ),
});

// ponytail: the multipart parser holds the whole file in memory; stream the raw body if
// uploads near the limit become common.
mediaRoutes.post('/upload', uploadLimit, async (c) => {
  const service = new MediaService(getUserId(c), getWorkspaceId(c));

  // Extract file from multipart
  const body = await c.req.parseBody();
  const file = body['file'] as File | undefined;
  if (!file)
    return apiError(c, { code: ERROR_CODES.INVALID_INPUT, message: 'No file provided' }, 400);

  try {
    const stream = Readable.fromWeb(file.stream() as ReadableStream);
    const asset = await service.uploadMedia(file.name, file.type, stream);
    return apiResponse(c, asset);
  } catch (err: unknown) {
    return apiError(c, { code: ERROR_CODES.INTERNAL_ERROR, message: (err as Error).message }, 500);
  }
});

mediaRoutes.get('/', async (c) => {
  const service = new MediaService(getUserId(c), getWorkspaceId(c));
  const assets = await service.listMedia();
  return apiResponse(c, { assets });
});

mediaRoutes.get('/:id', async (c) => {
  const service = new MediaService(getUserId(c), getWorkspaceId(c));
  const asset = await service.getMedia(c.req.param('id'));
  if (!asset) return apiError(c, { code: ERROR_CODES.NOT_FOUND, message: 'Not found' }, 404);
  return apiResponse(c, asset);
});

mediaRoutes.delete('/:id', async (c) => {
  const service = new MediaService(getUserId(c), getWorkspaceId(c));
  try {
    await service.deleteMedia(c.req.param('id'));
    return apiResponse(c, { success: true });
  } catch (err: unknown) {
    return apiError(c, { code: ERROR_CODES.INTERNAL_ERROR, message: (err as Error).message }, 500);
  }
});
