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

/** One GET, throwing on failure so it never reads as "not a branch update". */
async function read<T>(target: PullRequestTarget, path: string): Promise<T> {
  const endpoint = `repos/${target.repo}/${path}`;
  const out = await clientOf(target).getJson(endpoint);
  if (out === null) throw new Error(`could not read ${endpoint}`);
  return out as T;
}

/**
 * Whether `sha` is the base's code: on the base branch now, or in another PR
 * that merged into it. The second covers a stacked PR whose parent was
 * squash-merged, so the parent's own commits never reach the base.
 */
async function isBaseCode(
  target: PullRequestTarget,
  baseRef: string,
  sha: string,
): Promise<boolean> {
  const { status } = await read<Comparison>(target, `compare/${sha}...${baseRef}`);
  if (status === 'ahead' || status === 'identical') return true;
  const endpoint = `repos/${target.repo}/commits/${sha}/pulls`;
  const pulls = await clientOf(target).list(endpoint);
  if (pulls === null) throw new Error(`could not read ${endpoint}`);
  return (pulls as { number: number; merged_at: string | null; base: { ref: string } }[]).some(
    (pull) => pull.number !== target.pr && pull.merged_at !== null && pull.base.ref === baseRef,
  );
}

/**
 * The lines changed from the merge base of the two commits to `to`, in files
 * that can need UAT. `undefined` when the file list may be truncated.
 */
async function productLines(
  target: PullRequestTarget,
  from: string,
  to: string,
): Promise<string | undefined> {
  const { files } = await read<Comparison>(target, `compare/${from}...${to}`);
  return files === undefined ? undefined : changedLinesFingerprint(files, isUatExemptPath);
}

/**
 * The parent a sign-off carries over from, or `undefined` when `sha` changes
 * more than a branch update does. A merge must be of the base even when it
 * changes no file: otherwise it could discard a tested second parent.
 */
async function carriesFrom(
  target: PullRequestTarget,
  baseRef: string,
  sha: string,
): Promise<string | undefined> {
  const commit = await read<GitCommit>(target, `git/commits/${sha}`);
  const [first, second, ...others] = commit.parents;
  if (first === undefined || others.length > 0) return undefined;
  if (second !== undefined && !(await isBaseCode(target, baseRef, second.sha))) return undefined;

  const parent = await read<GitCommit>(target, `git/commits/${first.sha}`);
  if (parent.tree.sha === commit.tree.sha) return first.sha;
  if (second === undefined) return undefined;

  const [incoming, brought] = await Promise.all([
    productLines(target, first.sha, second.sha),
    productLines(target, first.sha, sha),
  ]);
  return incoming !== undefined && incoming === brought ? first.sha : undefined;
}

/**
 * The push time of the oldest head whose sign-off still covers `headSha`, or
 * `undefined` when the head is not a branch update. The walk stops early once
 * it passes `appliedAt`, the oldest sign-off's time.
 *
 * Each head is dated by its own first check suite. A force push can drop the
 * tested head from the history, so no sign-off from before the latest one
 * carries. A failed read throws.
 */
export async function gatherSignOffsCarryFrom(
  target: PullRequestTarget,
  head: { sha: string; baseRef: string },
  appliedAt: string,
): Promise<string | undefined> {
  const forced = await gatherForcePushedAt(target);
  const applied = Date.parse(appliedAt);
  let since: number | undefined;
  let sha = head.sha;
  for (let step = 0; step < CARRY_LIMIT; step += 1) {
    const parent = await carriesFrom(target, head.baseRef, sha);
    if (parent === undefined) break;
    sha = parent;
    const pushed = await gatherFirstSuiteAt(target, sha);
    // No suite of its own: it was pushed under a later commit, so keep walking.
    if (pushed === undefined) continue;
    since = Math.max(pushed, forced ?? pushed);
    if (since < applied || since === forced) break;
  }
  return since === undefined ? undefined : new Date(since).toISOString();
}
