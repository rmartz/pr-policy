/**
 * When a PR's current head was pushed, from times GitHub records and the author
 * can't forge. A commit's author and committer dates are whatever the pusher
 * wrote, so they are never read. Two server-side times stand in for the push:
 *
 * - the latest `head_ref_force_pushed` event on the PR, and
 * - the earliest check suite GitHub created for the head commit, which it does
 *   when the commit is first pushed.
 *
 * The later of the two is the push time. Neither can be later than the real
 * push, except a check suite created late, which makes a sign-off look staler.
 * That is safe for the gate (it only holds), but not for removing the label, so
 * the `uat` check removes a stale sign-off only when it also predates the head
 * commit's committer date (`gatherHeadCommittedAt`), a lower bound on the push.
 * The `uat` check reads both to bind `UAT passed` and `no UAT needed` to the head.
 */
import type { PullRequestTarget } from './pull-request.js';
import { clientOf } from './client.js';

async function list(target: PullRequestTarget, endpoint: string, key?: string): Promise<unknown[]> {
  const out = await clientOf(target).list(endpoint, key);
  // Throw rather than read no times: an empty list would hide the failure.
  if (out === null) throw new Error(`could not read ${endpoint}`);
  return out;
}

/** Epoch milliseconds of each parseable ISO 8601 timestamp. */
function times(stamps: readonly string[]): number[] {
  return stamps.map((stamp) => Date.parse(stamp)).filter((ms) => !Number.isNaN(ms));
}

/** When the PR's head was last force-pushed (epoch ms), if ever. A failed read throws. */
export async function gatherForcePushedAt(target: PullRequestTarget): Promise<number | undefined> {
  const events = (await list(target, `repos/${target.repo}/issues/${target.pr}/events`)) as {
    event: string;
    created_at: string;
  }[];
  const pushes = times(
    events.filter((event) => event.event === 'head_ref_force_pushed').map((e) => e.created_at),
  );
  return pushes.length === 0 ? undefined : Math.max(...pushes);
}

/**
 * When a commit was first pushed (epoch ms), from its earliest check suite, or
 * `undefined` when it has none. With `branch`, only suites a push to that branch
 * created count. A failed read throws.
 */
export async function gatherFirstSuiteAt(
  target: PullRequestTarget,
  sha: string,
  branch?: string,
): Promise<number | undefined> {
  const checkSuites = (await list(
    target,
    `repos/${target.repo}/commits/${sha}/check-suites`,
    'check_suites',
  )) as { created_at: string; head_branch?: string | null }[];
  const suites = times(
    checkSuites
      .filter((suite) => branch === undefined || suite.head_branch === branch)
      .map((suite) => suite.created_at),
  );
  return suites.length === 0 ? undefined : Math.min(...suites);
}

/**
 * When the head was pushed, or `undefined` when GitHub records neither a force
 * push nor a check suite for it. With `requireSuite`, also `undefined` while
 * the head has no check suite yet: a force-push event alone may belong to an
 * older head, which would date a later normal push too early. A failed read
 * throws.
 */
export async function gatherHeadPushedAt(
  target: PullRequestTarget,
  headSha: string,
  options: { requireSuite?: boolean } = {},
): Promise<string | undefined> {
  const forced = await gatherForcePushedAt(target);
  const suite = await gatherFirstSuiteAt(target, headSha);
  if (options.requireSuite === true && suite === undefined) return undefined;
  const candidates = [forced, suite].filter((at) => at !== undefined);
  if (candidates.length === 0) return undefined;
  return new Date(Math.max(...candidates)).toISOString();
}

/**
 * The head commit's committer date, or `undefined` when it can't be read. The
 * pusher writes it, so it is only a lower bound for removing a stale sign-off,
 * never a reason a sign-off counts. A failed read removes nothing.
 */
export async function gatherHeadCommittedAt(
  target: PullRequestTarget,
  headSha: string,
): Promise<string | undefined> {
  const out = await clientOf(target).getJson(`repos/${target.repo}/git/commits/${headSha}`);
  if (out === null) return undefined;
  const date = (out as { committer?: { date?: unknown } }).committer?.date;
  return typeof date === 'string' ? date : undefined;
}
