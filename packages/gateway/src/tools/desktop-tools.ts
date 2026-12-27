/**
 * Desktop Tools — the user's own Windows apps.
 *
 * The user allows each app once per chat; see services/desktop/ for the rules.
 */

import type { ToolContext, ToolDefinition } from '@ownpilot/core/tools';
import { runDesktopTool } from '../services/desktop/desktop.js';
import type { ToolExecutionResult } from '../services/tool/executor.js';

const app = { type: 'string' as const, description: 'Name of the app, such as "Calculator".' };

export const DESKTOP_TOOLS: ToolDefinition[] = [
  {
    name: 'list_apps',
    brief: "List the apps open on the user's PC, or search the Start menu",
    description:
      "List the Windows apps open on the user's own PC. Pass search to find installed apps in the " +
      'Start menu.',
    category: 'PC',
    parameters: {
      type: 'object',
      properties: { search: { type: 'string', description: 'Part of an app name to look for.' } },
    },
  },
  {
    name: 'open_app',
    brief: "Open an app on the user's PC and look at it",
    description:
      "Open a Windows app on the user's own PC by its Start menu name and return what its window " +
      'shows. LEO asks the user once per app, so call this directly instead of asking in chat. ' +
      'For websites use the Chrome tools instead.',
    category: 'PC',
    parameters: { type: 'object', properties: { app }, required: ['app'] },
  },
  {
    name: 'read_app',
    brief: "Look at an app that is open on the user's PC",
    description:
      'Return the buttons, boxes and text in the front window of an open app. Each has an id in ' +
      'square brackets for use_app. Apps that draw their own controls, such as video editors, return a ' +
      'picture instead; use positions in that picture.',
    category: 'PC',
    parameters: {
      type: 'object',
      properties: {
        app,
        picture: { type: 'boolean', description: 'Also return a picture of the window.' },
      },
      required: ['app'],
    },
  },
  {
    name: 'use_app',
    brief: "Click and type in an app on the user's PC",
    description:
      'Do steps in an app, in order, then return what its window shows. Read the app first. Name ' +
      'controls exactly as it did, or use their ids. Put steps you are sure about in one call. LEO asks the user by itself before ' +
      'steps that save, delete or send.',
    category: 'PC',
    parameters: {
      type: 'object',
      properties: {
        app,
        steps: {
          type: 'array',
          description:
            'Up to 12 steps. {do:"click",name}, {do:"type",text,name?,replace?} (replace fills the box ' +
            'with only this text), {do:"keys",keys:"Ctrl+B"}, {do:"scroll",name,up?}, ' +
            '{do:"wait",seconds}. In a picture, use x and y in its pixels instead of a name, and label ' +
            'with the text or meaning of what is there: {do:"click",x,y,label,button?}, ' +
            '{do:"drag",x,y,x2,y2,label}, {do:"scroll",x,y,up?}.',
          items: {
            type: 'object',
            properties: {
              do: { type: 'string', enum: ['click', 'type', 'keys', 'scroll', 'drag', 'wait'] },
              name: { type: 'string', description: 'The name in quotes, such as "Save".' },
              id: {
                type: 'string',
                description: 'The number in square brackets, only when names repeat or are empty.',
              },
              text: { type: 'string' },
              replace: { type: 'boolean' },
              keys: { type: 'string' },
              up: { type: 'boolean' },
              seconds: { type: 'number' },
              x: { type: 'number' },
              y: { type: 'number' },
              x2: { type: 'number' },
              y2: { type: 'number' },
              label: { type: 'string' },
              button: { type: 'string', enum: ['left', 'double', 'right'] },
            },
            required: ['do'],
          },
        },
      },
      required: ['app', 'steps'],
    },
  },
];

export async function executeDesktopTool(
  toolName: string,
  args: Record<string, unknown>,
  defaultUserId = 'default',
  context?: ToolContext
): Promise<ToolExecutionResult> {
  const result = await runDesktopTool(toolName, args, context?.userId ?? defaultUserId, context);
  return result.isError
    ? { success: false, error: String(result.content) }
    : { success: true, result: result.content, metadata: result.metadata };
}
