/**
 * Centralized localStorage key registry.
 * Prevents typos and makes it easy to find all persisted state.
 */
export const STORAGE_KEYS = {
  THEME: 'theme',
  SETUP_COMPLETE: 'leo-setup-complete',
  BRIEFING_MODEL: 'briefing-model-preference',
  DESKTOP_NOTIFICATIONS: 'leo-desktop-notifications',
  DEBUG_DRAWER: 'leo-debug-drawer',
  MINI_CHAT_OPEN: 'leo-mini-chat-open',
  STATS_PANEL_TAB: 'leo-stats-panel-tab', // 'stats' | 'chat' — active tab in StatsPanel
  CHAT_PROVIDER: 'leo-chat-provider', // last-selected provider ID (persists across page reloads)
  CHAT_MODEL: 'leo-chat-model', // last-selected model ID (persists across page reloads)
  CHAT_SESSION_ID: 'leo-chat-session-id', // active conversation ID (persists across page reloads)
  AUTO_COMPACT_DISABLED: 'leo-auto-compact-disabled', // '1' when the user opted out of the auto-compact banner
  VOICE_MODEL: 'leo-voice-model', // Ollama model for voice replies; '' = the gateway default
  VOICE_SPEECH_OUTPUT: 'leo-voice-speech-output', // 'local' | 'local-gradium' — Voice page speech engine
  WAKE_WORD: 'leo-wake-word', // '1' when "Hey Leo" listening is on
  SPEAK_REPLIES: 'leo-speak-replies', // '0' when LEO should not read replies aloud
  CHAT_LIST_OPEN: 'leo-chat-list-open', // '1' when past chats stay open beside the conversation
} as const;
