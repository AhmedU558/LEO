/**
 * LEO's five places and every page in them. The rail, the page lists, Find and the
 * index pages all read this, so a page listed here can be opened everywhere.
 */
import type React from 'react';
import {
  Activity,
  BookOpen,
  Bookmark,
  Bot,
  Brain,
  Calendar,
  CheckCircle2,
  Clock,
  Code,
  Container,
  Cpu,
  Database,
  DollarSign,
  FileText,
  FolderOpen,
  GitBranch,
  Globe,
  HardDrive,
  History,
  Info,
  Key,
  LayoutDashboard,
  LayoutTemplate,
  Link,
  ListChecks,
  Lock,
  Mic,
  Puzzle,
  Receipt,
  Repeat,
  Send,
  Server,
  Settings,
  Share2,
  Shield,
  ShieldCheck,
  Sparkles,
  Target,
  Terminal,
  UserCircle,
  Users,
  Wifi,
  Wrench,
  Zap,
} from '../components/icons';

export interface NavItem {
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  /** Its former or technical name, so Find still knows it. */
  aka?: string;
}

export interface PlaceGroup {
  /** Empty for pages that need no heading. */
  label: string;
  items: NavItem[];
}

export interface Place {
  id: 'leo' | 'today' | 'work' | 'connect' | 'settings';
  label: string;
  icon: NavItem['icon'];
  /** Where the place opens. */
  to: string;
  groups: PlaceGroup[];
}

export const PLACES: Place[] = [
  {
    id: 'leo',
    label: 'LEO',
    icon: Sparkles,
    to: '/',
    groups: [
      {
        label: '',
        items: [
          { to: '/', icon: Sparkles, label: 'LEO' },
          { to: '/history', icon: History, label: 'Past chats' },
          { to: '/learning', icon: Brain, label: 'Learning' },
        ],
      },
    ],
  },
  {
    id: 'today',
    label: 'Today',
    icon: Calendar,
    to: '/today',
    groups: [
      { label: '', items: [{ to: '/today', icon: Calendar, label: 'Today' }] },
      {
        label: 'Plan',
        items: [
          { to: '/tasks', icon: CheckCircle2, label: 'Tasks' },
          { to: '/calendar', icon: Calendar, label: 'Calendar' },
          { to: '/goals', icon: Target, label: 'Goals' },
          { to: '/habits', icon: Repeat, label: 'Habits' },
          { to: '/pomodoro', icon: Clock, label: 'Focus timer' },
        ],
      },
      {
        label: 'Keep',
        items: [
          { to: '/notes', icon: FileText, label: 'Notes' },
          { to: '/contacts', icon: Users, label: 'Contacts' },
          { to: '/bookmarks', icon: Bookmark, label: 'Bookmarks' },
          { to: '/expenses', icon: Receipt, label: 'Expenses' },
          { to: '/memories', icon: Brain, label: 'Memories' },
          { to: '/custom-data', icon: Database, label: 'Custom data' },
          { to: '/data-browser', icon: Database, label: 'Data browser' },
        ],
      },
    ],
  },
  {
    id: 'work',
    label: 'Work',
    icon: Zap,
    to: '/work',
    groups: [
      {
        label: 'Helpers',
        items: [
          { to: '/agents', icon: Bot, label: 'Assistants', aka: 'Agent Presets' },
          { to: '/autonomous', icon: Bot, label: 'Team', aka: 'Soul & Crew Hub' },
          { to: '/claws', icon: Zap, label: 'Background jobs', aka: 'Claw Runners' },
          {
            to: '/coding-agents',
            icon: Terminal,
            label: 'Coding helpers',
            aka: 'Code Runners CLI',
          },
          { to: '/agentic', icon: Brain, label: 'New job', aka: 'Agentic Center' },
          {
            to: '/mission-control',
            icon: Activity,
            label: 'Job monitor',
            aka: 'Mission Control claws',
          },
        ],
      },
      {
        label: 'Automate',
        items: [
          { to: '/workflows', icon: GitBranch, label: 'Workflows' },
          { to: '/triggers', icon: Zap, label: 'Triggers', aka: 'cron' },
          { to: '/plans', icon: ListChecks, label: 'Plans' },
          { to: '/approvals', icon: ShieldCheck, label: 'Approvals' },
          { to: '/autonomy', icon: Shield, label: 'Goal runner', aka: 'Advanced Autonomy' },
        ],
      },
      {
        label: 'Make',
        items: [
          { to: '/social', icon: Share2, label: 'Social posts' },
          { to: '/artifacts', icon: LayoutTemplate, label: 'Creations', aka: 'Artifacts' },
          { to: '/canvas', icon: LayoutTemplate, label: 'Canvas', aka: 'Live Canvas' },
          { to: '/workspaces', icon: HardDrive, label: 'Work folders', aka: 'Workspaces' },
        ],
      },
      {
        label: 'Watch',
        items: [
          { to: '/dashboard', icon: LayoutDashboard, label: 'Overview', aka: 'Dashboard' },
          { to: '/analytics', icon: Activity, label: 'Usage', aka: 'Analytics' },
          { to: '/costs', icon: DollarSign, label: 'Costs' },
          { to: '/logs', icon: Activity, label: 'Logs' },
          {
            to: '/agent-observability',
            icon: Activity,
            label: 'Helper activity',
            aka: 'Live Runtime Observability',
          },
          { to: '/event-monitor', icon: Activity, label: 'Events', aka: 'Event Monitor' },
        ],
      },
    ],
  },
  {
    id: 'connect',
    label: 'Connect',
    icon: Link,
    to: '/connect',
    groups: [
      {
        label: 'Models',
        items: [
          { to: '/settings/ai-models', icon: Cpu, label: 'Models', aka: 'AI Models' },
          { to: '/settings/providers', icon: Server, label: 'Providers' },
          { to: '/settings/api-keys', icon: Key, label: 'API keys' },
          {
            to: '/settings/model-routing',
            icon: Sparkles,
            label: 'Model per task',
            aka: 'Model Routing',
          },
        ],
      },
      {
        label: 'This PC',
        items: [
          { to: '/settings/pc-folders', icon: FolderOpen, label: 'PC folders' },
          { to: '/computer', icon: Terminal, label: 'Computer control' },
          {
            to: '/settings/cli-tools',
            icon: Code,
            label: 'Programs',
            aka: 'CLI Tools command line',
          },
          {
            to: '/settings/coding-agents',
            icon: Terminal,
            label: 'Coding helper setup',
            aka: 'Coding Agents',
          },
          { to: '/edge-devices', icon: Wifi, label: 'Smart devices', aka: 'Edge Devices IoT MQTT' },
        ],
      },
      {
        label: 'Chrome and apps',
        items: [
          {
            to: '/settings/mcp-servers',
            icon: Zap,
            label: 'Chrome and add-ons',
            aka: 'MCP Servers',
          },
          { to: '/settings/connected-apps', icon: Link, label: 'Connected apps', aka: 'Composio' },
        ],
      },
      {
        label: 'Messages and voice',
        items: [
          { to: '/channels', icon: Send, label: 'Message apps', aka: 'Channels' },
          { to: '/voice', icon: Mic, label: 'Voice test' },
          { to: '/command-center', icon: Mic, label: 'Voice console', aka: 'Command Center' },
          { to: '/tunnel', icon: Wifi, label: 'Outside access', aka: 'Tunnel Cloudflare ngrok' },
        ],
      },
      {
        label: 'Tools',
        items: [
          { to: '/tools', icon: Wrench, label: 'All tools' },
          { to: '/custom-tools', icon: Code, label: 'Custom tools' },
          { to: '/skills', icon: BookOpen, label: 'Skills', aka: 'Skills Hub' },
          { to: '/plugins', icon: Puzzle, label: 'Plugins' },
          { to: '/settings/tool-groups', icon: Wrench, label: 'Tool groups' },
          { to: '/settings/workflow-tools', icon: GitBranch, label: 'Workflow tools' },
        ],
      },
    ],
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: Settings,
    to: '/settings',
    groups: [
      {
        label: 'You',
        items: [
          { to: '/profile', icon: UserCircle, label: 'Profile' },
          {
            to: '/settings/layout',
            icon: LayoutDashboard,
            label: 'Appearance',
            aka: 'Theme Layout',
          },
          { to: '/about', icon: Info, label: 'About' },
        ],
      },
      {
        label: 'Safety',
        items: [
          { to: '/settings/security', icon: Lock, label: 'Password', aka: 'Auth Security' },
          {
            to: '/settings/autonomy',
            icon: ShieldCheck,
            label: 'What LEO may do',
            aka: 'Autonomy trust level',
          },
          {
            to: '/settings/security-scanner',
            icon: Shield,
            label: 'Security check',
            aka: 'Security Scanner',
          },
          {
            to: '/settings/action-ledger',
            icon: Activity,
            label: 'Action history',
            aka: 'Action Ledger audit',
          },
        ],
      },
      {
        label: 'System',
        items: [
          { to: '/settings/system', icon: Container, label: 'System' },
          {
            to: '/settings/config-center',
            icon: Globe,
            label: 'Service settings',
            aka: 'Config Center',
          },
          { to: '/wizards', icon: Sparkles, label: 'Setup guides', aka: 'Wizards' },
        ],
      },
    ],
  },
];

/** Every page, for Find. */
export const ALL_NAV_ITEMS: NavItem[] = PLACES.flatMap((p) => p.groups.flatMap((g) => g.items));

const within = (path: string, page: string) => path === page || path.startsWith(`${page}/`);

/** The place an address belongs to; the closest listed page wins. */
export function placeFor(pathname: string): Place {
  let best: { place: Place; length: number } | undefined;
  for (const place of PLACES) {
    for (const page of [place.to, ...place.groups.flatMap((g) => g.items.map((i) => i.to))]) {
      if (page !== '/' && within(pathname, page) && page.length > (best?.length ?? 0)) {
        best = { place, length: page.length };
      }
    }
  }
  return best?.place ?? PLACES[0]!;
}
