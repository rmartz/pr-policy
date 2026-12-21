/**
 * The commit reads behind the `auto-merge` check: who authored each PR commit
 * and whether GitHub verified it (the bot exemption), and, on a Dependabot PR
 * whose head moved past the arm record, who authored and committed both heads
 * and who force-pushed the current head (the Dependabot rebuild rule).
 */
import { DEPENDABOT_LOGIN } from '../checks/dependabot/index.js';
import type { AuthoredCommit, AutoMergeFacts, CoAuthor, CommitAuthorship } from '../policy.js';
import { clientOf } from './client.js';
import type { PullRequestTarget } from './pull-request.js';

/**
 * The PR commits list returns at most this many. A list that long may hide a
 * later commit, so the bot exemption can't rest on it.
 */
const PR_COMMIT_LIMIT = 250;

/** A REST commit object (the PR commits list or a single-commit read), reduced to what is read. */
interface CommitApi {
  sha: string;
  author: { login: string } | null;
  committer?: { login: string } | null;
  commit: { message?: string; verification?: { verified: boolean } | null };
}

/** A PR issue event, reduced to what is read. */
export interface IssueEvent {
  event: string;
  created_at: string;
  actor?: { login: string } | null;
  commit_id?: string | null;
}

function commitsEndpoint(target: PullRequestTarget): string {
  return `repos/${target.repo}/pulls/${target.pr}/commits`;
}

/** The PR's commits, or `null` when the list can't be read. */
async function readCommits(target: PullRequestTarget): Promise<CommitApi[] | null> {
  return (await clientOf(target).list(commitsEndpoint(target))) as CommitApi[] | null;
}

function authorship(commit: CommitApi): CommitAuthorship {
  const out: CommitAuthorship = { verified: commit.commit.verification?.verified === true };
  if (commit.author !== null) out.login = commit.author.login;
  return out;
}

/**
 * Who authored each PR commit, as GitHub resolves and verifies it. A list at
 * the API's cap gets an unattributed entry, so it can never prove the PR holds
 * only the bot's commits.
 */
function authorships(commits: readonly CommitApi[]): CommitAuthorship[] {
  const out = commits.map(authorship);
  return commits.length >= PR_COMMIT_LIMIT ? [...out, { verified: false }] : out;
}

function authored(commit: CommitApi): AuthoredCommit {
  const out: AuthoredCommit = authorship(commit);
  if (commit.committer !== undefined && commit.committer !== null) {
    out.committer = commit.committer.login;
  }
  return out;
}

/** Who authored each PR commit. A failed read throws. */
export async function gatherCommits(target: PullRequestTarget): Promise<CommitAuthorship[]> {
  const commits = await readCommits(target);
  if (commits === null) throw new Error(`could not read ${commitsEndpoint(target)}`);
  return authorships(commits);
}

const TRAILER_KEY = 'co-authored-by:';

/**
 * One `Co-authored-by: <name> <<email>>` trailer line, or `undefined`. Parsed
 * by hand, since a commit message is anyone's text and a regex over it could
 * backtrack.
 */
function coAuthorOf(line: string): CoAuthor | undefined {
  const text = line.trim();
  if (!text.toLowerCase().startsWith(TRAILER_KEY) || !text.endsWith('>')) return undefined;
  const rest = text.slice(TRAILER_KEY.length);
  const open = rest.lastIndexOf('<');
  const email = rest.slice(open + 1, -1);
  if (open === -1 || email === '' || /[<>\s]/.test(email)) return undefined;
  return { name: rest.slice(0, open).trim(), email };
}

/** The `Co-authored-by` trailers in one commit message. */
export function coAuthorsOf(message: string): CoAuthor[] {
  return message.split(/\r?\n/).flatMap((line) => {
    const coAuthor = coAuthorOf(line);
    return coAuthor === undefined ? [] : [coAuthor];
  });
}

/**
 * Every `Co-authored-by` trailer on the PR's commits, for the `attribution`
 * check's agent signal. A failed read throws: an empty list would read as
 * "no agent co-authored this".
 */
export async function gatherCoAuthors(target: PullRequestTarget): Promise<CoAuthor[]> {
  const commits = await readCommits(target);
  if (commits === null) throw new Error(`could not read ${commitsEndpoint(target)}`);
  return commits.flatMap((commit) => coAuthorsOf(commit.commit.message ?? ''));
}

/** The latest `head_ref_force_pushed` event's actor and the head it pushed. */
function latestForcePush(events: readonly IssueEvent[]): AutoMergeFacts['headForcePush'] {
  let latest: IssueEvent | undefined;
  for (const event of events) {
    if (event.event !== 'head_ref_force_pushed' || Number.isNaN(Date.parse(event.created_at))) {
      continue;
    }
    if (latest === undefined || Date.parse(event.created_at) >= Date.parse(latest.created_at)) {
      latest = event;
    }
  }
  const actor = latest?.actor?.login;
  const sha = latest?.commit_id;
  if (actor === undefined || sha === undefined || sha === null) return undefined;
  return { actor, sha };
}

/** `read`'s result, or `null` when it fails or throws (a non-JSON body, say). */
async function soft<T>(read: Promise<T | null>): Promise<T | null> {
  try {
    return await read;
  } catch {
    return null;
  }
}

/**
 * On a Dependabot PR whose head moved past the record: the PR's commits, who
 * authored and committed both heads, and who force-pushed the current head,
 * to prove Dependabot made both heads. Each failed read leaves only its own
 * fact absent, which falls through to the fingerprint. Only a PR Dependabot
 * opened is read.
 */
export async function gatherDependabotRebuild(
  target: PullRequestTarget,
  autoMerge: AutoMergeFacts,
  armedSha: string,
  events: readonly IssueEvent[],
  author: string,
): Promise<void> {
  if (author !== DEPENDABOT_LOGIN) return;
  const forcePush = latestForcePush(events);
  if (forcePush !== undefined) autoMerge.headForcePush = forcePush;
  const [commits, armed] = await Promise.all([
    soft(readCommits(target)),
    soft(clientOf(target).getJson(`repos/${target.repo}/commits/${armedSha}`)),
  ]);
  if (commits !== null) {
    autoMerge.commits = authorships(commits);
    const head = commits.find((commit) => commit.sha === autoMerge.headSha);
    if (head !== undefined) autoMerge.headCommit = authored(head);
  }
  const armedCommit = armed as CommitApi | null;
  if (armedCommit?.sha === armedSha) autoMerge.armedCommit = authored(armedCommit);
}
