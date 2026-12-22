/**
 * One informational commit status per policy check (`pr-policy / title`), so a
 * PR's status list shows which check failed, which only holds the merge and
 * which passed, without opening the check-run. Moved here from
 * rmartz/pr-policy-action so every wrapper (the Action, a hosted App) posts the
 * same statuses.
 *
 * These are informational: the `pr-policy` verdict status is the gate, and it is
 * posted by `postVerdict` whatever happens here.
 */
import { PR_POLICY_CHECK_NAME } from '../contract.js';
import { holdTitle, holdsIn } from '../hold.js';
import type { PolicyCheck, Finding } from '../policy.js';
import type { ClientTarget } from './client.js';
import { clientOf } from './client.js';

/** One check's status. */
export interface CheckStatus {
  check: string;
  /** `checkStatuses` never returns `pending`; a caller posting its own status may. */
  state: 'success' | 'failure' | 'pending';
  description: string;
  /** Set when the `failure` is only a hold: nothing to fix. */
  held?: true;
}

// The Statuses API rejects a description over 140 characters.
const MAX_DESCRIPTION = 140;

/**
 * Each check's status: red on any `block` or `hold`, else green. The description
 * leads with the finding that decided the state; for a hold, it starts with the
 * hold phrase and names what the check waits on. A check that
 * didn't run (left out by `selectChecks`) gets no status.
 */
export function checkStatuses(
  checks: readonly Pick<PolicyCheck, 'name'>[],
  findings: readonly Finding[],
): CheckStatus[] {
  return checks.map(({ name }) => {
    const own = findings.filter((finding) => finding.check === name);
    const block = own.find((finding) => finding.effect === 'block');
    const holds = holdsIn(own);
    const held = block === undefined && holds.length > 0;
    const lead = block ?? own.find((finding) => finding.headline);
    const gating = own.filter((finding) => finding.effect !== 'info').length;
    let description = held ? holdTitle(holds) : (lead?.message ?? 'Passed');
    if (block !== undefined && gating > 1) description += ` (+${gating - 1} more)`;
    if (description.length > MAX_DESCRIPTION) {
      description = `${description.slice(0, MAX_DESCRIPTION - 1)}…`;
    }
    if (held) return { check: name, state: 'failure', description, held };
    return { check: name, state: block === undefined ? 'success' : 'failure', description };
  });
}

export interface CheckStatusOptions {
  /** The status names are `<context> / <check>`; default `pr-policy`. */
  context?: string;
  /** Where each status links, e.g. the Actions run. */
  targetUrl?: string;
}

/**
 * Post each check's status on `sha`. Returns false, having stopped at the first
 * failure, when one can't be posted (most often a token without
 * `statuses: write`); the caller decides whether to warn.
 */
export async function postCheckStatuses(
  target: ClientTarget & { repo: string },
  sha: string,
  statuses: readonly CheckStatus[],
  options: CheckStatusOptions = {},
): Promise<boolean> {
  const client = clientOf(target);
  const context = options.context ?? PR_POLICY_CHECK_NAME;
  for (const { check, state, description } of statuses) {
    const out = await client.send('POST', `repos/${target.repo}/statuses/${sha}`, {
      state,
      context: `${context} / ${check}`,
      description,
      ...(options.targetUrl ? { target_url: options.targetUrl } : {}),
    });
    if (out === null) return false;
  }
  return true;
}
