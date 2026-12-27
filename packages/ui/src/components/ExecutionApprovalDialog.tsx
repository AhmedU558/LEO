/**
 * Execution Approval Dialog
 *
 * Card above the ask bar, shown when LEO needs a yes before acting. Displays the exact
 * action, a risk analysis for code, and a countdown. The user approves or rejects.
 */

import { useState, useEffect, useRef } from 'react';
import { Clock, Shield, X } from './icons';
import type { ApprovalRequest, CodeRiskAnalysis } from '../api';

const TIMEOUT_SECONDS = 120;
const FIELD_OR_BUTTON = 'input, textarea, select, button, a, [contenteditable="true"]';

interface ExecutionApprovalDialogProps {
  approval: ApprovalRequest;
  onResolve: (approved: boolean) => void;
}

const PLAIN_TITLES: Record<string, string> = {
  publish_social_post: 'Approve post',
  chrome_action: 'Approve action in Chrome',
  addon_action: 'Approve add-on action',
  pc_file: 'Approve change on your PC',
  pc_command: 'Approve command on your PC',
  pc_app: 'Let LEO use an app',
  pc_app_action: 'Approve action in an app',
  pc_helper: 'Give this job to Antigravity',
};

const RISK_COLORS: Record<string, string> = {
  safe: 'text-green-500',
  low: 'text-green-600 dark:text-green-400',
  medium: 'text-amber-500',
  high: 'text-red-500',
  critical: 'text-red-600 dark:text-red-400',
};

const RISK_BG: Record<string, string> = {
  safe: 'bg-green-500/10',
  low: 'bg-green-500/10',
  medium: 'bg-amber-500/10',
  high: 'bg-red-500/10',
  critical: 'bg-red-500/10',
};

function RiskBadge({ risk }: { risk: CodeRiskAnalysis }) {
  const color = RISK_COLORS[risk.level] ?? 'text-text-muted';
  const bg = RISK_BG[risk.level] ?? 'bg-bg-tertiary';
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${color} ${bg}`}
    >
      {risk.level.charAt(0).toUpperCase() + risk.level.slice(1)} (score: {risk.score})
    </span>
  );
}

export function ExecutionApprovalDialog({ approval, onResolve }: ExecutionApprovalDialogProps) {
  const [remaining, setRemaining] = useState(TIMEOUT_SECONDS);
  const startRef = useRef(Date.now());
  // Stable ref to latest onResolve — avoids stale closure in timer
  const onResolveRef = useRef(onResolve);
  onResolveRef.current = onResolve;

  // Countdown timer
  useEffect(() => {
    startRef.current = Date.now();
    const interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startRef.current) / 1000);
      const left = TIMEOUT_SECONDS - elapsed;
      if (left <= 0) {
        clearInterval(interval);
        onResolveRef.current(false);
      } else {
        setRemaining(left);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [approval.approvalId]);

  // Keyboard: Enter = approve, Escape = reject. Changes to the user's PC need a click:
  // they may be typing in the chat when the dialog opens.
  const needsClick = approval.category.startsWith('pc_');
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // The page stays usable around the card, so keys meant for a field or button are not an answer.
      if (e.target instanceof Element && e.target.closest(FIELD_OR_BUTTON)) return;
      if (e.key === 'Enter' && !needsClick) {
        e.preventDefault();
        onResolve(true);
      } else if (e.key === 'Escape') {
        onResolve(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onResolve, needsClick]);

  const minutes = Math.floor(remaining / 60);
  const seconds = remaining % 60;
  const timeStr = `${minutes}:${seconds.toString().padStart(2, '0')}`;
  const isUrgent = remaining <= 30;
  // Actions that are not code: `code` then holds the exact text that will be sent.
  const plainTitle = PLAIN_TITLES[approval.category];

  return (
    <div
      role="alertdialog"
      aria-label={plainTitle ?? 'Code Execution Approval'}
      className="max-h-[55dvh] overflow-y-auto rounded-2xl border border-heart/60 bg-bg-secondary shadow-card animate-[scaleIn_150ms_ease-out]"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-5 pt-4 pb-2">
        <div className="flex items-center gap-2.5">
          <span aria-hidden className="size-2.5 rounded-full bg-heart" />
          <h3 className="text-base font-semibold">{plainTitle ?? 'Code Execution Approval'}</h3>
          {!plainTitle && <span className="text-xs text-text-muted">{approval.category}</span>}
        </div>
        <button
          onClick={() => onResolve(false)}
          aria-label="Reject and close"
          className="rounded-lg p-1.5 text-text-muted transition-colors hover:bg-bg-tertiary"
        >
          <X className="size-4" />
        </button>
      </div>

      {/* Description */}
      <div className="px-5 pb-3">
        <p className="text-sm whitespace-pre-line break-words text-text-secondary dark:text-dark-text-secondary">
          {approval.description}
        </p>
      </div>

      {/* Code Preview */}
      {approval.code && plainTitle && (
        <div className="mx-5 mb-3 rounded-lg border border-border dark:border-dark-border bg-bg-primary">
          <p
            className={`p-3 text-text-primary dark:text-dark-text-primary whitespace-pre-wrap break-words max-h-80 overflow-y-auto leading-relaxed ${needsClick ? 'text-xs font-mono' : 'text-sm'}`}
          >
            {approval.code}
          </p>
        </div>
      )}
      {approval.code && !plainTitle && (
        <div className="mx-5 mb-3 rounded-lg overflow-hidden border border-border dark:border-dark-border bg-gray-900">
          <pre className="p-3 text-xs font-mono text-gray-300 overflow-x-auto max-h-48 overflow-y-auto leading-relaxed">
            {approval.code}
          </pre>
        </div>
      )}

      {/* Risk Analysis */}
      {approval.riskAnalysis && (
        <div className="mx-5 mb-3 space-y-2">
          <div className="flex items-center gap-2">
            <Shield className="w-3.5 h-3.5 text-text-muted dark:text-dark-text-muted" />
            <span className="text-xs text-text-muted dark:text-dark-text-muted">
              Risk Analysis:
            </span>
            <RiskBadge risk={approval.riskAnalysis} />
          </div>
          {approval.riskAnalysis.factors.length > 0 && (
            <ul className="space-y-0.5 pl-5">
              {approval.riskAnalysis.factors.map((factor, idx) => (
                <li
                  key={idx}
                  className="text-xs text-text-secondary dark:text-dark-text-secondary flex items-start gap-1.5"
                >
                  <span className="mt-1 w-1.5 h-1.5 rounded-full bg-text-muted dark:bg-dark-text-muted flex-shrink-0" />
                  {factor.description}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Timer */}
      <div className="mx-5 mb-4 flex items-center gap-2">
        <Clock
          className={`w-3.5 h-3.5 ${isUrgent ? 'text-red-500 animate-pulse' : 'text-text-muted dark:text-dark-text-muted'}`}
        />
        <span
          className={`text-xs ${isUrgent ? 'text-red-500 font-medium' : 'text-text-muted dark:text-dark-text-muted'}`}
        >
          Auto-reject in {timeStr}
        </span>
      </div>

      {/* Actions */}
      <div className="px-5 pb-4 flex justify-end gap-3">
        <button
          onClick={() => onResolve(false)}
          className="px-4 py-2 text-sm font-medium rounded-lg border border-border dark:border-dark-border text-text-secondary dark:text-dark-text-secondary hover:bg-bg-secondary dark:hover:bg-dark-bg-secondary transition-colors"
        >
          Reject
        </button>
        <button
          onClick={() => onResolve(true)}
          className="rounded-lg bg-heart px-5 py-2 text-sm font-semibold text-[#2a1c00] transition-colors hover:brightness-110"
        >
          Approve
        </button>
      </div>
    </div>
  );
}
