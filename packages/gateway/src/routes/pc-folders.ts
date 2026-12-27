/**
 * PC Folders Routes — which folders on the user's PC LEO may work in.
 */

import { Hono } from 'hono';
import { addPcFolder, listPcFolders, removePcFolder } from '../services/pc/folders.js';
import { apiError, apiResponse, ERROR_CODES, getErrorMessage, getUserId } from './helpers.js';

export const pcFoldersRoutes = new Hono();

pcFoldersRoutes.get('/', (c) => apiResponse(c, { folders: listPcFolders(getUserId(c)) }));

pcFoldersRoutes.post('/', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { path?: unknown } | null;
  if (typeof body?.path !== 'string' || !body.path.trim()) {
    return apiError(
      c,
      { code: ERROR_CODES.VALIDATION_ERROR, message: 'Enter the full path of a folder.' },
      400
    );
  }
  try {
    return apiResponse(c, { folders: await addPcFolder(getUserId(c), body.path) }, 201);
  } catch (err) {
    return apiError(c, { code: ERROR_CODES.VALIDATION_ERROR, message: getErrorMessage(err) }, 400);
  }
});

pcFoldersRoutes.post('/remove', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { path?: unknown } | null;
  if (typeof body?.path !== 'string') {
    return apiError(
      c,
      { code: ERROR_CODES.VALIDATION_ERROR, message: 'Say which folder to remove.' },
      400
    );
  }
  return apiResponse(c, { folders: await removePcFolder(getUserId(c), body.path) });
});
