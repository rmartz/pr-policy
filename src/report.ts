import { AGENT_NOTE, HOLD_HEADLINE, holdNotice, holdTitle, holdsIn } from './hold.js';
import type { Finding, FindingEffect } from './policy.js';

/**
 * The overall result of one evaluation. `pending` means **held**: nothing to
 * fix, but the PR waits on a label, a sign-off or another PR. It is how a
 * library caller tells held from blocked (`failure`). It names the PR's state,
 * not GitHub's: a held verdict posts a completed, red check-run
 * (src/github/check-run.ts). The word stays because renaming it would break
 * callers.
 */
export const POLICY_OUTCOMES = ['success', 'pending', 'failure'] as const;
export type PolicyOutcome = (typeof POLICY_OUTCOMES)[number];

/** The body of the one `pr-policy` check-run. */
export interface CheckRunReport {
  outcome: PolicyOutcome;
  title: string;
  summary: string;
  findings: readonly Finding[];
}

const ICONS: Record<FindingEffect, string> = { block: '❌', hold: '⏳', info: 'ℹ️' };

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** One line per finding. The format is read outside this repo (`❌ **auto-merge**`). */
function lines(findings: readonly Finding[]): string {
  return findings
    .map((finding) => `- ${ICONS[finding.effect]} **${finding.check}**: ${finding.message}`)
    .join('\n');
}

function section(heading: string, findings: readonly Finding[]): string[] {
  return findings.length > 0 ? [`### ${heading}\n\n${lines(findings)}`] : [];
}

/** Both a block and a hold: what to fix, apart from what only waits. */
function mixedSummary(findings: readonly Finding[]): string {
  return [
    ...section(
      'Fix these',
      findings.filter((finding) => finding.effect === 'block'),
    ),
    ...section('Only holding the merge (nothing to fix)', holdsIn(findings)),
    AGENT_NOTE,
    ...section(
      'Notes',
      findings.filter((finding) => finding.effect === 'info'),
    ),
  ].join('\n\n');
}

/**
 * Fold every check's findings into the single check-run. Any `block` finding
 * makes it `failure`; otherwise any `hold` makes it `pending` (held); otherwise
 * it is `success`. A fixable problem outranks a hold, so the author sees the
 * thing they can act on, and only a hold-only title says there is nothing to fix.
 */
export function buildReport(findings: readonly Finding[]): CheckRunReport {
  const blocks = findings.filter((finding) => finding.effect === 'block');
  const holds = holdsIn(findings);

  if (blocks.length > 0) {
    return {
      outcome: 'failure',
      title: plural(blocks.length, 'blocking policy finding'),
      summary: holds.length > 0 ? mixedSummary(findings) : lines(findings),
      findings,
    };
  }
  if (holds.length > 0) {
    return {
      outcome: 'pending',
      title: holdTitle(holds),
      summary: `**${HOLD_HEADLINE}.** ${holdNotice(holds)}\n\n### Findings\n\n${lines(findings)}`,
      findings,
    };
  }
  return {
    outcome: 'success',
    title: findings.find((finding) => finding.headline)?.message ?? 'All PR policy checks pass',
    summary: findings.length > 0 ? lines(findings) : 'No policy findings.',
    findings,
  };
}
