/**
 * Logging Utility — re-exports from @leo/core
 *
 * Usage:
 *   import { getLog } from '../services/log.js';
 *   const log = getLog('Chat');
 *   log.info('Processing message', { sessionId: '...' });
 */

export { getLog } from '@leo/core/services';
