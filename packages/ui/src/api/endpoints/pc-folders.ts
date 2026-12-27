/**
 * PC Folders API Endpoints — the folders on the user's PC that LEO may work in
 */

import { apiClient } from '../client';

export const pcFoldersApi = {
  list: () => apiClient.get<{ folders: string[] }>('/pc-folders'),
  add: (path: string) => apiClient.post<{ folders: string[] }>('/pc-folders', { path }),
  remove: (path: string) => apiClient.post<{ folders: string[] }>('/pc-folders/remove', { path }),
};
