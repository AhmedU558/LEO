/**
 * Web Chat Channel Plugin
 *
 * Provides an embeddable web chat widget for websites.
 * Messages flow through WebSocket events via the existing wsGateway.
 */

import { createChannelPlugin } from '@leo/core/channels';
import type { PluginCapability, PluginPermission } from '@leo/core/plugins';
import { WebChatChannelAPI } from './webchat-api.js';

export function buildWebChatChannelPlugin() {
  return createChannelPlugin()
    .meta({
      id: 'channel.webchat',
      name: 'Web Chat',
      version: '1.0.0',
      description: 'Embeddable web chat widget for websites and the LEO dashboard',
      author: { name: 'LEO' },
      capabilities: ['events'] as PluginCapability[],
      permissions: [] as PluginPermission[],
      icon: '💬',
    })
    .platform('webchat')
    .channelApi((_config) => new WebChatChannelAPI(_config))
    .build();
}
