/**
 * Which autonomous helpers (claws) need the user, and why. Used by "Needs you",
 * the rail's badge and Mission Control.
 */
import type { ClawConfig } from '../api';

// Mirrors backend thresholds — kept hardcoded in the small set of UI files
// that need them rather than piped through the DTO. If the backend
// constants move, search for these.
const REFLECT_THRESHOLD = 2;
const STALL_THRESHOLD = 5;

type AttentionReason = 'escalation' | 'reflection' | 'stalled' | 'failed';

interface AttentionBreakdown {
  escalation: number;
  reflection: number;
  stalled: number;
  failed: number;
  total: number;
}

interface AttentionEntry {
  claw: ClawConfig;
  reason: AttentionReason;
  /** Short context for the row ("3 consecutive errors", "7 cycles stuck"). */
  detail: string;
}

/**
 * Pure breakdown of a claw list into the four attention dimensions. Exported
 * for unit tests — the component itself just wraps this with fetch + WS
 * subscribe + render.
 */
export function summarizeFleetAttention(claws: ClawConfig[]): AttentionBreakdown {
  let escalation = 0;
  let reflection = 0;
  let stalled = 0;
  let failed = 0;
  for (const c of claws) {
    if (!c.session) continue;
    const sess = c.session;
    if (sess.state === 'escalation_pending') {
      escalation += 1;
      continue;
    }
    if ((sess.consecutiveErrors ?? 0) >= REFLECT_THRESHOLD) {
      reflection += 1;
      continue;
    }
    if (sess.state === 'failed') {
      failed += 1;
      continue;
    }
    const focus = sess.tasks?.find((t) => t.status === 'in_progress');
    if (focus && (focus.cyclesInProgress ?? 0) >= STALL_THRESHOLD) {
      stalled += 1;
    }
  }
  return {
    escalation,
    reflection,
    stalled,
    failed,
    total: escalation + reflection + stalled + failed,
  };
}

/**
 * Classify each claw in the list to its attention reason (if any), preserving
 * the same priority order as summarizeFleetAttention so the dropdown ordering
 * matches the header count semantics. Exported for tests.
 */
export function listFleetAttention(claws: ClawConfig[]): AttentionEntry[] {
  const out: AttentionEntry[] = [];
  for (const c of claws) {
    if (!c.session) continue;
    const sess = c.session;
    if (sess.state === 'escalation_pending') {
      out.push({
        claw: c,
        reason: 'escalation',
        detail: sess.pendingEscalation?.reason
          ? sess.pendingEscalation.reason.slice(0, 60)
          : 'awaiting decision',
      });
      continue;
    }
    if ((sess.consecutiveErrors ?? 0) >= REFLECT_THRESHOLD) {
      out.push({
        claw: c,
        reason: 'reflection',
        detail: `${sess.consecutiveErrors} consecutive errors`,
      });
      continue;
    }
    if (sess.state === 'failed') {
      out.push({
        claw: c,
        reason: 'failed',
        detail: sess.lastCycleError ? sess.lastCycleError.slice(0, 60) : 'terminal failure',
      });
      continue;
    }
    const focus = sess.tasks?.find((t) => t.status === 'in_progress');
    if (focus && (focus.cyclesInProgress ?? 0) >= STALL_THRESHOLD) {
      out.push({
        claw: c,
        reason: 'stalled',
        detail: `${focus.cyclesInProgress}c on "${focus.title.slice(0, 32)}"`,
      });
    }
  }
  // Priority order: escalation > reflection > stalled > failed.
  const rank: Record<AttentionReason, number> = {
    escalation: 0,
    reflection: 1,
    stalled: 2,
    failed: 3,
  };
  return out.sort((a, b) => rank[a.reason] - rank[b.reason]);
}
