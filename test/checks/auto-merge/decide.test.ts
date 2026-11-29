import { describe, expect, it } from 'vitest';
import { decideAutoMerge } from '../../../src/checks/auto-merge/index.js';
import type { AuthoredCommit, AutoMergeFacts, PullRequestFacts } from '../../../src/policy.js';
import { dependabotMessage } from './dependabot-message.js';

const ARMED = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);

const base: PullRequestFacts = {
  title: 'feat: add a thing',
  labels: [],
  changedFiles: ['src/a.ts'],
  workflowChanges: [],
  manifestChanges: [],
  signOffs: [],
};

/** A PR whose head was pushed at 12:00 and whose auto-merge a person enabled at `enabledAt`. */
function pr(
  autoMerge: Partial<AutoMergeFacts>,
  headPushedAt = '2026-11-01T12:00:00Z',
): PullRequestFacts {
  const facts: AutoMergeFacts = {
    enabledBy: { login: 'someone', type: 'User' },
    enabledAt: '2026-11-01T11:00:00Z',
    headSha: HEAD,
    ...autoMerge,
  };
  facts.headPushedAt ??= headPushedAt;
  return { ...base, autoMerge: facts };
}

const person = { login: 'someone', type: 'User' };

const effects = (facts: PullRequestFacts) =>
  decideAutoMerge(facts).findings.map((finding) => finding.effect);

describe('decideAutoMerge', () => {
  it('has nothing to say while auto-merge is off, so a manual merge is unaffected', () => {
    expect(decideAutoMerge(base)).toEqual({ findings: [] });
  });

  describe('a bot PR armed by a bot, such as bot-automerge on a Dependabot PR', () => {
    const bot = (commits: AutoMergeFacts['commits']) => ({
      ...pr({ enabledBy: { login: 'merge-bot[bot]', type: 'Bot' }, enabledAt: undefined, commits }),
      author: { login: 'dependabot[bot]', type: 'Bot' },
    });

    it('is exempt while every commit is that bot’s verified work', () => {
      const result = decideAutoMerge(bot([{ login: 'dependabot[bot]', verified: true }]));
      expect(result.findings.map((finding) => finding.effect)).toEqual(['info']);
      expect(result.autoMergeArm).toBeUndefined();
    });

    it('is guarded once someone else’s commit is on it', () => {
      expect(
        effects(
          bot([
            { login: 'dependabot[bot]', verified: true },
            { login: 'someone', verified: true },
          ]),
        ),
      ).toEqual(['block']);
    });

    it('is guarded when a commit claiming the bot is unverified', () => {
      expect(effects(bot([{ login: 'dependabot[bot]', verified: false }]))).toEqual(['block']);
    });

    it('is guarded when a person opened the PR, even if a bot armed it', () => {
      const facts = { ...bot([{ login: 'dependabot[bot]', verified: true }]), author: person };
      expect(effects(facts)).toEqual(['block']);
    });
  });

  it('arms on the current head when auto-merge was enabled after the head was pushed', () => {
    const result = decideAutoMerge(pr({ enabledAt: '2026-11-01T12:30:00Z' }));
    expect(result.findings.map((finding) => finding.effect)).toEqual(['info']);
    expect(result.autoMergeArm).toBe(HEAD);
  });

  it('blocks when auto-merge was enabled in the same second the head was pushed', () => {
    expect(effects(pr({ enabledAt: '2026-11-01T12:00:00Z' }))).toEqual(['block']);
  });

  it('blocks when the head was pushed after enabling and there is no arm record', () => {
    const result = decideAutoMerge(pr({}));
    expect(result.findings.map((finding) => finding.effect)).toEqual(['block']);
    expect(result.findings[0]?.message).toContain('no record of the head it was armed on');
    expect(result.autoMergeArm).toBeUndefined();
  });

  it('blocks when the push time is unknown and there is no arm record', () => {
    const facts = pr({ enabledAt: '2026-11-01T12:30:00Z' });
    delete facts.autoMerge?.headPushedAt;
    expect(effects(facts)).toEqual(['block']);
  });

  it('blocks when GitHub records no enable event', () => {
    expect(effects(pr({ enabledAt: undefined }))).toEqual(['block']);
  });

  it('passes without rewriting a record that already names the current head', () => {
    const result = decideAutoMerge(pr({ armed: { sha: HEAD, at: '2026-11-01T11:00:05Z' } }));
    expect(result.findings.map((finding) => finding.effect)).toEqual(['info']);
    expect(result.autoMergeArm).toBeUndefined();
  });

  it('passes and re-arms when the moved head carries the same change', () => {
    const result = decideAutoMerge(
      pr({
        armed: { sha: ARMED, at: '2026-11-01T11:00:05Z' },
        armedChange: 'same',
        headChange: 'same',
      }),
    );
    expect(result.findings.map((finding) => finding.effect)).toEqual(['info']);
    expect(result.autoMergeArm).toBe(HEAD);
  });

  it('blocks, naming the armed head and the fix, when the change has moved', () => {
    const result = decideAutoMerge(
      pr({
        armed: { sha: ARMED, at: '2026-11-01T11:00:05Z' },
        armedChange: 'before',
        headChange: 'after',
      }),
    );
    expect(result.findings.map((finding) => finding.effect)).toEqual(['block']);
    expect(result.findings[0]?.message).toContain('armed on `aaaaaaa`');
    expect(result.findings[0]?.message).toContain('disable and re-enable auto-merge');
    expect(result.autoMergeArm).toBeUndefined();
  });

  it('prefers the record over the push time, so a head moved to an older commit still compares', () => {
    // The new head's commit was pushed elsewhere before auto-merge was enabled,
    // so its push time alone would read as "enabled after the push".
    const facts = pr(
      {
        enabledAt: '2026-11-01T12:30:00Z',
        armed: { sha: ARMED, at: '2026-11-01T12:30:05Z' },
        armedChange: 'before',
        headChange: 'after',
      },
      '2026-11-01T12:00:00Z',
    );
    expect(effects(facts)).toEqual(['block']);
  });

  it('blocks when either change could not be read', () => {
    const armed = { sha: ARMED, at: '2026-11-01T11:00:05Z' };
    expect(effects(pr({ armed, armedChange: 'x' }))).toEqual(['block']);
    expect(effects(pr({ armed, headChange: 'x' }))).toEqual(['block']);
  });

  it('ignores a record from an earlier arming, written before auto-merge was last enabled', () => {
    const stale = { sha: ARMED, at: '2026-11-01T10:00:00Z' };
    // Re-enabled after the push: arms fresh on the head despite the old record.
    const fresh = decideAutoMerge(pr({ enabledAt: '2026-11-01T12:30:00Z', armed: stale }));
    expect(fresh.autoMergeArm).toBe(HEAD);
    // Re-enabled before the push: the old record can't vouch for the change.
    expect(effects(pr({ armed: stale, armedChange: 'same', headChange: 'same' }))).toEqual([
      'block',
    ]);
  });

  describe('a Dependabot PR rebuilt after a person armed it', () => {
    const DEPENDABOT = 'dependabot[bot]';
    const bump = (...deps: [string, string][]) =>
      dependabotMessage(
        [
          'updated-dependencies:',
          ...deps.flatMap(([name, version]) => [
            `- dependency-name: ${name}`,
            `  dependency-version: ${version}`,
            '  dependency-type: direct:production',
          ]),
        ].join('\n'),
      );
    const commit = (
      message: string,
      login = DEPENDABOT,
      verified = true,
      committer = 'web-flow',
    ): AuthoredCommit => ({ login, verified, message, committer });
    /**
     * Armed on `armed`, now at `head`, which Dependabot force-pushed: the
     * fingerprints differ (a lockfile's context moved), the changed lines don't.
     */
    const rebuilt = (
      armed: AuthoredCommit,
      head: AuthoredCommit,
      extra: Partial<AutoMergeFacts> = {},
    ) => ({
      ...pr({
        armed: { sha: ARMED, at: '2026-11-01T11:00:05Z' },
        armedChange: 'before',
        headChange: 'after',
        armedLines: 'lines',
        headLines: 'lines',
        armedCommit: armed,
        headCommit: head,
        headForcePush: { actor: DEPENDABOT, sha: HEAD },
        commits: [{ login: DEPENDABOT, verified: true }],
        ...extra,
      }),
      author: { login: DEPENDABOT, type: 'Bot' },
    });

    it('passes and re-arms a mechanical rebase whose context lines moved', () => {
      const result = decideAutoMerge(
        rebuilt(commit(bump(['foo', '2.0.0'])), commit(bump(['foo', '2.0.0']))),
      );
      expect(result.findings.map((finding) => finding.effect)).toEqual(['info']);
      expect(result.findings[0]?.message).toContain('same dependency updates');
      expect(result.autoMergeArm).toBe(HEAD);
    });

    it('passes a recreate with the same versions, whatever else the message says', () => {
      const armed = commit(bump(['foo', '2.0.0']));
      const recreated = commit(bump(['foo', '2.0.0']).replace('Release notes', 'Changelog'));
      expect(effects(rebuilt(armed, recreated))).toEqual(['info']);
    });

    it('still passes when the fingerprints match, as for any PR', () => {
      const same = { armedChange: 'same', headChange: 'same' };
      expect(
        effects(rebuilt(commit(bump(['foo', '2.0.0'])), commit(bump(['foo', '3.0.0'])), same)),
      ).toEqual(['info']);
    });

    it('blocks when Dependabot moved to a newer version', () => {
      expect(
        effects(rebuilt(commit(bump(['foo', '2.0.0'])), commit(bump(['foo', '2.1.0'])))),
      ).toEqual(['block']);
    });

    it('blocks a grouped update with one version changed', () => {
      const armed = commit(bump(['foo', '2.0.0'], ['bar', '1.4.0']));
      const head = commit(bump(['foo', '2.0.0'], ['bar', '1.5.0']));
      expect(effects(rebuilt(armed, head))).toEqual(['block']);
    });

    it('falls through when a commit carrying copied metadata is unverified or not Dependabot’s', () => {
      const message = bump(['foo', '2.0.0']);
      const real = commit(message);
      expect(effects(rebuilt(real, commit(message, DEPENDABOT, false)))).toEqual(['block']);
      expect(effects(rebuilt(real, commit(message, 'someone')))).toEqual(['block']);
      expect(effects(rebuilt(commit(message, 'someone'), real))).toEqual(['block']);
      expect(effects(rebuilt(commit(message, DEPENDABOT, false), real))).toEqual(['block']);
    });

    it('falls through when a person signed a commit naming Dependabot as its author', () => {
      // GitHub verifies the committer's signature, not the author: a write
      // user can sign a commit with Dependabot's author email.
      const message = bump(['foo', '2.0.0']);
      const spoof = commit(message, DEPENDABOT, true, 'someone');
      expect(effects(rebuilt(commit(message), spoof))).toEqual(['block']);
      expect(effects(rebuilt(spoof, commit(message)))).toEqual(['block']);
      expect(
        effects(rebuilt(commit(message), { ...commit(message), committer: undefined })),
      ).toEqual(['block']);
    });

    it('falls through unless Dependabot force-pushed the current head', () => {
      const message = bump(['foo', '2.0.0']);
      const pushed = (headForcePush: AutoMergeFacts['headForcePush']) =>
        effects(rebuilt(commit(message), commit(message), { headForcePush }));
      expect(pushed({ actor: 'someone', sha: HEAD })).toEqual(['block']);
      expect(pushed({ actor: DEPENDABOT, sha: ARMED })).toEqual(['block']);
      expect(pushed(undefined)).toEqual(['block']);
    });

    it('blocks a recreate whose lockfile resolves different transitive versions', () => {
      const message = bump(['foo', '2.0.0']);
      const facts = rebuilt(commit(message), commit(message), { headLines: 'other lines' });
      expect(effects(facts)).toEqual(['block']);
      const unread = rebuilt(commit(message), commit(message), { armedLines: undefined });
      expect(effects(unread)).toEqual(['block']);
    });

    it('falls through unless the PR is the one Dependabot commit', () => {
      const message = bump(['foo', '2.0.0']);
      const dependabotOnly = { login: DEPENDABOT, verified: true };
      const two = [dependabotOnly, dependabotOnly];
      const other = [{ login: 'someone', verified: true }];
      expect(effects(rebuilt(commit(message), commit(message), { commits: two }))).toEqual([
        'block',
      ]);
      expect(effects(rebuilt(commit(message), commit(message), { commits: other }))).toEqual([
        'block',
      ]);
      expect(effects(rebuilt(commit(message), commit(message), { commits: [] }))).toEqual([
        'block',
      ]);
    });

    it('falls through when a person opened the PR', () => {
      const message = bump(['foo', '2.0.0']);
      const facts = { ...rebuilt(commit(message), commit(message)), author: person };
      expect(effects(facts)).toEqual(['block']);
    });

    it('falls through when a commit or its metadata could not be read', () => {
      const message = bump(['foo', '2.0.0']);
      expect(
        effects(rebuilt(commit(message), commit(message), { armedCommit: undefined })),
      ).toEqual(['block']);
      expect(effects(rebuilt(commit(message), commit(message), { headCommit: undefined }))).toEqual(
        ['block'],
      );
      expect(effects(rebuilt(commit('Bump foo'), commit('Bump foo')))).toEqual(['block']);
    });
  });
});
