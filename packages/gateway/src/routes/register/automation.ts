/**
 * Automation Domain Route Registration
 *
 * Mounts all automation-related routes: triggers, plans,
 * workflows, autonomy, and execution permissions.
 */

import type { Hono } from 'hono';
import { executionTaskRoutes } from '../execution-tasks.js';
import {
  triggersRoutes,
  plansRoutes,
  workflowRoutes,
  autonomyRoutes,
  executionPermissionsRoutes,
  pcFoldersRoutes,
  pulseRoutes,
} from '../index.js';

export function registerAutomationRoutes(app: Hono): void {
  app.route('/api/v1/execution-tasks', executionTaskRoutes);
  // Triggers routes (proactive automation)
  app.route('/api/v1/triggers', triggersRoutes);

  // Plans routes (autonomous plan execution)
  app.route('/api/v1/plans', plansRoutes);

  // Workflows (visual DAG tool pipelines)
  app.route('/api/v1/workflows', workflowRoutes);

  // Autonomy routes (risk assessment, approvals)
  app.route('/api/v1/autonomy', autonomyRoutes);

  // Execution Permissions (granular code execution security)
  app.route('/api/v1/execution-permissions', executionPermissionsRoutes);

  // Folders on the user's PC that LEO may work in
  app.route('/api/v1/pc-folders', pcFoldersRoutes);

  // Pulse Engine routes (soul + claw monitoring)
  app.route('/api/v1/pulse', pulseRoutes);
}
