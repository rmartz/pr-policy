import { describe, expect, it } from 'vitest';
import { decideUat } from '../../../src/checks/uat/index.js';
import type { LabelActor, PullRequestFacts } from '../../../src/policy.js';

const MAINTAINER: LabelActor = { login: 'reed', type: 'User', permission: 'maintain' };

function pr(overrides: Partial<PullRequestFacts> = {}): PullRequestFacts {
  return {
    title: 'feat: add a thing',
    labels: [],
    changedFiles: ['src/a.ts'],
    workflowChanges: [],
    manifestChanges: [],
    signOffs: [],
    ...overrides,
  };
}

const PUSHED_AT = '2026-10-01T12:00:00Z';
const AFTER_PUSH = '2026-10-01T12:30:00Z';
const BEFORE_PUSH = '2026-10-01T11:30:00Z';
/** The head commit's committer date: before the push, after `BEFORE_PUSH`. */
const COMMITTED_AT = '2026-10-01T11:45:00Z';

/**
 * A code PR carrying `label`, last applied by `appliedBy` (nobody when
 * undefined) after the current head was pushed.
 */
const labelledBy = (label: string, appliedBy: LabelActor | undefined) =>
  pr({
    labels: [label, 'UI'],
    signOffs: [{ label, appliedBy, appliedAt: AFTER_PUSH }],
    headPushedAt: PUSHED_AT,
  });

const effects = (facts: PullRequestFacts) =>
  decideUat(facts).findings.map((finding) => finding.effect);

describe('decideUat — holds by default', () => {
  it('holds a code change with no UAT label — a missing label is never "not required"', () => {
    expect(effects(pr())).toEqual(['hold']);
  });

  it('holds, never blocks: waiting on a person is not a problem the author can fix', () => {
    expect(effects(pr())).not.toContain('block');
  });
});

describe('decideUat — trivial PRs pass without a label', () => {
  it('passes a docs-only PR and names why', () => {
    const { findings } = decideUat(pr({ changedFiles: ['README.md', 'docs/a.md'] }));
    expect(findings.map((finding) => finding.effect)).toEqual(['info']);
    expect(findings[0]?.message).toContain('docs');
  });

  it('passes a PR mixing exempt categories', () => {
    const facts = pr({ changedFiles: ['docs/a.md', 'test/a.test.ts', 'LICENSE'] });
    expect(decideUat(facts).findings[0]?.message).toContain('docs, tests, metadata');
  });
});

describe('decideUat — a refactor passes without a label', () => {
  it.each(['refactor: extract the parser', 'refactor(auth): split the session module'])(
    'passes `%s` and names why',
    (title) => {
      const { findings } = decideUat(pr({ title, changedFiles: ['src/a.ts', 'src/b.ts'] }));
      expect(findings.map((finding) => finding.effect)).toEqual(['info']);
      expect(findings[0]?.message).toContain('refactor');
    },
  );

  it.each([
    'feat: add a thing',
    'fix: a refactor of the parser',
    'chore: refactor',
    'Refactor: extract the parser',
    'refactor extract the parser',
  ])('still holds `%s`', (title) => {
    expect(effects(pr({ title }))).toEqual(['hold']);
  });
});

describe('decideUat — sign-off labels', () => {
  it.each(['UAT passed', 'no UAT needed'])('passes on a trusted `%s`', (label) => {
    const { findings } = decideUat(labelledBy(label, MAINTAINER));
    expect(findings.map((finding) => finding.effect)).toEqual(['info']);
    expect(findings[0]?.headline).toBe(true);
    expect(findings[0]?.message).toContain(`\`${label}\` by \`reed\``);
  });

  it.each([
    ['a GitHub App', { login: 'app[bot]', type: 'Bot', permission: 'none' }, 'not a person'],
    ['a triage-only user', { login: 'helper', type: 'User', permission: 'triage' }, '`triage`'],
    ['a read-only user', { login: 'fan', type: 'User', permission: 'read' }, '`read`'],
    ['nobody traceable', undefined, 'no labeling event'],
  ] as const)('keeps holding when %s applied the label, and says why', (_who, actor, reason) => {
    const { findings } = decideUat(labelledBy('UAT passed', actor));
    expect(findings.map((finding) => finding.effect)).toEqual(['hold', 'info']);
    expect(findings[1]?.message).toContain(reason);
    expect(findings[0]?.release?.clearedBy).toContain('To apply `UAT passed` again');
  });

  it('passes when any one of several sign-offs is trusted', () => {
    const bot: LabelActor = { login: 'app[bot]', type: 'Bot', permission: 'none' };
    const facts = pr({
      labels: ['UAT passed', 'no UAT needed'],
      signOffs: [
        { label: 'UAT passed', appliedBy: bot, appliedAt: AFTER_PUSH },
        { label: 'no UAT needed', appliedBy: MAINTAINER, appliedAt: AFTER_PUSH },
      ],
      headPushedAt: PUSHED_AT,
    });
    expect(effects(facts)).toEqual(['info']);
  });

  it('ignores provenance for a label that is no longer on the PR', () => {
    const facts = pr({ signOffs: [{ label: 'UAT passed', appliedBy: MAINTAINER }] });
    expect(effects(facts)).toEqual(['hold']);
  });
});

/** A code PR whose `label` a maintainer applied at `appliedAt`, with the head pushed at `PUSHED_AT`. */
const appliedAt = (
  label: string,
  at: string | undefined,
  headPushedAt: string | null = PUSHED_AT,
) =>
  pr({
    labels: [label],
    signOffs: [{ label, appliedBy: MAINTAINER, appliedAt: at }],
    ...(headPushedAt === null ? {} : { headPushedAt, headCommittedAt: COMMITTED_AT }),
  });

describe.each(['UAT passed', 'no UAT needed'])('decideUat — `%s` is bound to the head', (label) => {
  it('passes when applied after the head was pushed', () => {
    expect(effects(appliedAt(label, AFTER_PUSH))).toEqual(['info']);
  });

  it('holds when applied before the head was pushed, and says the head needs testing again', () => {
    const { findings } = decideUat(appliedAt(label, BEFORE_PUSH));
    expect(findings.map((finding) => finding.effect)).toEqual(['hold', 'info']);
    expect(findings[1]?.message).toContain(`\`${label}\` doesn't count`);
    expect(findings[1]?.message).toContain('before the current head was pushed');
    expect(findings[1]?.message).toContain('pr-policy removes it. Apply it again');
  });

  it('removes a sign-off applied before the head was pushed, and says only to apply it again', () => {
    const result = decideUat(appliedAt(label, BEFORE_PUSH));
    expect(result.staleSignOffs).toEqual([{ label, appliedAt: BEFORE_PUSH }]);
    const lead = result.findings[0]?.message ?? '';
    expect(lead).toContain(`The stale \`${label}\` is being removed; apply it again`);
    const { waitingOn } = result.findings[0]?.release ?? {};
    expect(result.findings[0]?.release?.clearedBy).not.toContain('first');
    expect(waitingOn).toBe(`a fresh UAT sign-off (\`${label}\` predates this head)`);
    expect(lead).not.toContain('remove the label');
    expect(lead).not.toContain('re-apply');
  });

  it('keeps a sign-off applied after the head was pushed', () => {
    expect(decideUat(appliedAt(label, AFTER_PUSH)).staleSignOffs).toBeUndefined();
  });

  it('holds, but keeps the label, when applied in the same instant as the push', () => {
    const result = decideUat(appliedAt(label, PUSHED_AT));
    expect(result.findings.map((finding) => finding.effect)).toEqual(['hold', 'info']);
    // The label is still on the PR, so the lead asks for it to be removed first.
    expect(result.findings[0]?.message).toBe(
      `Waiting for UAT. Remove \`${label}\` and apply it again once the current head is tested.`,
    );
    expect(result.findings[0]?.release?.waitingOn).toContain('may predate this head');
    expect(result.findings[0]?.release?.clearedBy).toContain(
      `To apply \`${label}\` again, remove it first`,
    );
    expect(result.findings[1]?.message).toContain('remove the label and apply it again');
    expect(result.staleSignOffs).toBeUndefined();
  });

  it('keeps a label applied after the head was committed, since the push time may read late', () => {
    // A check suite created after the push dates the push too late; the label
    // may have been applied to the new head in between.
    const facts = { ...appliedAt(label, BEFORE_PUSH), headCommittedAt: '2026-10-01T11:00:00Z' };
    const result = decideUat(facts);
    expect(result.findings.map((finding) => finding.effect)).toEqual(['hold', 'info']);
    expect(result.findings[1]?.message).toContain('remove the label and apply it again');
    expect(result.staleSignOffs).toBeUndefined();
  });

  it('keeps a label applied in the same instant as the head commit', () => {
    const result = decideUat(appliedAt(label, COMMITTED_AT));
    expect(result.findings[1]?.message).toContain('remove the label and apply it again');
    expect(result.staleSignOffs).toBeUndefined();
  });

  it('keeps the label when the head commit is dated after the push', () => {
    // Forward-dated or skewed, so it bounds nothing.
    const facts = { ...appliedAt(label, BEFORE_PUSH), headCommittedAt: '2026-10-01T13:00:00Z' };
    expect(decideUat(facts).staleSignOffs).toBeUndefined();
  });

  it('keeps the label when the head commit time is unknown', () => {
    const { headCommittedAt: _unknown, ...facts } = appliedAt(label, BEFORE_PUSH);
    expect(decideUat(facts).staleSignOffs).toBeUndefined();
  });

  it('holds, but keeps the label, when the push time is unknown', () => {
    const result = decideUat(appliedAt(label, AFTER_PUSH, null));
    expect(result.findings[1]?.message).toContain(
      'the time the current head was pushed is unknown',
    );
    expect(result.staleSignOffs).toBeUndefined();
  });

  it('holds, but keeps the label, when the time it was applied is unknown', () => {
    const result = decideUat(appliedAt(label, undefined));
    expect(result.findings[1]?.message).toContain('the time it was applied is unknown');
    expect(result.staleSignOffs).toBeUndefined();
  });

  it('holds, but keeps the label, when the applied time does not parse', () => {
    const result = decideUat(appliedAt(label, 'yesterday'));
    expect(result.findings.map((finding) => finding.effect)).toEqual(['hold', 'info']);
    expect(result.staleSignOffs).toBeUndefined();
  });
});

describe.each(['UAT passed', 'no UAT needed'])('decideUat — `%s` carries over', (label) => {
  const carried = (from: string, at = BEFORE_PUSH) => ({
    ...appliedAt(label, at),
    signOffsCarryFrom: from,
  });

  it('passes, keeps the label, and says so when only branch updates followed it', () => {
    const { findings, staleSignOffs } = decideUat(carried('2026-10-01T11:00:00Z'));
    expect(findings.map((finding) => finding.effect)).toEqual(['info']);
    expect(findings[0]?.message).toContain('carried over a branch update');
    expect(staleSignOffs).toBeUndefined();
  });

  it('passes even before GitHub dates the new head', () => {
    const { headPushedAt: _unknown, ...facts } = carried('2026-10-01T11:00:00Z');
    expect(effects(facts)).toEqual(['info']);
  });

  it.each([
    ['before', '2026-10-01T11:40:00Z'],
    ['in the same instant as', BEFORE_PUSH],
  ])('is stale, and removed, when applied %s the head it would carry from', (_when, from) => {
    const result = decideUat(carried(from));
    expect(result.findings[0]?.effect).toBe('hold');
    expect(result.staleSignOffs).toEqual([{ label, appliedAt: BEFORE_PUSH }]);
  });

  it('does not call a sign-off on the current head carried', () => {
    const { findings } = decideUat(carried('2026-10-01T11:00:00Z', AFTER_PUSH));
    expect(findings[0]?.message).not.toContain('carried');
  });

  it('still needs a trusted person', () => {
    const facts = carried('2026-10-01T11:00:00Z');
    expect(effects({ ...facts, signOffs: [{ label, appliedAt: BEFORE_PUSH }] })).toEqual([
      'hold',
      'info',
    ]);
  });
});

describe('decideUat — stale and current sign-offs together', () => {
  it.each([
    ['UAT passed', 'no UAT needed'],
    ['no UAT needed', 'UAT passed'],
  ])('passes on a current `%s` beside a stale `%s`', (current, stale) => {
    const facts = pr({
      labels: ['UAT passed', 'no UAT needed'],
      signOffs: [
        { label: current, appliedBy: MAINTAINER, appliedAt: AFTER_PUSH },
        { label: stale, appliedBy: MAINTAINER, appliedAt: BEFORE_PUSH },
      ],
      headPushedAt: PUSHED_AT,
      headCommittedAt: COMMITTED_AT,
    });
    const { findings, staleSignOffs } = decideUat(facts);
    expect(findings.map((finding) => finding.effect)).toEqual(['info']);
    expect(findings[0]?.message).toContain(`\`${current}\``);
    expect(staleSignOffs).toEqual([{ label: stale, appliedAt: BEFORE_PUSH }]);
  });

  it('holds when both are stale, says why for each, and removes both', () => {
    const facts = pr({
      labels: ['UAT passed', 'no UAT needed'],
      signOffs: [
        { label: 'UAT passed', appliedBy: MAINTAINER, appliedAt: BEFORE_PUSH },
        { label: 'no UAT needed', appliedBy: MAINTAINER, appliedAt: BEFORE_PUSH },
      ],
      headPushedAt: PUSHED_AT,
      headCommittedAt: COMMITTED_AT,
    });
    const { findings, staleSignOffs } = decideUat(facts);
    expect(findings.map((finding) => finding.effect)).toEqual(['hold', 'info', 'info']);
    expect(findings[0]?.message).toContain('are being removed; apply one again');
    expect(findings[0]?.release?.waitingOn).toBe(
      'a fresh UAT sign-off (`UAT passed` and `no UAT needed` predate this head)',
    );
    expect(staleSignOffs).toEqual([
      { label: 'UAT passed', appliedAt: BEFORE_PUSH },
      { label: 'no UAT needed', appliedAt: BEFORE_PUSH },
    ]);
  });

  it('names every untrusted sign-off that must come off before it is applied again', () => {
    const bot: LabelActor = { login: 'app[bot]', type: 'Bot', permission: 'write' };
    const labels = ['UAT passed', 'no UAT needed'];
    const signOffs = labels.map((label) => ({ label, appliedBy: bot, appliedAt: AFTER_PUSH }));
    const { findings } = decideUat(pr({ labels, signOffs, headPushedAt: PUSHED_AT }));
    expect(findings[0]?.release?.clearedBy).toContain(
      'To apply `UAT passed` or `no UAT needed` again, remove it first',
    );
  });

  it('removes nothing when no sign-off is on the PR', () => {
    const result = decideUat(pr({ headPushedAt: PUSHED_AT }));
    expect(result.staleSignOffs).toBeUndefined();
    expect(result.findings[0]?.message).toContain('Apply `UAT passed`');
    expect(result.findings[0]?.release?.waitingOn).toBe('UAT sign-off');
  });

  it('never removes a stale sign-off from a PR that needs no UAT', () => {
    const facts = { ...appliedAt('UAT passed', BEFORE_PUSH), changedFiles: ['docs/a.md'] };
    expect(decideUat(facts).staleSignOffs).toBeUndefined();
  });

  it('never plans to remove `CI change approved`', () => {
    const facts = pr({
      labels: ['CI change approved'],
      signOffs: [{ label: 'CI change approved', appliedBy: MAINTAINER, appliedAt: BEFORE_PUSH }],
      headPushedAt: PUSHED_AT,
    });
    expect(decideUat(facts).staleSignOffs).toBeUndefined();
  });

  it('no longer reads the retired `tested` alias', () => {
    expect(effects(appliedAt('tested', AFTER_PUSH))).toEqual(['hold']);
  });
});

describe('decideUat — the `UAT needed` label', () => {
  const edits = (facts: PullRequestFacts) => {
    const { labelsToAdd, labelsToRemove } = decideUat(facts);
    return { labelsToAdd, labelsToRemove };
  };
  const none = { labelsToAdd: [], labelsToRemove: [] };

  it('adds it while the gate holds a ready PR', () => {
    expect(edits(pr({ draft: false }))).toEqual({
      labelsToAdd: ['UAT needed'],
      labelsToRemove: [],
    });
  });

  it('adds it when the draft state is unknown, which reads as ready', () => {
    expect(edits(pr())).toEqual({ labelsToAdd: ['UAT needed'], labelsToRemove: [] });
  });

  it('leaves it in place while the gate still holds', () => {
    expect(edits(pr({ labels: ['UAT needed'] }))).toEqual(none);
  });

  it('never adds it to a draft, which is not ready for UAT', () => {
    expect(edits(pr({ draft: true }))).toEqual(none);
  });

  it('removes it when the PR turns draft', () => {
    expect(edits(pr({ draft: true, labels: ['UAT needed'] }))).toEqual({
      labelsToAdd: [],
      labelsToRemove: ['UAT needed'],
    });
  });

  it.each(['UAT passed', 'no UAT needed'])(
    'removes it once a trusted `%s` passes the gate',
    (label) => {
      const facts = appliedAt(label, AFTER_PUSH);
      expect(edits({ ...facts, labels: [...facts.labels, 'UAT needed'] })).toEqual({
        labelsToAdd: [],
        labelsToRemove: ['UAT needed'],
      });
    },
  );

  it('adds it back when a push leaves the sign-off stale', () => {
    expect(edits(appliedAt('no UAT needed', BEFORE_PUSH))).toEqual({
      labelsToAdd: ['UAT needed'],
      labelsToRemove: [],
    });
  });

  it('keeps it while the only sign-off is untrusted', () => {
    const bot: LabelActor = { login: 'app[bot]', type: 'Bot', permission: 'none' };
    const facts = labelledBy('UAT passed', bot);
    expect(edits({ ...facts, labels: [...facts.labels, 'UAT needed'] })).toEqual(none);
  });

  it('removes it when the PR no longer needs UAT', () => {
    expect(edits(pr({ changedFiles: ['docs/a.md'], labels: ['UAT needed'] }))).toEqual({
      labelsToAdd: [],
      labelsToRemove: ['UAT needed'],
    });
    expect(edits(pr({ title: 'refactor: split it', labels: ['UAT needed'] }))).toEqual({
      labelsToAdd: [],
      labelsToRemove: ['UAT needed'],
    });
  });

  it('never touches it on a PR that needs no UAT and lacks it', () => {
    expect(edits(pr({ changedFiles: ['docs/a.md'] }))).toEqual(none);
  });
});
