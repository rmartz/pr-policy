/**
 * How far back a UAT sign-off may have been applied and still cover the current
 * head. A push normally makes it stale, but a branch update leaves the PR's own
 * code as tested, so this walks back from the head over every commit that
 *
 * - leaves every file exactly as it was, or
 * - merges the base branch and brings in exactly the lines the base changed.
 *
 * It stops at the first commit that does anything else. Everything is read
 * through the API, so no PR code is checked out. The rules, and what they can't
 * see, are in docs/checks/uat.md.
 */
import { changedLinesFingerprint } from '../checks/auto-merge/fingerprint.js';
import type { CompareFile } from '../checks/auto-merge/fingerprint.js';
import { isUatExemptPath } from '../checks/uat/trivial.js';
import { clientOf } from './client.js';
import { gatherFirstSuiteAt, gatherForcePushedAt } from './head-push.js';
import type { PullRequestTarget } from './pull-request.js';

/** The most commits to walk back: a PR updated more often than this is tested again. */
export const CARRY_LIMIT = 20;

interface GitCommit {
  tree: { sha: string };
  parents: { sha: string }[];
}

interface Comparison {
  status: string;
  files?: CompareFile[];
}

interface LandedPull {
  number: number;
  merged_at: string | null;
  base: { ref: string };
  head: { sha: string };
}

/** The PR's head, the branch it was pushed to, and its base branch. */
export interface CarryHead {
  sha: string;
  ref: string;
  baseRef: string;
}

/**
 * The reads behind one walk. Each throws on failure, so a failure never reads
 * as "not a branch update". Commits are read once each: a step's parent is the
 * next step's commit.
 */
class History {
  /** The newest landed parent commit the walk has accepted a merge of. */
  landedParent?: string;
  private readonly commits = new Map<string, Promise<GitCommit>>();

  constructor(
    private readonly target: PullRequestTarget,
    readonly baseRef: string,
  ) {}

  private async read<T>(path: string): Promise<T> {
    const endpoint = `repos/${this.target.repo}/${path}`;
    const out = await clientOf(this.target).getJson(endpoint);
    if (out === null) throw new Error(`could not read ${endpoint}`);
    return out as T;
  }

  commit(sha: string): Promise<GitCommit> {
    const known = this.commits.get(sha) ?? this.read<GitCommit>(`git/commits/${sha}`);
    this.commits.set(sha, known);
    return known;
  }

  isOnBase(sha: string): Promise<boolean> {
    return this.isWithin(sha, this.baseRef.split('/').map(encodeURIComponent).join('/'));
  }

  /** Whether `ref` is `sha` or descends from it. */
  async isWithin(sha: string, ref: string): Promise<boolean> {
    const { status } = await this.read<Comparison>(`compare/${sha}...${ref}`);
    return status === 'ahead' || status === 'identical';
  }

  /** The other PRs holding `sha` that merged into the base. */
  async landedPulls(sha: string): Promise<LandedPull[]> {
    const endpoint = `repos/${this.target.repo}/commits/${sha}/pulls`;
    const pulls = await clientOf(this.target).list(endpoint);
    if (pulls === null) throw new Error(`could not read ${endpoint}`);
    return (pulls as LandedPull[]).filter(
      (pull) =>
        pull.number !== this.target.pr && pull.merged_at !== null && pull.base.ref === this.baseRef,
    );
  }

  /**
   * The lines changed from the merge base of the two commits to `to`, in files
   * that can need UAT. `undefined` when the file list may be truncated.
   */
  async productLines(from: string, to: string): Promise<string | undefined> {
    const { files } = await this.read<Comparison>(`compare/${from}...${to}`);
    return files === undefined ? undefined : changedLinesFingerprint(files, isUatExemptPath);
  }
}

type IsBaseCode = (history: History, sha: string) => Promise<boolean>;

/** On the base branch now, or the final head of a PR that merged into it. */
const isLandedHead: IsBaseCode = async (history, sha) =>
  (await history.isOnBase(sha)) ||
  (await history.landedPulls(sha)).some((pull) => pull.head.sha === sha);

/**
 * Whether `sha` is the base's code: on the base branch now, or in another PR
 * that merged into it and changed nothing more after `sha` than a branch update.
 * The second covers a stacked PR whose parent was squash-merged, so the parent's
 * own commits never reach the base. A parent that changed again after `sha`
 * landed different code, which its own sign-off covers and `sha` may not match,
 * unless this PR merged the landed version later too.
 */
const isBaseCode: IsBaseCode = async (history, sha) => {
  if (await history.isOnBase(sha)) return true;
  const { landedParent } = history;
  if (landedParent !== undefined && (await history.isWithin(sha, landedParent))) return true;
  for (const pull of await history.landedPulls(sha)) {
    let at: string | undefined = pull.head.sha;
    for (let step = 0; step < CARRY_LIMIT && at !== undefined && at !== sha; step += 1) {
      at = await carriesFrom(history, at, isLandedHead);
    }
    if (at === sha) {
      history.landedParent ??= sha;
      return true;
    }
  }
  return false;
};

/**
 * The parent a sign-off carries over from, or `undefined` when `sha` changes
 * more than a branch update does. A merge must be of the base even when it
 * changes no file: otherwise it could discard a tested second parent.
 */
async function carriesFrom(
  history: History,
  sha: string,
  isBase: IsBaseCode,
): Promise<string | undefined> {
  const commit = await history.commit(sha);
  const [first, second, ...others] = commit.parents;
  if (first === undefined || others.length > 0) return undefined;
  if (second !== undefined && !(await isBase(history, second.sha))) return undefined;

  const parent = await history.commit(first.sha);
  if (parent.tree.sha === commit.tree.sha) return first.sha;
  if (second === undefined) return undefined;

  const [incoming, brought] = await Promise.all([
    history.productLines(first.sha, second.sha),
    history.productLines(first.sha, sha),
  ]);
  return incoming !== undefined && incoming === brought ? first.sha : undefined;
}

/**
 * The push time of the oldest head whose sign-off still covers the current one,
 * or `undefined` when the head is not a branch update. The walk stops early once
 * it passes `appliedAt`, the oldest sign-off's time.
 *
 * Each head is dated by its own first check suite on the PR's branch, so a
 * commit pushed to another branch first isn't dated by that push. A commit from
 * before the latest force push may have been dropped and pushed back since, so
 * none of those carries. A failed read throws.
 */
export async function gatherSignOffsCarryFrom(
  target: PullRequestTarget,
  head: CarryHead,
  appliedAt: string,
): Promise<string | undefined> {
  const history = new History(target, head.baseRef);
  const forced = (await gatherForcePushedAt(target)) ?? -Infinity;
  const applied = Date.parse(appliedAt);
  let since: number | undefined;
  let sha = head.sha;
  for (let step = 0; step < CARRY_LIMIT; step += 1) {
    const parent = await carriesFrom(history, sha, isBaseCode);
    if (parent === undefined) break;
    sha = parent;
    const pushed = await gatherFirstSuiteAt(target, sha, head.ref);
    // None: it was pushed under a later commit, or elsewhere, so keep walking.
    if (pushed === undefined) continue;
    if (pushed < forced) break;
    since = pushed;
    if (since < applied) break;
  }
  return since === undefined ? undefined : new Date(since).toISOString();
}
