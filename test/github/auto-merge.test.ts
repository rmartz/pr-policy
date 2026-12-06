import { beforeEach, describe, expect, it, vi } from 'vitest';
import { github, transports } from './fake-github.js';

// GitHub is a boundary: both transports read the same raw API responses.
vi.mock('../../src/lib/github.js', async () => {
  const fake = await import('./fake-github.js');
  return { ghCall: fake.fakeGhCall, ...fake.fakeLabels };
});

const { applyAutoMergeArm, gatherAutoMerge } = await import('../../src/github/auto-merge.js');
const { changeFingerprint } = await import('../../src/checks/auto-merge/fingerprint.js');
const { decideAutoMerge, isBotArmed } = await import('../../src/checks/auto-merge/index.js');
const { markerBody } = await import('../../src/checks/auto-merge/marker.js');

const ARMED = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const BASE = 'c'.repeat(40);
const EVENTS = 'repos/o/r/issues/7/events';
const COMMENTS = 'repos/o/r/issues/7/comments';
const COMMITS = 'repos/o/r/pulls/7/commits';
const SUITES = `repos/o/r/commits/${'b'.repeat(40)}/check-suites`;
const SELF = 'github-actions[bot]';

const person = { login: 'someone', type: 'User' };
const dependabot = { login: 'dependabot[bot]', type: 'Bot' };
const mergeBot = { login: 'merge-bot[bot]', type: 'Bot' };
const view = (
  enabledBy: { login: string; type: string } | null = person,
  user: { login: string; type: string } = person,
) => ({
  auto_merge: { enabled_by: enabledBy },
  user,
  head: { sha: HEAD },
  base: { sha: BASE },
});

function comment(
  id: number,
  body: string,
  at: string,
  extra: { login?: string; type?: string; updated_at?: string } = {},
) {
  return {
    id,
    body,
    user: { login: extra.login ?? SELF, type: extra.type ?? 'Bot' },
    created_at: at,
    updated_at: extra.updated_at ?? at,
  };
}

/** pr-policy's own commit status on `sha`, posted by `login`. */
function postedBy(sha: string, login = SELF) {
  github.responses.set(`repos/o/r/commits/${sha}/statuses`, [
    { context: 'pr-policy', creator: { login, type: 'Bot' } },
  ]);
}

const commit = (login: string | null, verified = true, sha = HEAD) => ({
  sha,
  author: login === null ? null : { login },
  committer: { login: 'web-flow' },
  // Dependabot leaves this block stale when a force-push moves the versions,
  // so the check never reads the message.
  commit: { message: 'Bump foo\n\n---\nupdated-dependencies: []\n...', verification: { verified } },
});
const enabled = (at: string, event = 'auto_squash_enabled') => ({ event, created_at: at });
const files = (line: string) => ({
  files: [{ filename: 'src/a.ts', status: 'modified', sha: 'x', patch: `@@ -1 +1 @@\n${line}` }],
});

beforeEach(() => {
  github.reset();
  // With no trusted record, rule 2 reads the head's own check suites.
  github.responses.set(SUITES, { check_suites: [] });
});

describe.each(await transports())('gatherAutoMerge over %s', (_name, makeClient) => {
  const target = () => ({ repo: 'o/r', pr: 7, client: makeClient() });

  it('is absent, reading nothing, while auto-merge is off', async () => {
    const off = { ...view(), auto_merge: null };
    expect(await gatherAutoMerge(target(), off)).toBeUndefined();
    expect(github.reads).toEqual([]);
  });

  it('reads only the commits of a bot PR a bot armed, when they are all its verified work', async () => {
    github.responses.set(COMMITS, [commit('dependabot[bot]')]);
    expect(await gatherAutoMerge(target(), view(mergeBot, dependabot))).toEqual({
      enabledBy: mergeBot,
      headSha: HEAD,
      commits: [{ login: 'dependabot[bot]', verified: true }],
    });
    expect(github.reads).toEqual([COMMITS]);
  });

  it('guards a bot PR a bot armed once someone else pushes onto it', async () => {
    github.responses.set(COMMITS, [commit('dependabot[bot]'), commit('someone'), commit(null)]);
    github.responses.set(EVENTS, [enabled('2026-11-01T11:00:00Z')]);
    github.responses.set(COMMENTS, []);
    const facts = await gatherAutoMerge(target(), view(mergeBot, dependabot));
    expect(facts?.commits).toEqual([
      { login: 'dependabot[bot]', verified: true },
      { login: 'someone', verified: true },
      { verified: true },
    ]);
    expect(facts?.enabledAt).toBe('2026-11-01T11:00:00Z');
  });

  it('reads an unknown enabler as a person, so the guard still applies', async () => {
    github.responses.set(EVENTS, []);
    const facts = await gatherAutoMerge(target(), view(null));
    expect(facts?.enabledBy.type).toBe('unknown');
    expect(facts?.enabledAt).toBeUndefined();
  });

  it('takes the latest enable event, whatever the merge method', async () => {
    github.responses.set(EVENTS, [
      enabled('2026-11-01T10:00:00Z', 'auto_merge_enabled'),
      { event: 'auto_merge_disabled', created_at: '2026-11-01T10:30:00Z' },
      enabled('2026-11-01T11:00:00Z', 'auto_rebase_enabled'),
      { event: 'labeled', created_at: '2026-11-01T12:00:00Z' },
    ]);
    github.responses.set(COMMENTS, []);
    const facts = await gatherAutoMerge(target(), view());
    expect(facts?.enabledAt).toBe('2026-11-01T11:00:00Z');
    expect(facts?.armed).toBeUndefined();
  });

  it('trusts only the latest unedited marker from the bot that posts pr-policy’s status', async () => {
    github.responses.set(EVENTS, [enabled('2026-11-01T11:00:00Z')]);
    github.responses.set(COMMENTS, [
      comment(1, markerBody(HEAD), '2026-11-01T11:00:05Z'),
      // A person can't author as a bot, so their copy of a marker is ignored.
      comment(2, markerBody(ARMED), '2026-11-01T11:10:00Z', { type: 'User' }),
      // A bot marker edited since it was posted is ignored.
      comment(3, markerBody(ARMED), '2026-11-01T11:20:00Z', { updated_at: '2026-11-01T11:30:00Z' }),
      // Another bot (one that echoes user text) isn't pr-policy, so it is ignored.
      comment(4, markerBody(ARMED), '2026-11-01T11:25:00Z', { login: 'assistant[bot]' }),
      comment(5, 'LGTM', '2026-11-01T11:40:00Z'),
    ]);
    postedBy(HEAD);
    postedBy(ARMED);
    const facts = await gatherAutoMerge(target(), view());
    expect(facts?.armed).toEqual({ sha: HEAD, at: '2026-11-01T11:00:05Z' });
    // The record names the head, so no change is compared.
    expect(facts?.armedChange).toBeUndefined();
    expect(github.reads.some((path) => path.includes('/compare/'))).toBe(false);
  });

  it('falls back past a newer marker with no status to the newest trusted one', async () => {
    github.responses.set(EVENTS, [enabled('2026-11-01T11:00:00Z')]);
    github.responses.set(COMMENTS, [
      comment(1, markerBody(ARMED), '2026-11-01T11:00:05Z'),
      comment(2, markerBody(HEAD), '2026-11-01T11:30:00Z'),
    ]);
    github.responses.set(`repos/o/r/commits/${HEAD}/statuses`, []);
    postedBy(ARMED);
    github.responses.set(`repos/o/r/compare/${BASE}...${ARMED}`, files('+one'));
    github.responses.set(`repos/o/r/compare/${BASE}...${HEAD}`, files('+one'));
    const facts = await gatherAutoMerge(target(), view());
    expect(facts?.armed).toEqual({ sha: ARMED, at: '2026-11-01T11:00:05Z' });
    expect(facts?.armedChange).toBe(facts?.headChange);
  });

  it('withholds the exemption when the commit list may be truncated at 250', async () => {
    github.responses.set(
      COMMITS,
      Array.from({ length: 250 }, () => commit('dependabot[bot]')),
    );
    github.responses.set(EVENTS, []);
    const facts = await gatherAutoMerge(target(), view(mergeBot, dependabot));
    expect(facts?.commits?.at(-1)).toEqual({ verified: false });
    expect(facts !== undefined && isBotArmed(facts, dependabot)).toBe(false);
    // Not exempt, so gathering carries on to the guard's reads.
    expect(github.reads).toContain(EVENTS);
  });

  it('ignores a marker whose SHA has no pr-policy status from its author', async () => {
    github.responses.set(EVENTS, [enabled('2026-11-01T11:00:00Z')]);
    github.responses.set(COMMENTS, [comment(1, markerBody(ARMED), '2026-11-01T11:00:05Z')]);
    github.responses.set(`repos/o/r/commits/${ARMED}/statuses`, [
      { context: 'ci', creator: { login: SELF, type: 'Bot' } },
      { context: 'pr-policy', creator: { login: 'someone', type: 'User' } },
    ]);
    expect((await gatherAutoMerge(target(), view()))?.armed).toBeUndefined();
  });

  it('fingerprints both heads from their merge bases with the base tip when the head has moved', async () => {
    github.responses.set(EVENTS, [enabled('2026-11-01T11:00:00Z')]);
    github.responses.set(COMMENTS, [comment(1, markerBody(ARMED), '2026-11-01T11:00:05Z')]);
    postedBy(ARMED);
    github.responses.set(`repos/o/r/compare/${BASE}...${ARMED}`, files('+one'));
    github.responses.set(`repos/o/r/compare/${BASE}...${HEAD}`, files('+two'));
    const facts = await gatherAutoMerge(target(), view());
    expect(facts?.armedChange).toBe(changeFingerprint(files('+one').files));
    expect(facts?.headChange).toBe(changeFingerprint(files('+two').files));
  });

  it('leaves a change absent when its comparison cannot be read', async () => {
    github.responses.set(EVENTS, [enabled('2026-11-01T11:00:00Z')]);
    github.responses.set(COMMENTS, [comment(1, markerBody(ARMED), '2026-11-01T11:00:05Z')]);
    postedBy(ARMED);
    github.responses.set(`repos/o/r/compare/${BASE}...${HEAD}`, files('+two'));
    const facts = await gatherAutoMerge(target(), view());
    expect(facts?.armedChange).toBeUndefined();
    expect(facts?.headChange).toBeDefined();
  });

  describe('on a Dependabot PR a person armed, once the head has moved', () => {
    const forcePushed = (actor: string, sha: string, at = '2026-11-01T12:00:00Z') => ({
      event: 'head_ref_force_pushed',
      created_at: at,
      actor: { login: actor },
      commit_id: sha,
    });
    /** A Dependabot head setting foo to `version`, its lockfile resolving bar to `resolved`. */
    const bumpAt = (sha: string, version: string, resolved: string, context: string) =>
      github.responses.set(`repos/o/r/compare/${BASE}...${sha}`, {
        files: [
          {
            filename: 'package.json',
            status: 'modified',
            sha: `pkg-${sha}`,
            patch: `@@ -3,2 +3,2 @@\n ${context}\n-  "foo": "^1.0.0",\n+  "foo": "^${version}",`,
          },
          {
            filename: 'pnpm-lock.yaml',
            status: 'modified',
            sha: `lock-${sha}`,
            patch: `@@ -9 +9 @@\n ${context}\n+  foo@${version}\n+  bar@${resolved}`,
          },
        ],
      });
    /** Armed at foo 2.0.0; Dependabot force-pushed a head at `version`, re-resolving bar. */
    const moved = (version = '2.0.0') => {
      github.responses.set(EVENTS, [
        enabled('2026-11-01T11:00:00Z'),
        forcePushed('someone', ARMED, '2026-11-01T10:00:00Z'),
        forcePushed('dependabot[bot]', HEAD),
      ]);
      github.responses.set(COMMENTS, [comment(1, markerBody(ARMED), '2026-11-01T11:00:05Z')]);
      postedBy(ARMED);
      bumpAt(ARMED, '2.0.0', '7.6.0', '"name": "app",');
      bumpAt(HEAD, version, '7.6.1', '"private": true,');
    };
    const ARMED_COMMIT = `repos/o/r/commits/${ARMED}`;
    const commitsRead = () => {
      github.responses.set(COMMITS, [commit('dependabot[bot]', true, HEAD)]);
      github.responses.set(ARMED_COMMIT, commit('dependabot[bot]', true, ARMED));
    };
    const pr = (facts: Awaited<ReturnType<typeof gatherAutoMerge>>) => ({
      title: 'chore(deps): bump foo',
      labels: [],
      changedFiles: [],
      workflowChanges: [],
      manifestChanges: [],
      signOffs: [],
      author: dependabot,
      ...(facts === undefined ? {} : { autoMerge: facts }),
    });

    it('re-arms a same-version rebase that re-resolved the lockfile', async () => {
      moved();
      commitsRead();
      const facts = await gatherAutoMerge(target(), view(person, dependabot));
      expect(facts?.armedChange).not.toBe(facts?.headChange);
      expect(facts?.armedLines).toBe(facts?.headLines);
      expect(facts?.headForcePush).toEqual({ actor: 'dependabot[bot]', sha: HEAD });
      expect(facts?.armedCommit).toEqual({
        login: 'dependabot[bot]',
        verified: true,
        committer: 'web-flow',
      });
      expect(facts?.headCommit?.committer).toBe('web-flow');
      expect(facts?.commits).toEqual([{ login: 'dependabot[bot]', verified: true }]);
      expect(decideAutoMerge(pr(facts)).autoMergeArm).toBe(HEAD);
    });

    it('blocks a force-push to a newer version, though the commit message is unchanged', async () => {
      // rmartz/personal-budget#623: the updated-dependencies block stayed the
      // same while package.json moved to a newer release.
      moved('2.0.1');
      commitsRead();
      const facts = await gatherAutoMerge(target(), view(person, dependabot));
      expect(decideAutoMerge(pr(facts)).findings.map((finding) => finding.effect)).toEqual([
        'block',
      ]);
    });

    it('leaves the commits absent when they cannot be read, so the fingerprint decides', async () => {
      moved();
      const facts = await gatherAutoMerge(target(), view(person, dependabot));
      expect(facts?.armedCommit).toBeUndefined();
      expect(facts?.headCommit).toBeUndefined();
      expect(facts?.commits).toBeUndefined();
    });

    it('reads each commit on its own, so one failing leaves only its fact absent', async () => {
      moved();
      commitsRead();
      github.responses.delete(ARMED_COMMIT);
      const noArmed = await gatherAutoMerge(target(), view(person, dependabot));
      expect(noArmed?.armedCommit).toBeUndefined();
      expect(noArmed?.headCommit).toBeDefined();
      commitsRead();
      github.responses.delete(COMMITS);
      const noHead = await gatherAutoMerge(target(), view(person, dependabot));
      expect(noHead?.headCommit).toBeUndefined();
      expect(noHead?.armedCommit).toBeDefined();
    });

    it('leaves the commits absent when a read throws on a non-JSON body', async () => {
      moved();
      github.responses.set(COMMITS, 'not json');
      github.responses.set(ARMED_COMMIT, 'not json');
      const facts = await gatherAutoMerge(target(), view(person, dependabot));
      expect(facts?.headCommit).toBeUndefined();
      expect(facts?.armedCommit).toBeUndefined();
    });

    it('leaves a commit absent when the response names another SHA', async () => {
      moved();
      github.responses.set(COMMITS, [commit('dependabot[bot]', true, ARMED)]);
      github.responses.set(ARMED_COMMIT, commit('dependabot[bot]', true, HEAD));
      const facts = await gatherAutoMerge(target(), view(person, dependabot));
      expect(facts?.headCommit).toBeUndefined();
      expect(facts?.armedCommit).toBeUndefined();
    });

    it('blocks a head a person force-pushed, even with the same lines', async () => {
      moved();
      commitsRead();
      github.responses.set(EVENTS, [
        enabled('2026-11-01T11:00:00Z'),
        forcePushed('dependabot[bot]', ARMED, '2026-11-01T10:00:00Z'),
        forcePushed('someone', HEAD),
      ]);
      const facts = await gatherAutoMerge(target(), view(person, dependabot));
      expect(facts?.headForcePush).toEqual({ actor: 'someone', sha: HEAD });
      expect(decideAutoMerge(pr(facts)).findings.map((finding) => finding.effect)).toEqual([
        'block',
      ]);
    });

    it('reads no commits on a person’s PR', async () => {
      moved();
      const facts = await gatherAutoMerge(target(), view());
      expect(facts?.armedCommit).toBeUndefined();
      expect(github.reads).not.toContain(COMMITS);
      expect(github.reads).not.toContain(ARMED_COMMIT);
    });
  });

  it('reads the head push time only from its own check suite, not an older force push', async () => {
    github.responses.set(EVENTS, [
      { event: 'head_ref_force_pushed', created_at: '2026-11-01T10:00:00Z' },
      enabled('2026-11-01T11:00:00Z'),
    ]);
    github.responses.set(COMMENTS, []);
    expect((await gatherAutoMerge(target(), view()))?.headPushedAt).toBeUndefined();
    github.responses.set(SUITES, { check_suites: [{ created_at: '2026-11-01T12:00:00Z' }] });
    expect((await gatherAutoMerge(target(), view()))?.headPushedAt).toBe(
      '2026-11-01T12:00:00.000Z',
    );
  });

  it('ignores a record older than the latest enable, without comparing', async () => {
    github.responses.set(EVENTS, [enabled('2026-11-01T12:00:00Z')]);
    github.responses.set(COMMENTS, [comment(1, markerBody(ARMED), '2026-11-01T11:00:05Z')]);
    postedBy(ARMED);
    const facts = await gatherAutoMerge(target(), view());
    expect(facts?.armed).toBeUndefined();
    expect(github.reads.some((path) => path.includes('/compare/'))).toBe(false);
  });

  it('throws when a read the decision rests on fails, rather than guessing', async () => {
    await expect(gatherAutoMerge(target(), view())).rejects.toThrow(`could not read ${EVENTS}`);
    github.responses.set(EVENTS, [enabled('2026-11-01T11:00:00Z')]);
    await expect(gatherAutoMerge(target(), view())).rejects.toThrow(`could not read ${COMMENTS}`);
    github.responses.set(COMMENTS, [comment(1, markerBody(ARMED), '2026-11-01T11:00:05Z')]);
    await expect(gatherAutoMerge(target(), view())).rejects.toThrow('statuses');
    await expect(gatherAutoMerge(target(), view(mergeBot, dependabot))).rejects.toThrow(
      `could not read ${COMMITS}`,
    );
  });
});

describe.each(await transports())('applyAutoMergeArm over %s', (_name, makeClient) => {
  const target = () => ({ repo: 'o/r', pr: 7, client: makeClient() });

  it('posts a new marker, then deletes its own older markers but the newest trusted one', async () => {
    const OLDEST = 'd'.repeat(40);
    const UNTRUSTED = 'e'.repeat(40);
    github.responses.set(COMMENTS, [
      comment(0, markerBody(OLDEST), '2026-11-01T09:00:05Z'),
      comment(1, markerBody(ARMED), '2026-11-01T10:00:05Z'),
      // Newest, but its run never posted a status, so it can't be the fallback.
      comment(2, markerBody(UNTRUSTED), '2026-11-01T11:00:05Z'),
      comment(3, markerBody(ARMED), '2026-11-01T11:10:00Z', { login: 'other[bot]' }),
      comment(4, markerBody(ARMED), '2026-11-01T11:15:00Z', { type: 'User' }),
      comment(5, 'LGTM', '2026-11-01T11:20:00Z'),
    ]);
    github.responses.set(`repos/o/r/commits/${UNTRUSTED}/statuses`, []);
    postedBy(ARMED);
    github.writeResponse = { id: 9, user: { login: SELF } };
    await applyAutoMergeArm(target(), HEAD);
    expect(github.writes).toEqual([
      { method: 'POST', path: COMMENTS, body: { body: markerBody(HEAD) } },
      { method: 'DELETE', path: 'repos/o/r/issues/comments/2', body: undefined },
      { method: 'DELETE', path: 'repos/o/r/issues/comments/0', body: undefined },
    ]);
  });

  it('skips the clean-up when a status read fails, rather than risk the fallback', async () => {
    github.responses.set(COMMENTS, [comment(1, markerBody(ARMED), '2026-11-01T10:00:05Z')]);
    github.writeResponse = { id: 9, user: { login: SELF } };
    await applyAutoMergeArm(target(), HEAD);
    expect(github.writes.map((write) => write.method)).toEqual(['POST']);
  });

  it('tolerates a failed delete', async () => {
    const UNTRUSTED = 'e'.repeat(40);
    github.responses.set(COMMENTS, [
      comment(0, markerBody(ARMED), '2026-11-01T10:00:05Z'),
      comment(1, markerBody(UNTRUSTED), '2026-11-01T11:00:05Z'),
    ]);
    github.responses.set(`repos/o/r/commits/${UNTRUSTED}/statuses`, []);
    postedBy(ARMED);
    github.writeResponse = { id: 9, user: { login: SELF } };
    github.failingWrites.add('repos/o/r/issues/comments/1');
    await expect(applyAutoMergeArm(target(), HEAD)).resolves.toBeUndefined();
  });

  it('deletes nothing when the new marker could not be posted', async () => {
    github.responses.set(COMMENTS, [comment(1, markerBody(ARMED), '2026-11-01T11:00:05Z')]);
    github.failingWrites.add(COMMENTS);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await applyAutoMergeArm(target(), HEAD);
    expect(github.writes.map((write) => write.method)).toEqual(['POST']);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
