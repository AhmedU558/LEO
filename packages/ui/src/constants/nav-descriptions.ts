/**
 * Short descriptions for every nav item -- shown on the place pages and searched by Find.
 * Keys are route paths (matching nav-items.ts). One sentence, 10 words each max.
 */
export const NAV_DESCRIPTIONS: Record<string, string> = {
  // Main items
  '/': 'Talk or type to LEO',
  '/today': 'What is due today, in one place',
  '/learning': 'What LEO has picked up from how you use it',
  '/agentic': 'Give a job to any kind of helper and follow it',
  '/social': 'Write, schedule and publish posts',
  '/computer': 'Run a task in a browser or on this PC',
  '/voice': 'Check the microphone and voice connection',
  '/command-center': 'The earlier voice screen, with live panels',
  '/data-browser': 'Look through everything LEO has stored',
  '/event-monitor': 'Everything happening inside LEO, live',
  '/dashboard': 'Your tasks, notes and helpers at a glance',
  '/analytics': 'How much you use LEO, by day, model and helper',
  '/channels': 'Talk to LEO from WhatsApp, Telegram and others',
  '/history': 'Browse and search past conversations',

  // Personal Data
  '/tasks': 'Create, track, and complete your tasks',
  '/notes': 'Capture and organize your notes',
  '/calendar': 'View and manage calendar events',
  '/contacts': 'Store and browse your contacts',
  '/bookmarks': 'Save and organize important links',
  '/expenses': 'Track your spending and expenses',
  '/habits': 'Build and track daily habits',
  '/pomodoro': 'Focus timer with Pomodoro technique',

  // AI & Automation
  '/memories': 'Long-term facts the AI remembers about you',
  '/goals': 'Set and track personal or project goals',
  '/plans': 'Step-by-step plans LEO made for you',
  '/triggers': 'Start something on a schedule or when something happens',
  '/workflows': 'Steps that run in order, by themselves',
  '/autonomous': 'Helpers with a role that work on their own schedule',
  '/claws': 'Long jobs LEO keeps working on by itself',
  '/mission-control': 'Live view of every background job and its plan',
  '/coding-agents': 'Claude Code, Codex and Gemini working on your code',
  '/artifacts': 'Pages, charts and documents LEO made for you',
  '/canvas': 'A shared board that updates while LEO works',
  '/approvals': 'Workflow steps waiting for your yes',
  '/autonomy': 'Give LEO a goal and a budget, and let it work',

  // Tools & Extensions
  '/tools': 'Everything LEO is able to do',
  '/custom-tools': 'Tools written by you or by LEO',
  '/skills': 'Instructions that teach LEO a kind of work',
  '/plugins': 'Extras that add tools and message apps',

  // System
  '/agents': 'Versions of LEO with their own instructions and tools',
  '/wizards': 'Step-by-step help to set something up',
  '/workspaces': 'Files LEO works on, kept per chat or project',
  '/custom-data': 'Define and query your custom data types',
  '/costs': 'What the models cost, and your budget',
  '/logs': 'Every request LEO handled, for finding problems',
  '/agent-observability': 'What the team and background jobs are doing now',
  '/edge-devices': 'Sensors and devices that report to LEO',
  '/tunnel': 'Reach LEO from your phone or another network',

  // Settings
  '/settings/api-keys': 'Keys that let LEO use a provider',
  '/settings/providers': 'Companies and programs that run the models',
  '/settings/ai-models': 'Choose the model LEO uses, and its backups',
  '/settings/model-routing': 'Use different models for chat, helpers and background work',
  '/settings/security': 'Protect LEO with a password',
  '/settings/autonomy': 'How much LEO may do without asking you',
  '/settings/security-scanner': 'Look for risky tools, skills and settings',
  '/settings/action-ledger': 'A record of actions that cannot be changed',
  '/settings/tool-groups': 'Turn whole sets of tools on or off',
  '/settings/pc-folders': 'The only folders on this PC that LEO may use',
  '/settings/cli-tools': 'Programs on this PC that LEO may run',
  '/settings/coding-agents': 'Install and limit Claude Code, Codex and Gemini',
  '/settings/mcp-servers': 'Give LEO your Chrome and other tools, or use LEO in other apps',
  '/settings/connected-apps': 'Sign LEO in to Gmail, GitHub and other services',
  '/settings/workflow-tools': 'Workflows that LEO may start as a tool',
  '/settings/config-center': 'Keys and settings of the services LEO uses',
  '/settings/layout': 'Night, light, or the same as Windows',
  '/settings/system': 'Version, storage, backups and health',

  // Bottom items
  '/about': 'Version, license and credits',
  '/profile': 'What LEO knows about you',
};
