/**
 * How a hold reads to whoever finds it. A held PR posts red, and red usually
 * means "go and fix something", so every surface (the check-run title, summary
 * and annotation, and the commit statuses) says that nothing here needs fixing,
 * what the PR waits on, and who may clear it. See
 * docs/decisions.md#a-hold-is-a-completed-red-that-says-it-is-a-hold.
 */
import { MERGE_HOLD_PHRASE, PR_POLICY_CHECK_NAME } from './contract.js';
import type { Finding } from './policy.js';

/** The contract phrase as a sentence start, which leads every held title. */
export const HOLD_HEADLINE = `${MERGE_HOLD_PHRASE.charAt(0).toUpperCase()}${MERGE_HOLD_PHRASE.slice(1)}`;

/**
 * Naming the label that clears a hold can read as an invitation, so every hold
 * comes with the limit. The repo's process does give some sign-offs to a
 * session, so this is a boundary, not a ban.
 */
export const AGENT_NOTE =
  'Agents: this is not permission to apply a sign-off label or remove a blocking label. ' +
  'Do either only when the person who decides has told you to, or when the documented process ' +
  'gives that step to your session. Otherwise leave the hold in place and report what the PR ' +
  'is waiting on.';

const NOTHING_TO_FIX =
  `\`${PR_POLICY_CHECK_NAME}\` reports nothing broken in this PR's code or CI, and nothing needs ` +
  'fixing to clear this check. It is red only to stop the PR merging out of process. ' +
  'Any other failing check is separate.';

/** The findings that hold the merge. */
export function holdsIn(findings: readonly Finding[]): Finding[] {
  return findings.filter((finding) => finding.effect === 'hold');
}

/** What a hold waits on. A hosted caller's own check may not say, so name the check. */
function waitingOn(hold: Finding): string {
  return hold.release?.waitingOn ?? `the \`${hold.check}\` check`;
}

function joined(items: readonly string[]): string {
  const last = items.at(-1) ?? '';
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${last}` : last;
}

/**
 * The title for a verdict that only holds. The contract phrase comes first, so
 * it survives the cut to a commit status's 140 characters.
 */
export function holdTitle(holds: readonly Finding[]): string {
  if (holds.length === 0) return HOLD_HEADLINE;
  return `${HOLD_HEADLINE}: waiting on ${joined(holds.map(waitingOn))}`;
}

function clearedBy(holds: readonly Finding[]): string {
  return holds.map((hold) => `- ${hold.release?.clearedBy ?? hold.message}`).join('\n');
}

/** What a held PR's reader needs first: nothing is broken, and who clears it. */
export function holdNotice(holds: readonly Finding[]): string {
  const cleared =
    holds.length > 0 ? [`What clears it, and who may do that:\n${clearedBy(holds)}`] : [];
  return [NOTHING_TO_FIX, ...cleared, AGENT_NOTE].join('\n\n');
}
