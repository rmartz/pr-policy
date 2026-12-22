/**
 * Check 3: UAT sign-off. A hard merge gate that **holds by default**. A PR
 * doesn't need UAT when every path it touches is in an exempt category, or its
 * title is a `refactor`. Otherwise it passes only when a trusted person applied
 * `UAT passed` or `no UAT needed` after the current head was pushed, or before
 * it when every commit since only updates the branch from its base. A repo can
 * make that binding stricter or drop it (`stale-mode.ts`). A missing
 * sign-off is a hold, never "not required", so a PR armed for auto-merge at any
 * point still waits here.
 *
 * It never applies a sign-off label. It removes one only when it is stale:
 * applied before the current head was pushed and, unless the repo is `strict`,
 * with more than a branch update since. The person only has to apply it again.
 * The one label it adds is `UAT needed`, which it owns outright: on while the
 * gate holds a ready PR, off otherwise. See docs/checks/uat.md.
 */
import { NO_UAT_NEEDED_LABEL, UAT_NEEDED_LABEL, UAT_PASSED_LABEL } from '../../contract.js';
import type { HoldRelease, PullRequestFacts } from '../../policy.js';
import { HEAD_BOUND_SIGN_OFFS, isHeadBound } from '../built-in.js';
import type {
  BuiltInCheck,
  BuiltInCheckResult,
  BuiltInFinding,
  StaleHeadBoundSignOff,
} from '../built-in.js';
import { removeFirst, signOffState } from '../../sign-off.js';
import { parseTitle } from '../title/conventional.js';
import { DEFAULT_STALE_UAT } from './stale-mode.js';
import type { StaleUatMode } from './stale-mode.js';
import { trivialCategories } from './trivial.js';

export const UAT_CHECK = 'uat';

/**
 * Every label that passes the gate, in the order a finding reports them. Each
 * is head-bound (`HEAD_BOUND_SIGN_OFFS`).
 */
const PASSING_LABELS = HEAD_BOUND_SIGN_OFFS;

function info(message: string): BuiltInFinding {
  return { check: UAT_CHECK, message, effect: 'info' };
}

/**
 * What the gate waits on and who may release it. A stale sign-off is named, so
 * the title says why a PR that was signed off is held again.
 */
function releaseOf(
  removed: readonly StaleHeadBoundSignOff[],
  kept: readonly string[],
  untrusted: readonly string[],
): HoldRelease {
  const stale = kept.length > 0 ? kept : removed.map(({ label }) => label);
  const names = stale.map((label) => `\`${label}\``).join(' and ');
  const verb = kept.length > 0 ? 'may predate' : stale.length > 1 ? 'predate' : 'predates';
  return {
    waitingOn:
      stale.length > 0 ? `a fresh UAT sign-off (${names} ${verb} this head)` : 'UAT sign-off',
    clearedBy: `UAT sign-off: a person tests the current head and OKs it, recorded as \`${UAT_PASSED_LABEL}\`. \`${NO_UAT_NEEDED_LABEL}\` is only for a minor change that the documented process lets a session test itself, with the evidence on the PR. Either counts only from an account with write access.${removeFirst([...kept, ...untrusted])}`,
  };
}

/** When `label` was last applied (epoch ms), or NaN when that is unknown. */
function appliedTime(pr: PullRequestFacts, label: string): number {
  return Date.parse(pr.signOffs.find((signOff) => signOff.label === label)?.appliedAt ?? '');
}

/** Whether `label` covers the head only because every commit since is a branch update. */
function isCarried(pr: PullRequestFacts, label: string): boolean {
  if (pr.signOffsCarryFrom === undefined) return false;
  const applied = appliedTime(pr, label);
  const isCurrent = pr.headPushedAt !== undefined && applied > Date.parse(pr.headPushedAt);
  return !isCurrent && applied > Date.parse(pr.signOffsCarryFrom);
}

/**
 * Why a head-bound sign-off on the PR doesn't cover the current head under
 * `mode`, if it doesn't. `removeAt` is set only when the recorded times show the label
 * predates the head: applied strictly before the push time and before the head
 * commit's committer date. The push time can read late (a check suite created
 * after the push), and a commit can't be pushed before it was committed, so the
 * committer date bounds it from below. Then the check removes the label. Any
 * unknown, unparseable, or tied time keeps it, as does not knowing in `standard`
 * whether it carries over (docs/checks/uat.md lists the
 * narrow gaps).
 */
function staleness(
  pr: PullRequestFacts,
  label: string,
  mode: StaleUatMode,
): { reason: string; removeAt?: string } | undefined {
  if (!isHeadBound(label) || mode === 'disabled') return undefined;
  if (mode !== 'strict' && isCarried(pr, label)) return undefined;
  if (pr.headPushedAt === undefined) {
    return {
      reason: 'the time the current head was pushed is unknown, so it may predate the head',
    };
  }
  const appliedAt = pr.signOffs.find((signOff) => signOff.label === label)?.appliedAt;
  if (appliedAt === undefined) return { reason: 'the time it was applied is unknown' };
  const applied = Date.parse(appliedAt);
  // An unparseable time compares false, so it reads as stale but is kept.
  if (applied > Date.parse(pr.headPushedAt)) return undefined;

  const pushed = Date.parse(pr.headPushedAt);
  // A commit dated after its push is forward-dated or skewed, so it bounds
  // nothing: read it as unknown and keep the label.
  const dated = pr.headCommittedAt === undefined ? NaN : Date.parse(pr.headCommittedAt);
  const committed = dated <= pushed ? dated : NaN;
  const mayCarry = mode === 'standard' && pr.signOffsCarryUnknown === true;
  if (!mayCarry && applied < pushed && applied < committed) {
    return {
      reason:
        'it was applied before the current head was pushed, so pr-policy removes it. Apply it again once the current head has been tested; if it is still on the PR, remove it first',
      removeAt: appliedAt,
    };
  }
  return {
    reason:
      'it may have been applied before the current head was pushed. Once the current head is tested, remove the label and apply it again: adding a label already on the PR records nothing',
  };
}

/**
 * Reconcile `UAT needed` with the verdict: on while the gate holds a PR that is
 * ready for review, off otherwise. A draft isn't ready for UAT, so it never
 * carries the label; an absent `draft` reads as ready.
 */
function withNeededLabel(
  pr: PullRequestFacts,
  findings: BuiltInFinding[],
  staleSignOffs: StaleHeadBoundSignOff[],
): BuiltInCheckResult {
  const waiting = findings.some((finding) => finding.effect === 'hold') && pr.draft !== true;
  const flagged = pr.labels.includes(UAT_NEEDED_LABEL);
  return {
    findings,
    labelsToAdd: waiting && !flagged ? [UAT_NEEDED_LABEL] : [],
    labelsToRemove: !waiting && flagged ? [UAT_NEEDED_LABEL] : [],
    ...(staleSignOffs.length > 0 ? { staleSignOffs } : {}),
  };
}

/** Decide the gate, and reconcile the `UAT needed` label with it. */
export function decideUat(
  pr: PullRequestFacts,
  mode: StaleUatMode = DEFAULT_STALE_UAT,
): BuiltInCheckResult {
  const { findings, staleSignOffs } = gateFindings(pr, mode);
  return withNeededLabel(pr, findings, staleSignOffs);
}

interface Gate {
  findings: BuiltInFinding[];
  /** Stale sign-offs to remove; only a PR that needs UAT has any. */
  staleSignOffs: StaleHeadBoundSignOff[];
}

/** The gate: trivial paths and `refactor` exempt; else a trusted, current sign-off. */
function gateFindings(pr: PullRequestFacts, mode: StaleUatMode): Gate {
  const categories = trivialCategories(pr);
  if (categories !== undefined) {
    const kinds = categories.length > 0 ? categories.join(', ') : 'no files';
    return { findings: [info(`No UAT needed: the PR changes only ${kinds}.`)], staleSignOffs: [] };
  }

  // A refactor changes no behaviour, so there is nothing to user-test. The
  // title check blocks a refactor that touches a test, and a mislabeled
  // behaviour change would also lose its release, so the type is trusted here.
  if (parseTitle(pr.title)?.type === 'refactor') {
    return {
      findings: [info('No UAT needed: a refactor changes no behaviour.')],
      staleSignOffs: [],
    };
  }
  return signOffFindings(pr, mode);
}

/**
 * Whether a trusted, current sign-off is on a PR that needs UAT. A stale
 * sign-off (older than the head, and not carried over) is set aside before trust is judged, so it
 * neither passes the gate nor hides a current one. One the times show predates
 * the head is planned for removal, whether or not another sign-off passes.
 */
function signOffFindings(pr: PullRequestFacts, mode: StaleUatMode): Gate {
  const stale = PASSING_LABELS.flatMap((label) => {
    if (!pr.labels.includes(label)) return [];
    const found = staleness(pr, label, mode);
    return found === undefined ? [] : [{ label, ...found }];
  });
  const staleSignOffs = stale.flatMap(({ label, removeAt }) =>
    removeAt === undefined ? [] : [{ label, appliedAt: removeAt }],
  );
  const current = PASSING_LABELS.filter((label) => !stale.some((entry) => entry.label === label));
  const state = signOffState(pr, current);
  if (state.status === 'trusted') {
    const carried = mode === 'standard' && isCarried(pr, state.label);
    const note = carried ? ', carried over a branch update' : '';
    const signedOff = info(
      `UAT signed off with \`${state.label}\` by \`${state.appliedBy.login}\`${note}`,
    );
    return { findings: [{ ...signedOff, headline: true }], staleSignOffs };
  }

  const kept = stale.filter(({ removeAt }) => removeAt === undefined).map(({ label }) => label);
  // `untrusted` means no current label has a trusted actor, so each one present counts.
  const untrusted = current.filter((label) => pr.labels.includes(label));
  const waiting: BuiltInFinding = {
    check: UAT_CHECK,
    message: waitingMessage(staleSignOffs, kept),
    effect: 'hold',
    release: releaseOf(staleSignOffs, kept, untrusted),
  };
  const why = stale.map(({ label, reason }) => info(`\`${label}\` doesn't count: ${reason}.`));
  if (state.status === 'untrusted') {
    why.push(info(`\`${state.label}\` doesn't count: ${state.reason}.`));
  }
  return { findings: [waiting, ...why], staleSignOffs };
}

/**
 * The hold message in the check-run's findings. When a stale sign-off is being
 * removed it says so, so the person knows applying it again is all that's left.
 * It is worded so it stays true if the removal is skipped; the `info` finding
 * says what to do then.
 * A stale sign-off that is kept is still on the PR, where applying it again
 * records nothing, so the message asks for it to be removed first.
 */
function waitingMessage(
  removed: readonly StaleHeadBoundSignOff[],
  kept: readonly string[],
): string {
  if (kept.length > 0) {
    const labels = kept.map((label) => `\`${label}\``).join(' and ');
    const again = kept.length > 1 ? 'one' : 'it';
    return `Waiting for UAT. Remove ${labels} and apply ${again} again once the current head is tested.`;
  }
  if (removed.length > 0) {
    const labels = removed.map(({ label }) => `\`${label}\``).join(' and ');
    const again = removed.length > 1 ? 'one' : 'it';
    return `Waiting for UAT. The stale ${labels} ${removed.length > 1 ? 'are' : 'is'} being removed; apply ${again} again once the current head is tested.`;
  }
  return `Waiting for UAT. Apply \`${UAT_PASSED_LABEL}\` once a person has tested the current head, or \`${NO_UAT_NEEDED_LABEL}\` once a minor change's current head has been tested and the evidence recorded on the PR.`;
}

/** The `uat` check with sign-offs going stale as `mode` says. */
export function uatCheckFor(mode: StaleUatMode): BuiltInCheck {
  return { name: UAT_CHECK, evaluate: async (pr: PullRequestFacts) => decideUat(pr, mode) };
}

export const uatCheck: BuiltInCheck = uatCheckFor(DEFAULT_STALE_UAT);
