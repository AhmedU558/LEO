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
  SIDEBAR_PINNED: 'leo-sidebar-pinned', // string[] of pinned route paths (e.g. ['/', '/dashboard', '/customize'])
  NAV_GROUPS: 'leo_nav_groups', // legacy key — kept for migration compat, replaced by SIDEBAR_PINNED
  GROUP_COLLAPSE: 'leo-customize-group-state', // Record<string, boolean> — group open/closed state in CustomizePage
  LOCAL_FILES_DEVICES: 'leo-local-files-devices', // Record<string, boolean> — open/closed state for machine devices
  LOCAL_FILES_DIRS: 'leo-local-files-dirs', // Record<string, boolean> — open/closed state for bookmark directories
  HEADER_ITEMS: 'leo-header-items', // HeaderItemConfig[] — pinned items/groups in header bar
  LAYOUT_CONFIG: 'leo-layout-config', // LayoutConfig — header/sidebar display preferences
  STATS_PANEL_TAB: 'leo-stats-panel-tab', // 'stats' | 'chat' — active tab in StatsPanel
  CHAT_PROVIDER: 'leo-chat-provider', // last-selected provider ID (persists across page reloads)
  CHAT_MODEL: 'leo-chat-model', // last-selected model ID (persists across page reloads)
  CHAT_SESSION_ID: 'leo-chat-session-id', // active conversation ID (persists across page reloads)
  AUTO_COMPACT_DISABLED: 'leo-auto-compact-disabled', // '1' when the user opted out of the auto-compact banner
  VOICE_MODEL: 'leo-voice-model', // Ollama model for voice replies; '' = the gateway default
  VOICE_SPEECH_OUTPUT: 'leo-voice-speech-output', // 'local' | 'local-gradium' — Voice page speech engine
  WAKE_WORD: 'leo-wake-word', // '1' when "Hey Leo" listening is on (Command Center)
} as const;
