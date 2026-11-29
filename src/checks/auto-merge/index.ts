/**
 * The auto-merge guard. GitHub keeps native auto-merge enabled across new
 * pushes, so a review fix or a conflict resolution pushed after auto-merge was
 * armed would merge with nobody looking at it again. This check fails
 * `pr-policy` when the head that would merge no longer carries the change
 * auto-merge was armed on.
 *
 * - Auto-merge off: nothing to judge, so manual merges are unaffected.
 * - A bot's PR armed by a bot (bot-automerge's App on a Dependabot PR), with
 *   only that bot's verified commits: exempt. A bot arms by rule and re-judges
 *   every head itself.
 * - Armed on the current head: pass, and record it.
 * - The head moved since: compare the net change at the armed head and at the
 *   current one (src/checks/auto-merge/fingerprint.ts). The same change (a
 *   clean branch update or rebase) passes and re-arms at the new head; a
 *   different one blocks until someone re-reviews and re-arms.
 * - A Dependabot PR whose current head Dependabot force-pushed, with both
 *   heads Dependabot's verified commits recording the same
 *   `updated-dependencies` and the same added and removed lines, carries the
 *   same change even when a rebase moved the fingerprint's context lines
 *   (src/checks/auto-merge/dependabot-update.ts). It re-arms like a clean
 *   update.
 * - Anything unknown (no enable event, no record, an unreadable change) blocks:
 *   this sits inside the required `pr-policy` verdict, so it fails closed.
 *
 * It blocks rather than holds: the author clears it by disabling and
 * re-enabling auto-merge. See docs/checks/auto-merge.md.
 */
import type {
  ArmRecord,
  AuthoredCommit,
  AutoMergeFacts,
  CheckResult,
  CommitAuthorship,
  Finding,
  PolicyCheck,
  PullRequestAuthor,
  PullRequestFacts,
} from '../../policy.js';
import { DEPENDABOT_LOGIN } from '../dependabot/index.js';
import { updatedDependencies } from './dependabot-update.js';

export const AUTO_MERGE_CHECK = 'auto-merge';

const REARM =
  'Re-review the change, then disable and re-enable auto-merge to arm it on the current head (`gh pr merge --auto --match-head-commit <sha>` arms only the head you reviewed).';

function short(sha: string): string {
  return `\`${sha.slice(0, 7)}\``;
}

function finding(effect: Finding['effect'], message: string): Finding {
  return { check: AUTO_MERGE_CHECK, effect, message };
}

/** Whether `commit` has `login` as its GitHub author, with a signature GitHub verified. */
function verifiedBy(commit: CommitAuthorship | undefined, login: string): boolean {
  return commit !== undefined && commit.verified && commit.login === login;
}

/**
 * Whether the PR is a bot's PR armed by a bot, which exempts it from this
 * guard: a bot enabled auto-merge, a bot opened the PR, and every commit is
 * that bot's, with a signature GitHub verified. A person's commit pushed onto
 * a bot's PR puts it back under the guard.
 */
export function isBotArmed(autoMerge: AutoMergeFacts, author?: PullRequestAuthor): boolean {
  if (autoMerge.enabledBy.type !== 'Bot' || author?.type !== 'Bot') return false;
  const commits = autoMerge.commits ?? [];
  return commits.length > 0 && commits.every((commit) => verifiedBy(commit, author.login));
}

/** GitHub's committer login on a commit it created and signed, as for Dependabot's. */
const GITHUB_COMMITTER = 'web-flow';

/** Whether `commit` is Dependabot's, verified and committed by GitHub. */
function dependabotCommit(commit: AuthoredCommit | undefined): commit is AuthoredCommit {
  return verifiedBy(commit, DEPENDABOT_LOGIN) && commit?.committer === GITHUB_COMMITTER;
}

/**
 * Whether a Dependabot rebase or recreate left the armed update as it was.
 * Dependabot must have made the current head: it opened the PR, the PR is the
 * one head commit, and Dependabot force-pushed that head (a server-side event
 * nobody else can write). Both heads must be Dependabot's verified commits,
 * committed by GitHub, recording the same `updated-dependencies`, and adding
 * and removing the same lines in the same files once context is dropped.
 * Anything unread, unproven, or unparseable is `false`, so the fingerprint
 * decides as for any other PR.
 */
function sameDependabotUpdate(autoMerge: AutoMergeFacts, author?: PullRequestAuthor): boolean {
  const { armedCommit, headCommit, headForcePush, headSha } = autoMerge;
  if (author?.login !== DEPENDABOT_LOGIN) return false;
  if (headForcePush?.actor !== DEPENDABOT_LOGIN || headForcePush.sha !== headSha) return false;
  const commits = autoMerge.commits ?? [];
  if (commits.length !== 1 || !verifiedBy(commits[0], DEPENDABOT_LOGIN)) return false;
  if (!dependabotCommit(armedCommit) || !dependabotCommit(headCommit)) return false;
  const { armedLines, headLines } = autoMerge;
  if (armedLines === undefined || armedLines !== headLines) return false;
  const armed = updatedDependencies(armedCommit.message);
  return armed !== undefined && armed === updatedDependencies(headCommit.message);
}

/**
 * The arm record that belongs to the current auto-merge request: one written
 * at or after auto-merge was last enabled. An older record is from an earlier
 * arming that was since disabled, and is ignored.
 */
export function currentRecord(autoMerge: AutoMergeFacts): ArmRecord | undefined {
  const { armed, enabledAt } = autoMerge;
  if (armed === undefined || enabledAt === undefined) return undefined;
  return Date.parse(armed.at) >= Date.parse(enabledAt) ? armed : undefined;
}

/**
 * Whether auto-merge was enabled strictly after the current head was pushed,
 * so the head it was armed on is the current head. An unknown push time can't
 * show that.
 */
function enabledAfterPush(enabledAt: string, headPushedAt: string | undefined): boolean {
  if (headPushedAt === undefined) return false;
  return Date.parse(enabledAt) > Date.parse(headPushedAt);
}

export function decideAutoMerge(pr: PullRequestFacts): CheckResult {
  const autoMerge = pr.autoMerge;
  if (autoMerge === undefined) return { findings: [] };
  const { enabledBy, enabledAt, headSha } = autoMerge;

  if (isBotArmed(autoMerge, pr.author)) {
    return {
      findings: [
        finding(
          'info',
          `Auto-merge was enabled by \`${enabledBy.login}\` on a PR holding only a bot's verified commits, so it isn't bound to an armed head.`,
        ),
      ],
    };
  }
  if (enabledAt === undefined) {
    return {
      findings: [
        finding(
          'block',
          `Auto-merge is enabled, but GitHub records no event for when, so the head it was armed on is unknown. ${REARM}`,
        ),
      ],
    };
  }

  const armedHere = finding('info', `Auto-merge is armed on the current head, ${short(headSha)}.`);
  const record = currentRecord(autoMerge);
  if (record === undefined) {
    if (enabledAfterPush(enabledAt, autoMerge.headPushedAt)) {
      return { findings: [armedHere], autoMergeArm: headSha };
    }
    return {
      findings: [
        finding(
          'block',
          `Auto-merge was enabled before the current head ${short(headSha)} was pushed, and pr-policy has no record of the head it was armed on (it was enabled before this check ran, the caller doesn't run on \`auto_merge_enabled\`, or the run that records it didn't complete). ${REARM} Wait until CI has started on the head before re-enabling, so its push time is on record.`,
        ),
      ],
    };
  }
  if (record.sha === headSha) return { findings: [armedHere] };

  const { armedChange, headChange } = autoMerge;
  if (armedChange !== undefined && armedChange === headChange) {
    return {
      findings: [
        finding(
          'info',
          `Auto-merge was armed on ${short(record.sha)}; ${short(headSha)} carries the same change (a clean branch update or rebase), so it is re-armed there.`,
        ),
      ],
      autoMergeArm: headSha,
    };
  }
  if (sameDependabotUpdate(autoMerge, pr.author)) {
    return {
      findings: [
        finding(
          'info',
          `Auto-merge was armed on ${short(record.sha)}; Dependabot rebuilt the PR as ${short(headSha)} with the same dependency updates and changed lines, so it is re-armed there.`,
        ),
      ],
      autoMergeArm: headSha,
    };
  }

  if (armedChange === undefined || headChange === undefined) {
    return {
      findings: [
        finding(
          'block',
          `Auto-merge was armed on ${short(record.sha)}, and the head has moved to ${short(headSha)}. The change at one of them couldn't be read to compare (too many files, or the read failed). ${REARM}`,
        ),
      ],
    };
  }
  return {
    findings: [
      finding(
        'block',
        `Auto-merge was armed on ${short(record.sha)}, and the change has moved since: ${short(headSha)} adds or removes different lines. ${REARM}`,
      ),
    ],
  };
}

export const autoMergeCheck: PolicyCheck = {
  name: AUTO_MERGE_CHECK,
  evaluate: async (pr: PullRequestFacts) => decideAutoMerge(pr),
};
