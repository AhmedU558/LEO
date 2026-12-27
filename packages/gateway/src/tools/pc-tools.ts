/**
 * PC Tools — the user's chosen folders, and commands started in them.
 *
 *   - list_pc_folders — which folders on the PC LEO may use
 *   - run_command     — runs ONLY after the user approves that exact command
 *
 * Files in those folders use the normal file tools; see services/pc/files.ts.
 * There is deliberately no tool to add a folder: only the settings page can.
 */

import type { ToolContext, ToolDefinition } from '@ownpilot/core/tools';
import { NOT_IN_CHAT, userIsHere } from '../services/pc/ask.js';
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
  if (toolName === 'run_command') {
    const result = await runPcCommand(args, userId, context);
    return result.isError
      ? { success: false, error: String(result.content) }
      : { success: true, result: result.content };
  }
  return { success: false, error: `Unknown PC tool: ${toolName}` };
}
