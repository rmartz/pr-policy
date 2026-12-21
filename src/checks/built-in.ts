/**
 * The type every registered check is held to. A check writes only labels this
 * package owns outright, never another party's and never a sign-off such as
 * `CI change approved` (AGENTS.md, "Read-only" and "Never `CI change
 * approved`"), so a built-in check's label edits are typed to name only those
 * labels: listing any other is a compile error. The one exception is removing a
 * stale UAT sign-off, typed to `HeadBoundSignOff`; nothing applies one.
 * `CheckResult` stays open for a hosted caller's own checks.
 */
import type { CI_APPROVAL_NEEDED_LABEL, UAT_NEEDED_LABEL } from '../contract.js';
import { NO_UAT_NEEDED_LABEL, UAT_PASSED_LABEL } from '../contract.js';
import type {
  CheckResult,
  Finding,
  HoldRelease,
  PolicyCheck,
  PullRequestFacts,
  StaleSignOff,
} from '../policy.js';

/** The labels this package owns: it applies and removes them. */
export type OwnedLabel = typeof CI_APPROVAL_NEEDED_LABEL | typeof UAT_NEEDED_LABEL;

/**
 * Sign-offs bound to the head they were applied to, unless the repo sets
 * `staleUat` to `disabled`. `UAT passed`
 * says a person tested this code; `no UAT needed` says the session tested it
 * itself. Either way a new head needs testing again, unless it only updates the
 * branch from its base and the repo isn't `strict`.
 * They are the only labels this package removes without owning, and only when
 * stale (docs/checks/uat.md).
 */
export const HEAD_BOUND_SIGN_OFFS = [UAT_PASSED_LABEL, NO_UAT_NEEDED_LABEL] as const;

export type HeadBoundSignOff = (typeof HEAD_BOUND_SIGN_OFFS)[number];

export function isHeadBound(label: string): label is HeadBoundSignOff {
  return HEAD_BOUND_SIGN_OFFS.some((bound) => bound === label);
}

/** A stale sign-off a built-in check may ask to remove. */
export interface StaleHeadBoundSignOff extends StaleSignOff {
  label: HeadBoundSignOff;
}

/** A built-in check's finding. A hold must say what it waits on and who clears it. */
export type BuiltInFinding =
  (Finding & { effect: 'hold'; release: HoldRelease }) | (Finding & { effect: 'block' | 'info' });

/**
 * A built-in check's result, whose holds say what clears them, whose label edits
 * name only an owned label and whose stale sign-offs name only a head-bound one.
 */
export interface BuiltInCheckResult extends CheckResult {
  findings: readonly BuiltInFinding[];
  labelsToAdd?: readonly OwnedLabel[];
  labelsToRemove?: readonly OwnedLabel[];
  staleSignOffs?: readonly StaleHeadBoundSignOff[];
}

/** A registered check (`CHECKS`). */
export interface BuiltInCheck extends PolicyCheck {
  evaluate(pr: PullRequestFacts): Promise<BuiltInCheckResult>;
}
