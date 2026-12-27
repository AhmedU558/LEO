/**
 * PC Tools — the user's chosen folders, and commands started in them.
 *
 *   - list_pc_folders — which folders on the PC LEO may use
 *   - run_command     — runs ONLY after the user approves that exact command
 *   - ask_antigravity — gives a big job to Google Antigravity ONLY after they approve it
 *
 * Files in those folders use the normal file tools; see services/pc/files.ts.
 * There is deliberately no tool to add a folder: only the settings page can.
 */

import type { ToolContext, ToolDefinition } from '@leo/core/tools';
import { NOT_IN_CHAT, userIsHere } from '../services/pc/ask.js';
import { askAntigravity } from '../services/pc/antigravity.js';
import { runPcCommand } from '../services/pc/command.js';
import { listPcFolders } from '../services/pc/folders.js';
import type { ToolExecutionResult } from '../services/tool/executor.js';

const shell = process.platform === 'win32' ? 'Windows PowerShell' : 'sh';

export const PC_TOOLS: ToolDefinition[] = [
  {
    name: 'list_pc_folders',
    brief: "List the folders on the user's PC that LEO may use",
    description:
      "List the folders on the user's own PC that LEO may work in. Use full paths inside them with " +
      'read_file, list_directory, search_files, write_file, edit_file, copy_file, move_file, ' +
      'create_directory and delete_file. If the folder the user wants is missing, tell them to add ' +
      'it in Settings → PC Folders.',
    category: 'PC',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'run_command',
    brief: "Run a command on the user's PC after they approve it",
    description:
      `Run one ${shell} command on the user's own PC, starting in one of their chosen folders. ` +
      'The user sees the exact command and must approve it, so call this directly instead of asking ' +
      'in chat first. Keep commands short and easy to understand. It cannot answer questions the ' +
      'command asks, so pass flags such as --yes. Do not use it to read or change files when a file ' +
      'tool can do it.',
    category: 'PC',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: `The exact ${shell} command.` },
        folder: {
          type: 'string',
          description: 'Full path of the folder to start in, inside a chosen PC folder.',
        },
        timeoutSeconds: {
          type: 'number',
          description: 'End the command after this many seconds (default 60, at most 600).',
        },
      },
      required: ['command', 'folder'],
    },
  },
  {
    name: 'ask_antigravity',
    brief: 'Give a big job (a full blog, code, long research) to Antigravity on the user plan',
    description:
      "Give one big job to Google Antigravity, a stronger AI on the user's own paid plan: a full " +
      'blog post, a coding task, long research. Use it when the user asks for Antigravity, or offer ' +
      'it when a job is too big for you. Never use it for normal chat: every job takes minutes and ' +
      'uses a lot of the plan. The user sees the job and must approve it, so call this directly ' +
      'instead of asking in chat first. It knows nothing about this chat, so put everything it needs ' +
      'in `task`. It can search the web but not open pages, so read the sources yourself first and ' +
      'include the facts with their links. It can write files in `folder`, but not run commands or ' +
      'publish; do that yourself afterwards.',
    category: 'PC',
    parameters: {
      type: 'object',
      properties: {
        task: {
          type: 'string',
          description: 'The whole job: goal, facts, files to write, and how to tell it is done.',
        },
        folder: {
          type: 'string',
          description:
            'Full path of a chosen PC folder to work in. Leave out when you only want text back.',
        },
        skill: {
          type: 'string',
          description: 'Name of a LEO skill it must follow, such as company-blog.',
        },
        model: {
          type: 'string',
          description: 'Only if the user names one, such as claude-opus-5-5-high.',
        },
        conversationId: {
          type: 'string',
          description: 'From an earlier answer, to change or continue that same job.',
        },
        minutes: {
          type: 'number',
          description: 'End the job after this many minutes (default 15, at most 30).',
        },
      },
      required: ['task'],
    },
  },
];

export async function executePcTool(
  toolName: string,
  args: Record<string, unknown>,
  defaultUserId = 'default',
  context?: ToolContext
): Promise<ToolExecutionResult> {
  const userId = context?.userId ?? defaultUserId;
  if (toolName === 'list_pc_folders') {
    if (!userIsHere(context)) return { success: false, error: NOT_IN_CHAT };
    const folders = listPcFolders(userId);
    return {
      success: true,
      result: folders.length
        ? { folders }
        : { folders, note: 'None yet. The user can add one in Settings → PC Folders.' },
    };
  }
  if (toolName === 'run_command' || toolName === 'ask_antigravity') {
    const start = toolName === 'run_command' ? runPcCommand : askAntigravity;
    const result = await start(args, userId, context);
    return result.isError
      ? { success: false, error: String(result.content) }
      : { success: true, result: result.content };
  }
  return { success: false, error: `Unknown PC tool: ${toolName}` };
}
