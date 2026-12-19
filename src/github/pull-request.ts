/**
 * The GitHub side of an evaluation: gather a PR's facts and apply the label
 * edits checks planned (the check-run itself is posted by ./check-run.ts).
 * Everything goes through the target's `GitHubClient` (./client.ts): the
 * vendored `gh` transport by default, or a token-backed fetch client.
 */
import { isWorkflowPath } from '../checks/ci-change/workflow-paths.js';
import { HEAD_BOUND_SIGN_OFFS, isHeadBound } from '../checks/built-in.js';
import { isManifestPath } from '../checks/title/sensitive-bump.js';
import { DEFAULT_STALE_UAT, parseStaleUat } from '../checks/uat/stale-mode.js';
import type { StaleUatMode } from '../checks/uat/stale-mode.js';
import type { PolicyEvaluation } from '../evaluate.js';
import type { ClientTarget } from './client.js';
import { clientOf } from './client.js';
import type { FileChange, OpenPullRequest, PullRequestBase, PullRequestFacts } from '../policy.js';
import { applyAutoMergeArm, gatherAutoMerge } from './auto-merge.js';
import type { AutoMergeApi } from './auto-merge.js';
import { gatherHeadCommittedAt, gatherHeadPushedAt } from './head-push.js';
import { gatherSignOffsCarryFrom, type CarryHead } from './sign-off-carry.js';
import { gatherSignOffs, removeStaleSignOffs } from './sign-offs.js';

export interface PullRequestTarget extends ClientTarget {
  repo: string;
  pr: number;
}

interface PrApiShape {
  title: string;
  body: string | null;
  draft: boolean;
  user: { login: string; type: string };
  head: { sha: string; ref: string };
  base: { ref: string; sha: string; repo: { default_branch: string } };
  labels: { name: string }[];
  /** `null` while auto-merge is off. */
  auto_merge?: AutoMergeApi | null;
}

interface ChangedFile {
  filename: string;
  status: string;
  /** Absent (or `null`) when the file was not renamed. */
  previous_filename?: string | null;
}

async function getJson<T>(target: PullRequestTarget, path: string): Promise<T> {
  const out = await clientOf(target).getJson(path);
  if (out === null) throw new Error(`GitHub call failed: GET ${path}`);
  return out as T;
}

/**
 * One file's raw text at a ref. Only called for a side the file list says
 * exists, so a failed read throws: treating it as "absent" would make a
 * modified workflow look newly added, and a new workflow is never a loosening.
 */
async function blob(target: PullRequestTarget, path: string, ref: string): Promise<string> {
  const out = await clientOf(target).getRaw(
    `repos/${target.repo}/contents/${path}?ref=${encodeURIComponent(ref)}`,
  );
  if (out === null) throw new Error(`could not read ${path} at ${ref}`);
  return out;
}

async function listFiles(target: PullRequestTarget): Promise<ChangedFile[]> {
  const out = await clientOf(target).list(`repos/${target.repo}/pulls/${target.pr}/files`);
  if (out === null) throw new Error(`could not list files of ${target.repo}#${target.pr}`);
  return out as ChangedFile[];
}

/**
 * The PR's base branch and the open PRs it heads. A stacked base is read from
 * the PR that heads it, since GitHub has no branch-level labels. The default
 * branch is never looked up. A failed lookup throws: an empty list would read as
 * "no PR heads this branch".
 */
async function gatherBase(target: PullRequestTarget, view: PrApiShape): Promise<PullRequestBase> {
  const branch = view.base.ref;
  const defaultBranch = view.base.repo.default_branch;
  if (branch === defaultBranch) return { branch, defaultBranch, headOf: [] };
  // A base branch always lives in the base repo, so its owner qualifies the head.
  const head = encodeURIComponent(`${target.repo.split('/')[0] ?? ''}:${branch}`);
  const out = await clientOf(target).list(
    `repos/${target.repo}/pulls?state=open&head=${head}&per_page=100`,
  );
  if (out === null) throw new Error(`could not list the open PRs heading ${branch}`);
  const headOf = (out as { number: number; labels: { name: string }[] }[]).map(
    (pull): OpenPullRequest => ({
      number: pull.number,
      labels: pull.labels.map((label) => label.name),
    }),
  );
  return { branch, defaultBranch, headOf };
}

/**
 * Set how far back a head-bound sign-off carries over, when one was applied
 * before the head was pushed. A failed read can't tell a stale sign-off from a
 * carried one, so it also drops `headCommittedAt`: the gate holds, but the
 * label stays on and the PR's next run tries again.
 */
async function gatherCarry(
  target: PullRequestTarget,
  facts: PullRequestFacts,
  head: CarryHead,
): Promise<void> {
  const pushed = facts.headPushedAt === undefined ? NaN : Date.parse(facts.headPushedAt);
  const older = facts.signOffs
    .filter(({ label }) => isHeadBound(label))
    .map(({ appliedAt }) => Date.parse(appliedAt ?? ''))
    .filter((applied) => !Number.isNaN(applied) && !(applied > pushed));
  if (older.length === 0) return;
  try {
    const oldest = new Date(Math.min(...older)).toISOString();
    const since = await gatherSignOffsCarryFrom(target, head, oldest);
    if (since !== undefined) facts.signOffsCarryFrom = since;
  } catch (error) {
    delete facts.headCommittedAt;
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(
      `::warning::could not tell whether the UAT sign-off on ${target.repo}#${target.pr} carries over, so it is kept but doesn't count: ${reason}`,
    );
  }
}

/**
 * Gather everything the checks judge. Workflow files and dependency manifests
 * are read at the **merge base**, not the base tip, so a change merged into the
 * base after this PR branched is not attributed to it.
 *
 * Pass the same `staleUat` as `selectChecks`, so a read that mode doesn't use is
 * never made and can't fail. Omitting it gathers what every mode needs.
 */
export async function gatherFacts(
  pullRequest: PullRequestTarget,
  options: { staleUat?: StaleUatMode } = {},
): Promise<{ facts: PullRequestFacts; headSha: string }> {
  const staleUat = parseStaleUat(options.staleUat ?? DEFAULT_STALE_UAT);
  const target = { ...pullRequest, client: clientOf(pullRequest) };
  const view = await getJson<PrApiShape>(target, `repos/${target.repo}/pulls/${target.pr}`);
  const headSha = view.head.sha;
  const files = await listFiles(target);
  const touches = (predicate: (path: string) => boolean) =>
    files.filter((file) => predicate(file.filename) || predicate(file.previous_filename ?? ''));
  const workflowFiles = touches(isWorkflowPath);
  const manifestFiles = touches(isManifestPath);

  let workflowChanges: FileChange[] = [];
  let manifestChanges: FileChange[] = [];
  if (workflowFiles.length > 0 || manifestFiles.length > 0) {
    const comparison = await getJson<{ merge_base_commit: { sha: string } }>(
      target,
      `repos/${target.repo}/compare/${view.base.ref}...${headSha}`,
    );
    const mergeBase = comparison.merge_base_commit.sha;
    const read = async (file: ChangedFile): Promise<FileChange> => ({
      path: file.filename,
      baseText:
        file.status === 'added'
          ? undefined
          : await blob(target, file.previous_filename ?? file.filename, mergeBase),
      headText: file.status === 'removed' ? undefined : await blob(target, file.filename, headSha),
    });
    workflowChanges = await Promise.all(workflowFiles.map(read));
    manifestChanges = await Promise.all(manifestFiles.map(read));
  }

  const labels = view.labels.map((label) => label.name);
  const facts: PullRequestFacts = {
    title: view.title,
    body: view.body ?? '',
    author: { login: view.user.login, type: view.user.type },
    base: await gatherBase(target, view),
    draft: view.draft,
    labels,
    // A rename's old path counts too: moving code into docs/ is not docs-only.
    changedFiles: files.flatMap((file) =>
      file.previous_filename === undefined || file.previous_filename === null
        ? [file.filename]
        : [file.previous_filename, file.filename],
    ),
    workflowChanges,
    manifestChanges,
    signOffs: await gatherSignOffs(target, labels),
  };
  const autoMerge = await gatherAutoMerge(target, view);
  if (autoMerge !== undefined) facts.autoMerge = autoMerge;
  // Only a head-bound sign-off needs the push time, so most PRs skip the reads.
  // With `disabled` no push makes one stale, so nothing needs it.
  if (staleUat !== 'disabled' && HEAD_BOUND_SIGN_OFFS.some((label) => labels.includes(label))) {
    const pushedAt = await gatherHeadPushedAt(target, headSha);
    if (pushedAt !== undefined) {
      facts.headPushedAt = pushedAt;
      // The commit time only bounds a known push time; without one it is unused.
      const committedAt = await gatherHeadCommittedAt(target, headSha);
      if (committedAt !== undefined) facts.headCommittedAt = committedAt;
    }
    if (staleUat === 'standard') {
      const head = { sha: headSha, ref: view.head.ref, baseRef: view.base.ref };
      await gatherCarry(target, facts, head);
    }
  }
  return { facts, headSha };
}

/**
 * The open PRs whose head is `sha`. An event such as `status` or
 * `workflow_run` carries a SHA, not a PR, so this is how a caller re-evaluates
 * on one. A PR whose head has since moved isn't returned: its newer head gets
 * its own run. A failed lookup throws.
 */
export async function openPullRequestsAtHead(
  target: ClientTarget & { repo: string },
  sha: string,
): Promise<number[]> {
  const endpoint = `repos/${target.repo}/commits/${sha}/pulls`;
  const out = await clientOf(target).list(endpoint);
  if (out === null) throw new Error(`could not read ${endpoint}`);
  return (out as { number: number; state: string; head: { sha: string } }[])
    .filter((pull) => pull.state === 'open' && pull.head.sha === sha)
    .map((pull) => pull.number);
}

/**
 * Apply the edits the checks planned: the labels this package owns, the stale
 * UAT sign-offs the `uat` check found, and the `auto-merge` check's arm record
 * (a marker comment this package owns).
 */
export async function applyLabelEdits(
  target: PullRequestTarget,
  evaluation: PolicyEvaluation,
): Promise<void> {
  const client = clientOf(target);
  if (evaluation.labelsToAdd.length > 0) {
    await client.addLabels(target.repo, target.pr, evaluation.labelsToAdd);
  }
  for (const label of evaluation.labelsToRemove) {
    await client.removeLabel(target.repo, target.pr, label);
  }
  // A hosted caller's own check can list any label here; only a UAT sign-off
  // is ever removed.
  const stale = (evaluation.staleSignOffs ?? []).filter(({ label }) => isHeadBound(label));
  await removeStaleSignOffs({ ...target, client }, stale);
  if (evaluation.autoMergeArm !== undefined) {
    await applyAutoMergeArm({ ...target, client }, evaluation.autoMergeArm);
  }
}
