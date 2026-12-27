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
          { to: '/agents', icon: Bot, label: 'Agent Presets' },
          { to: '/autonomous', icon: Bot, label: 'Soul & Crew Hub' },
          { to: '/claws', icon: Zap, label: 'Claw Runners' },
          { to: '/coding-agents', icon: Terminal, label: 'Code Runners (CLI)' },
          { to: '/agentic', icon: Brain, label: 'Agentic Center' },
          { to: '/mission-control', icon: Activity, label: 'Mission Control' },
        ],
      },
      {
        label: 'Automate',
        items: [
          { to: '/workflows', icon: GitBranch, label: 'Workflows' },
          { to: '/triggers', icon: Zap, label: 'Triggers' },
          { to: '/plans', icon: ListChecks, label: 'Plans' },
          { to: '/approvals', icon: ShieldCheck, label: 'Approvals' },
          { to: '/autonomy', icon: Shield, label: 'Autonomy' },
        ],
      },
      {
        label: 'Make',
        items: [
          { to: '/social', icon: Share2, label: 'Social' },
          { to: '/artifacts', icon: LayoutTemplate, label: 'Artifacts' },
          { to: '/canvas', icon: LayoutTemplate, label: 'Live Canvas' },
          { to: '/workspaces', icon: HardDrive, label: 'Workspaces' },
        ],
      },
      {
        label: 'Watch',
        items: [
          { to: '/dashboard', icon: LayoutDashboard, label: 'Overview' },
          { to: '/analytics', icon: Activity, label: 'Analytics' },
          { to: '/costs', icon: DollarSign, label: 'Costs' },
          { to: '/logs', icon: Activity, label: 'Logs' },
          { to: '/agent-observability', icon: Activity, label: 'Live Runtime' },
          { to: '/event-monitor', icon: Activity, label: 'Events' },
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
          { to: '/settings/ai-models', icon: Cpu, label: 'AI Models' },
          { to: '/settings/providers', icon: Server, label: 'Providers' },
          { to: '/settings/api-keys', icon: Key, label: 'API Keys' },
          { to: '/settings/model-routing', icon: Sparkles, label: 'Model Routing' },
        ],
      },
      {
        label: 'This PC',
        items: [
          { to: '/settings/pc-folders', icon: FolderOpen, label: 'PC Folders' },
          { to: '/computer', icon: Terminal, label: 'Computer control' },
          { to: '/settings/cli-tools', icon: Code, label: 'CLI Tools' },
          { to: '/settings/coding-agents', icon: Terminal, label: 'Coding Agents' },
          { to: '/edge-devices', icon: Wifi, label: 'Edge Devices' },
        ],
      },
      {
        label: 'Chrome and apps',
        items: [
          { to: '/settings/mcp-servers', icon: Zap, label: 'MCP Servers' },
          { to: '/settings/connected-apps', icon: Link, label: 'Connected Apps' },
        ],
      },
      {
        label: 'Messages and voice',
        items: [
          { to: '/channels', icon: Send, label: 'Channels' },
          { to: '/voice', icon: Mic, label: 'Voice test' },
          { to: '/command-center', icon: Mic, label: 'Command Center' },
          { to: '/tunnel', icon: Wifi, label: 'Tunnel' },
        ],
      },
      {
        label: 'Tools',
        items: [
          { to: '/tools', icon: Wrench, label: 'Tools' },
          { to: '/custom-tools', icon: Code, label: 'Custom Tools' },
          { to: '/skills', icon: BookOpen, label: 'Skills Hub' },
          { to: '/plugins', icon: Puzzle, label: 'Plugins' },
          { to: '/settings/tool-groups', icon: Wrench, label: 'Tool Groups' },
          { to: '/settings/workflow-tools', icon: GitBranch, label: 'Workflow Tools' },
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
          { to: '/settings/layout', icon: LayoutDashboard, label: 'Appearance' },
          { to: '/about', icon: Info, label: 'About' },
        ],
      },
      {
        label: 'Safety',
        items: [
          { to: '/settings/security', icon: Lock, label: 'Auth & Password' },
          { to: '/settings/security-scanner', icon: Shield, label: 'Security Scanner' },
          { to: '/settings/action-ledger', icon: Activity, label: 'Action Ledger' },
        ],
      },
      {
        label: 'System',
        items: [
          { to: '/settings/system', icon: Container, label: 'System' },
          { to: '/settings/config-center', icon: Globe, label: 'Config Center' },
          { to: '/wizards', icon: Sparkles, label: 'Wizards' },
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
