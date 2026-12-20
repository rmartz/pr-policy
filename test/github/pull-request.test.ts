import { beforeEach, describe, expect, it, vi } from 'vitest';
import { github, pages, transports } from './fake-github.js';

// GitHub is a boundary: both transports read the same raw API responses from the
// fake, so each case runs once through `gh` and once through `fetch`.
vi.mock('../../src/lib/github.js', async () => {
  const fake = await import('./fake-github.js');
  return { ghCall: fake.fakeGhCall, ...fake.fakeLabels };
});

const { applyLabelEdits, gatherFacts, openPullRequestsAtHead } =
  await import('../../src/github/pull-request.js');
const { selectChecks } = await import('../../src/checks/index.js');
const { evaluatePolicy } = await import('../../src/evaluate.js');
const { markerBody } = await import('../../src/checks/auto-merge/marker.js');

const PR = {
  title: 'ci: tweak',
  body: null,
  draft: true,
  user: { login: 'dependabot[bot]', type: 'Bot' },
  head: { sha: 'head1', ref: 'feat' },
  base: { ref: 'main', repo: { default_branch: 'main' } },
  labels: [{ name: 'DevOps' }],
};

function labeled(name: string, login: string, at: string) {
  return { event: 'labeled', label: { name }, actor: { login, type: 'User' }, created_at: at };
}

beforeEach(() => {
  github.reset();
  github.responses.set('repos/o/r/pulls/7', PR);
  github.responses.set('repos/o/r/compare/main...head1', { merge_base_commit: { sha: 'base1' } });
});

describe.each(await transports())('gatherFacts over %s', (_name, makeClient) => {
  const target = () => ({ repo: 'o/r', pr: 7, client: makeClient() });

  it('reads workflow files at the merge base and the head', async () => {
    github.responses.set('repos/o/r/pulls/7/files', [
      { filename: '.github/workflows/ci.yml', status: 'modified' },
      { filename: 'src/a.ts', status: 'modified' },
    ]);
    github.responses.set('repos/o/r/contents/.github/workflows/ci.yml?ref=base1', 'on: push\n');
    github.responses.set('repos/o/r/contents/.github/workflows/ci.yml?ref=head1', 'on: [push]\n');
    const { facts, headSha } = await gatherFacts(target());
    expect(headSha).toBe('head1');
    expect(facts.labels).toEqual(['DevOps']);
    expect(facts.author).toEqual({ login: 'dependabot[bot]', type: 'Bot' });
    expect(facts.body).toBe(''); // a null description reads as empty, never absent
    expect(facts.draft).toBe(true);
    expect(facts.changedFiles).toEqual(['.github/workflows/ci.yml', 'src/a.ts']);
    expect(facts.workflowChanges).toEqual([
      { path: '.github/workflows/ci.yml', baseText: 'on: push\n', headText: 'on: [push]\n' },
    ]);
  });

  it("gathers a person's PR's head branch and commit co-authors", async () => {
    github.responses.set('repos/o/r/pulls/7', { ...PR, user: { login: 'me', type: 'User' } });
    github.responses.set('repos/o/r/pulls/7/files', []);
    github.responses.set(
      'repos/o/r/pulls/7/commits',
      pages(
        [
          {
            sha: 'a',
            author: null,
            commit: { message: 'x\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>' },
          },
        ],
        [
          {
            sha: 'b',
            author: null,
            commit: { message: 'y\n\nco-authored-by: Pat <pat@example.com>\n' },
          },
        ],
      ),
    );
    const { facts } = await gatherFacts(target());
    expect(facts.headRef).toBe('feat');
    expect(facts.coAuthors).toEqual([
      { name: 'Claude Opus 5.5', email: 'noreply@anthropic.com' },
      { name: 'Pat', email: 'pat@example.com' },
    ]);
  });

  it("fails closed when a person's PR's commits cannot be read", async () => {
    github.responses.set('repos/o/r/pulls/7', { ...PR, user: { login: 'me', type: 'User' } });
    github.responses.set('repos/o/r/pulls/7/files', []);
    await expect(gatherFacts(target())).rejects.toThrow('could not read repos/o/r/pulls/7/commits');
  });

  it("doesn't read the commits when the attribution check is off", async () => {
    github.responses.set('repos/o/r/pulls/7', { ...PR, user: { login: 'me', type: 'User' } });
    github.responses.set('repos/o/r/pulls/7/files', []);
    const { facts } = await gatherFacts(target(), { skipAttribution: true });
    expect(facts).not.toHaveProperty('coAuthors');
    expect(github.reads).not.toContain('repos/o/r/pulls/7/commits');
  });

  it("doesn't read a bot's PR's commits", async () => {
    github.responses.set('repos/o/r/pulls/7/files', []);
    const { facts } = await gatherFacts(target());
    expect(facts).not.toHaveProperty('coAuthors');
    expect(github.reads).not.toContain('repos/o/r/pulls/7/commits');
  });

  it('lists every page of changed files', async () => {
    github.responses.set(
      'repos/o/r/pulls/7/files',
      pages(
        [{ filename: 'src/a.ts', status: 'modified' }],
        [{ filename: 'src/b.ts', status: 'added' }],
      ),
    );
    const { facts } = await gatherFacts(target());
    expect(facts.changedFiles).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('fails closed when a side that should exist cannot be read', async () => {
    // A modified file whose base read fails must not be treated as newly added,
    // because a new workflow is never a loosening.
    github.responses.set('repos/o/r/pulls/7/files', [
      { filename: '.github/workflows/ci.yml', status: 'modified' },
    ]);
    github.responses.set('repos/o/r/contents/.github/workflows/ci.yml?ref=head1', 'on: push\n');
    await expect(gatherFacts(target())).rejects.toThrow('could not read .github/workflows/ci.yml');
  });

  it('fails closed when the PR itself cannot be read', async () => {
    github.responses.delete('repos/o/r/pulls/7');
    await expect(gatherFacts(target())).rejects.toThrow('GET repos/o/r/pulls/7');
  });

  it('reads changed dependency manifests on both sides', async () => {
    github.responses.set('repos/o/r/pulls/7/files', [
      { filename: 'package.json', status: 'modified' },
    ]);
    github.responses.set('repos/o/r/contents/package.json?ref=base1', '{"a":1}');
    github.responses.set('repos/o/r/contents/package.json?ref=head1', '{"a":2}');
    const { facts } = await gatherFacts(target());
    expect(facts.manifestChanges).toEqual([
      { path: 'package.json', baseText: '{"a":1}', headText: '{"a":2}' },
    ]);
  });

  it('lists both paths of a rename, so moving code into docs/ is not docs-only', async () => {
    github.responses.set('repos/o/r/pulls/7/files', [
      { filename: 'docs/a.md', status: 'renamed', previous_filename: 'src/a.ts' },
    ]);
    const { facts } = await gatherFacts(target());
    expect(facts.changedFiles).toEqual(['src/a.ts', 'docs/a.md']);
  });

  it('gathers who applied each sign-off label', async () => {
    github.responses.set('repos/o/r/pulls/7', { ...PR, labels: [{ name: 'UAT passed' }] });
    github.responses.set('repos/o/r/pulls/7/files', []);
    github.responses.set('repos/o/r/issues/7/events', [
      labeled('UAT passed', 'reed', '2026-10-01T13:00:00Z'),
    ]);
    github.responses.set('repos/o/r/collaborators/reed/permission', {
      permission: 'admin',
      role_name: 'admin',
    });
    github.responses.set('repos/o/r/commits/head1/check-suites', {
      check_suites: [{ created_at: '2026-10-01T12:00:00Z' }],
    });
    const { facts } = await gatherFacts(target());
    expect(facts.signOffs).toEqual([
      {
        label: 'UAT passed',
        appliedBy: { login: 'reed', type: 'User', permission: 'admin' },
        appliedAt: '2026-10-01T13:00:00Z',
      },
    ]);
  });

  it.each(['UAT passed', 'no UAT needed'])(
    'gathers when the head was pushed while `%s` is on the PR',
    async (label) => {
      github.responses.set('repos/o/r/pulls/7', { ...PR, labels: [{ name: label }] });
      github.responses.set('repos/o/r/pulls/7/files', []);
      github.responses.set('repos/o/r/issues/7/events', []);
      github.responses.set('repos/o/r/commits/head1/check-suites', {
        check_suites: [{ created_at: '2026-10-01T12:00:00Z' }],
      });
      const { facts } = await gatherFacts(target());
      expect(facts.headPushedAt).toBe('2026-10-01T12:00:00.000Z');
    },
  );

  it('gathers the head commit time, and leaves it absent when it cannot be read', async () => {
    github.responses.set('repos/o/r/pulls/7', { ...PR, labels: [{ name: 'UAT passed' }] });
    github.responses.set('repos/o/r/pulls/7/files', []);
    github.responses.set('repos/o/r/issues/7/events', []);
    github.responses.set('repos/o/r/commits/head1/check-suites', {
      check_suites: [{ created_at: '2026-10-01T12:00:00Z' }],
    });
    expect((await gatherFacts(target())).facts.headCommittedAt).toBeUndefined();
    github.responses.set('repos/o/r/git/commits/head1', {
      committer: { date: '2026-10-01T11:59:00Z' },
    });
    expect((await gatherFacts(target())).facts.headCommittedAt).toBe('2026-10-01T11:59:00Z');
  });

  it('skips the head commit read when the push time is unknown', async () => {
    github.responses.set('repos/o/r/pulls/7', { ...PR, labels: [{ name: 'UAT passed' }] });
    github.responses.set('repos/o/r/pulls/7/files', []);
    github.responses.set('repos/o/r/issues/7/events', []);
    github.responses.set('repos/o/r/commits/head1/check-suites', { check_suites: [] });
    github.responses.set('repos/o/r/git/commits/head1', {
      committer: { date: '2026-10-01T11:59:00Z' },
    });
    const { facts } = await gatherFacts(target());
    expect(facts.headPushedAt).toBeUndefined();
    expect(facts.headCommittedAt).toBeUndefined();
    expect(github.reads).not.toContain('repos/o/r/git/commits/head1');
  });

  describe('with a sign-off applied before the head was pushed', () => {
    beforeEach(() => {
      const responses: Record<string, unknown> = {
        'pulls/7': { ...PR, labels: [{ name: 'UAT passed' }] },
        'pulls/7/files': [],
        'issues/7/events': [labeled('UAT passed', 'reed', '2026-10-01T11:30:00Z')],
        'commits/head1/check-suites': { check_suites: [{ created_at: '2026-10-01T12:00:00Z' }] },
        'commits/tested/check-suites': {
          check_suites: [{ created_at: '2026-10-01T11:00:00Z', head_branch: 'feat' }],
        },
        'git/commits/head1': {
          committer: { date: '2026-10-01T11:59:00Z' },
          tree: { sha: 't1' },
          parents: [{ sha: 'tested' }],
        },
        'git/commits/tested': { tree: { sha: 't1' }, parents: [] },
      };
      for (const [path, value] of Object.entries(responses)) {
        github.responses.set(`repos/o/r/${path}`, value);
      }
    });

    it('gathers the push time of the head it carries over from', async () => {
      const { facts } = await gatherFacts(target());
      expect(facts.signOffsCarryFrom).toBe('2026-10-01T11:00:00.000Z');
      expect(facts.headCommittedAt).toBe('2026-10-01T11:59:00Z');
    });

    it('keeps the label, with a warning, when a read fails', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      github.responses.delete('repos/o/r/git/commits/tested');
      const { facts } = await gatherFacts(target());
      expect(facts.signOffsCarryFrom).toBeUndefined();
      expect(facts.signOffsCarryUnknown).toBe(true);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('carries over'));
      warn.mockRestore();
    });

    it('reaches back to the older of two sign-offs', async () => {
      const labels = [{ name: 'UAT passed' }, { name: 'no UAT needed' }];
      github.responses.set('repos/o/r/pulls/7', { ...PR, labels });
      github.responses.set('repos/o/r/issues/7/events', [
        labeled('UAT passed', 'reed', '2026-10-01T10:30:00Z'),
        labeled('no UAT needed', 'reed', '2026-10-01T11:30:00Z'),
      ]);
      github.responses.set('repos/o/r/git/commits/tested', {
        tree: { sha: 't1' },
        parents: [{ sha: 'first' }],
      });
      github.responses.set('repos/o/r/git/commits/first', { tree: { sha: 't1' }, parents: [] });
      github.responses.set('repos/o/r/commits/first/check-suites', {
        check_suites: [{ created_at: '2026-10-01T10:00:00Z', head_branch: 'feat' }],
      });
      const { facts } = await gatherFacts(target());
      expect(facts.signOffsCarryFrom).toBe('2026-10-01T10:00:00.000Z');
    });

    it('reads no history when the sign-off is newer than the head', async () => {
      github.responses.set('repos/o/r/issues/7/events', [
        labeled('UAT passed', 'reed', '2026-10-01T12:30:00Z'),
      ]);
      const { facts } = await gatherFacts(target());
      expect(facts.signOffsCarryFrom).toBeUndefined();
      expect(github.reads).not.toContain('repos/o/r/git/commits/tested');
    });

    it.each([
      ['standard', 'hold', false],
      ['strict', 'hold', true],
      ['disabled', 'info', false],
    ] as const)(
      '%s, when that read fails: %s, label removed: %s',
      async (staleUat, effect, removed) => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        github.responses.set('repos/o/r/pulls/7/files', [
          { filename: 'src/a.ts', status: 'added' },
        ]);
        github.responses.set('repos/o/r/collaborators/reed/permission', { permission: 'admin' });
        github.responses.delete('repos/o/r/git/commits/tested');
        const { facts } = await gatherFacts(target());
        const evaluation = await evaluatePolicy(facts, selectChecks({ staleUat }));
        await applyLabelEdits(target(), evaluation);
        const uat = evaluation.findings.find((finding) => finding.check === 'uat');
        expect(uat?.effect).toBe(effect);
        const deletion = expect.objectContaining({
          method: 'DELETE',
          path: 'repos/o/r/issues/7/labels/UAT%20passed',
        });
        if (removed) expect(github.writes).toContainEqual(deletion);
        else expect(github.writes).not.toContainEqual(deletion);
        warn.mockRestore();
      },
    );
  });

  it('skips the push-time reads when no head-bound sign-off is on the PR', async () => {
    github.responses.set('repos/o/r/pulls/7', { ...PR, labels: [{ name: 'contained break' }] });
    github.responses.set('repos/o/r/pulls/7/files', []);
    github.responses.set('repos/o/r/issues/7/events', []);
    const { facts } = await gatherFacts(target());
    expect(facts.headPushedAt).toBeUndefined();
    expect(facts.headCommittedAt).toBeUndefined();
  });

  it('gathers a person-enabled auto-merge, with the head push time it arms against', async () => {
    github.responses.set('repos/o/r/pulls/7', {
      ...PR,
      auto_merge: { enabled_by: { login: 'reed', type: 'User' } },
    });
    github.responses.set('repos/o/r/pulls/7/files', []);
    github.responses.set('repos/o/r/issues/7/events', [
      { event: 'auto_squash_enabled', created_at: '2026-10-01T13:00:00Z' },
    ]);
    github.responses.set('repos/o/r/issues/7/comments', []);
    github.responses.set('repos/o/r/commits/head1/check-suites', {
      check_suites: [{ created_at: '2026-10-01T12:00:00Z' }],
    });
    const { facts } = await gatherFacts(target());
    expect(facts.autoMerge).toEqual({
      enabledBy: { login: 'reed', type: 'User' },
      enabledAt: '2026-10-01T13:00:00Z',
      headSha: 'head1',
      headPushedAt: '2026-10-01T12:00:00.000Z',
    });
    // The UAT push time is a separate fact, read only for a head-bound sign-off.
    expect(facts.headPushedAt).toBeUndefined();
  });

  it('skips the push-time reads for a bot PR a bot armed', async () => {
    github.responses.set('repos/o/r/pulls/7', {
      ...PR,
      auto_merge: { enabled_by: { login: 'merge-bot[bot]', type: 'Bot' } },
    });
    github.responses.set('repos/o/r/pulls/7/files', []);
    github.responses.set('repos/o/r/pulls/7/commits', [
      { author: { login: 'dependabot[bot]' }, commit: { verification: { verified: true } } },
    ]);
    const { facts } = await gatherFacts(target());
    expect(facts.autoMerge?.enabledBy.type).toBe('Bot');
    expect(facts.autoMerge?.headPushedAt).toBeUndefined();
  });

  it('gathers a default base without looking up the PRs it heads', async () => {
    github.responses.set('repos/o/r/pulls/7/files', []);
    const { facts } = await gatherFacts(target());
    expect(facts.base).toEqual({ branch: 'main', defaultBranch: 'main', headOf: [] });
  });

  it('gathers the open PRs heading a stacked base', async () => {
    github.responses.set('repos/o/r/pulls/7', {
      ...PR,
      base: { ref: 'feature/big', repo: { default_branch: 'main' } },
    });
    github.responses.set('repos/o/r/pulls/7/files', []);
    github.responses.set('repos/o/r/pulls?state=open&head=o%3Afeature%2Fbig&per_page=100', [
      { number: 12, labels: [{ name: 'Epic' }] },
    ]);
    const { facts } = await gatherFacts(target());
    expect(facts.base).toEqual({
      branch: 'feature/big',
      defaultBranch: 'main',
      headOf: [{ number: 12, labels: ['Epic'] }],
    });
  });

  it('fails closed when the PRs heading a stacked base cannot be listed', async () => {
    // An empty list would read as "no PR heads this branch", a different verdict.
    github.responses.set('repos/o/r/pulls/7', {
      ...PR,
      base: { ref: 'feature/big', repo: { default_branch: 'main' } },
    });
    github.responses.set('repos/o/r/pulls/7/files', []);
    await expect(gatherFacts(target())).rejects.toThrow('open PRs heading feature/big');
  });

  it('skips the merge-base lookup when no workflow file or manifest changed', async () => {
    github.responses.delete('repos/o/r/compare/main...head1');
    github.responses.set('repos/o/r/pulls/7/files', [{ filename: 'src/a.ts', status: 'added' }]);
    const { facts } = await gatherFacts(target());
    expect(facts.workflowChanges).toEqual([]);
  });
});

describe.each(await transports())('openPullRequestsAtHead over %s', (_name, makeClient) => {
  it('returns the open PRs whose head is still the SHA', async () => {
    github.responses.set('repos/o/r/commits/sha1/pulls', [
      { number: 3, state: 'open', head: { sha: 'sha1' } },
      { number: 4, state: 'closed', head: { sha: 'sha1' } },
      { number: 5, state: 'open', head: { sha: 'moved' } },
    ]);
    const prs = await openPullRequestsAtHead({ repo: 'o/r', client: makeClient() }, 'sha1');
    expect(prs).toEqual([3]);
  });

  it('throws when the lookup fails', async () => {
    await expect(
      openPullRequestsAtHead({ repo: 'o/r', client: makeClient() }, 'sha1'),
    ).rejects.toThrow('could not read repos/o/r/commits/sha1/pulls');
  });
});

describe.each(await transports())('applyLabelEdits over %s', (_name, makeClient) => {
  it('adds the planned labels and removes the planned removals', async () => {
    await applyLabelEdits(
      { repo: 'o/r', pr: 7, client: makeClient() },
      {
        outcome: 'pending',
        title: 't',
        summary: 's',
        findings: [],
        labelsToAdd: ['CI approval needed'],
        labelsToRemove: ['old label'],
      },
    );
    expect(github.writes).toEqual([
      {
        method: 'POST',
        path: 'repos/o/r/issues/7/labels',
        body: { labels: ['CI approval needed'] },
      },
      { method: 'DELETE', path: 'repos/o/r/issues/7/labels/old%20label', body: undefined },
    ]);
  });

  const evaluation = (staleSignOffs: { label: string; appliedAt: string }[]) => ({
    outcome: 'pending' as const,
    title: 't',
    summary: 's',
    findings: [],
    labelsToAdd: [],
    labelsToRemove: [],
    staleSignOffs,
  });
  const labeled = (label: string, at: string) => ({
    event: 'labeled',
    label: { name: label },
    actor: { login: 'reed', type: 'User' },
    created_at: at,
  });
  const STALE = '2026-10-01T11:30:00Z';
  const FRESH = '2026-10-01T12:30:00Z';

  it('removes a stale sign-off whose judged application is still its latest', async () => {
    github.responses.set('repos/o/r/issues/7/events', [labeled('UAT passed', STALE)]);
    await applyLabelEdits(
      { repo: 'o/r', pr: 7, client: makeClient() },
      evaluation([{ label: 'UAT passed', appliedAt: STALE }]),
    );
    expect(github.writes).toEqual([
      { method: 'DELETE', path: 'repos/o/r/issues/7/labels/UAT%20passed', body: undefined },
    ]);
  });

  it('keeps a sign-off a person applied again after the facts were read', async () => {
    github.responses.set('repos/o/r/issues/7/events', [
      labeled('UAT passed', STALE),
      labeled('UAT passed', FRESH),
    ]);
    await applyLabelEdits(
      { repo: 'o/r', pr: 7, client: makeClient() },
      evaluation([{ label: 'UAT passed', appliedAt: STALE }]),
    );
    expect(github.writes).toEqual([]);
  });

  it('removes nothing, and warns, when the label events cannot be re-read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await applyLabelEdits(
      { repo: 'o/r', pr: 7, client: makeClient() },
      evaluation([{ label: 'no UAT needed', appliedAt: STALE }]),
    );
    expect(github.writes).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('`no UAT needed` was not removed'));
    warn.mockRestore();
  });

  it('removes only the stale sign-off nobody applied again', async () => {
    github.responses.set('repos/o/r/issues/7/events', [
      labeled('UAT passed', STALE),
      labeled('no UAT needed', STALE),
      labeled('UAT passed', FRESH),
    ]);
    await applyLabelEdits(
      { repo: 'o/r', pr: 7, client: makeClient() },
      evaluation([
        { label: 'UAT passed', appliedAt: STALE },
        { label: 'no UAT needed', appliedAt: STALE },
      ]),
    );
    expect(github.writes).toEqual([
      { method: 'DELETE', path: 'repos/o/r/issues/7/labels/no%20UAT%20needed', body: undefined },
    ]);
  });

  it('never removes a label that is not a UAT sign-off, whatever a check lists', async () => {
    github.responses.set('repos/o/r/issues/7/events', [labeled('CI change approved', STALE)]);
    await applyLabelEdits(
      { repo: 'o/r', pr: 7, client: makeClient() },
      evaluation([{ label: 'CI change approved', appliedAt: STALE }]),
    );
    expect(github.reads).toEqual([]);
    expect(github.writes).toEqual([]);
  });

  it('reads nothing when there is no stale sign-off', async () => {
    await applyLabelEdits({ repo: 'o/r', pr: 7, client: makeClient() }, evaluation([]));
    expect(github.reads).toEqual([]);
    expect(github.writes).toEqual([]);
  });

  it('records the auto-merge arm a check asked for', async () => {
    const sha = 'f'.repeat(40);
    github.responses.set('repos/o/r/issues/7/comments', []);
    await applyLabelEdits(
      { repo: 'o/r', pr: 7, client: makeClient() },
      {
        outcome: 'success',
        title: 't',
        summary: 's',
        findings: [],
        labelsToAdd: [],
        labelsToRemove: [],
        autoMergeArm: sha,
      },
    );
    expect(github.writes).toEqual([
      { method: 'POST', path: 'repos/o/r/issues/7/comments', body: { body: markerBody(sha) } },
    ]);
  });
});
