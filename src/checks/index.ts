import type { PolicyCheck } from '../policy.js';
import type { BuiltInCheck } from './built-in.js';
import { attributionCheck, attributionCheckFor } from './attribution/index.js';
import { withSignals } from './attribution/signals.js';
import type { AgentSignals } from './attribution/signals.js';
import { autoMergeCheck } from './auto-merge/index.js';
import { baseBranchCheck } from './base-branch.js';
import { ciChangeCheck } from './ci-change/index.js';
import { dependabotCheck } from './dependabot/index.js';
import { mergeBlockCheck } from './merge-block.js';
import { titleCheck } from './title/index.js';
import { uatCheck, uatCheckFor } from './uat/index.js';
import { DEFAULT_STALE_UAT, parseStaleUat } from './uat/stale-mode.js';
import type { StaleUatMode } from './uat/stale-mode.js';

/**
 * Every registered policy check, in report order. Each check lives in its own
 * module under src/checks/ and is added here; all of them report into the single
 * `pr-policy` check-run. See docs/adding-a-check.md.
 */
export const CHECKS: readonly BuiltInCheck[] = [
  mergeBlockCheck,
  autoMergeCheck,
  baseBranchCheck,
  titleCheck,
  attributionCheck,
  ciChangeCheck,
  uatCheck,
  dependabotCheck,
];

/**
 * How a consuming repo tunes the suite. The caller passes these (a CLI flag, an
 * Action input), never the PR, so a PR can't switch off a gate it would fail.
 * A gate is on unless an option turns it off.
 */
export interface PolicyOptions {
  /** Drop the UAT gate, for a repo with no user-acceptance testing to wait on. */
  skipUat?: boolean;
  /**
   * How strictly a push makes a UAT sign-off stale. `standard` by default.
   * Nothing to set with `skipUat`.
   */
  staleUat?: StaleUatMode;
  /** Drop the attribution-footer check, for a repo with no footer convention. */
  skipAttribution?: boolean;
  /**
   * More co-author emails and branch prefixes that mark a PR as agent-made,
   * added to `DEFAULT_AGENT_SIGNALS`. Nothing to set with `skipAttribution`.
   */
  agentSignals?: Partial<AgentSignals>;
}

/**
 * The checks to run for a repo configured with `options`, in report order. An
 * unknown `staleUat` throws, since an untyped caller (the Action) can pass one.
 */
export function selectChecks(options: PolicyOptions = {}): readonly PolicyCheck[] {
  const mode = parseStaleUat(options.staleUat ?? DEFAULT_STALE_UAT);
  const extra = options.agentSignals ?? {};
  const customSignals =
    (extra.coAuthorEmails?.length ?? 0) > 0 || (extra.branchPrefixes?.length ?? 0) > 0;
  return CHECKS.flatMap((check): readonly PolicyCheck[] => {
    if (check === uatCheck) {
      if (options.skipUat) return [];
      return [mode === DEFAULT_STALE_UAT ? check : uatCheckFor(mode)];
    }
    if (check === attributionCheck) {
      if (options.skipAttribution) return [];
      return [customSignals ? attributionCheckFor(withSignals(extra)) : check];
    }
    return [check];
  });
}
