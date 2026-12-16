/**
 * The type every registered check is held to. A check writes only labels this
 * package owns outright, never another party's and never a sign-off such as
 * `CI change approved` (AGENTS.md, "Read-only" and "Never `CI change
 * approved`"), so a built-in check's label edits are typed to name only those
 * labels: listing any other is a compile error. `CheckResult` stays open for a
 * hosted caller's own checks.
 */
import type {
  CI_APPROVAL_NEEDED_LABEL,
  NO_UAT_NEEDED_LABEL,
  UAT_NEEDED_LABEL,
  UAT_PASSED_LABEL,
} from '../contract.js';
import type { CheckResult, PolicyCheck, PullRequestFacts, StaleSignOff } from '../policy.js';

/** The labels this package applies and removes. */
export type OwnedLabel = typeof CI_APPROVAL_NEEDED_LABEL | typeof UAT_NEEDED_LABEL;

/**
 * The sign-offs bound to the head they were applied on: the only labels this
 * package removes without owning, and only when stale (docs/checks/uat.md).
 */
export type HeadBoundSignOff = typeof UAT_PASSED_LABEL | typeof NO_UAT_NEEDED_LABEL;

/** A stale sign-off a built-in check may ask to remove. */
export interface StaleHeadBoundSignOff extends StaleSignOff {
  label: HeadBoundSignOff;
}

/**
 * A built-in check's result, whose label edits name only an owned label and
 * whose stale sign-offs name only a head-bound one.
 */
export interface BuiltInCheckResult extends CheckResult {
  labelsToAdd?: readonly OwnedLabel[];
  labelsToRemove?: readonly OwnedLabel[];
  staleSignOffs?: readonly StaleHeadBoundSignOff[];
}

/** A registered check (`CHECKS`). */
export interface BuiltInCheck extends PolicyCheck {
  evaluate(pr: PullRequestFacts): Promise<BuiltInCheckResult>;
}
