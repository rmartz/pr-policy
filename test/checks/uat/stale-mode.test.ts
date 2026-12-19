import { describe, expect, it } from 'vitest';
import { decideUat } from '../../../src/checks/uat/index.js';
import { STALE_UAT_MODES, parseStaleUat } from '../../../src/checks/uat/stale-mode.js';
import type { StaleUatMode } from '../../../src/checks/uat/stale-mode.js';
import type { LabelActor, PullRequestFacts } from '../../../src/policy.js';

const MAINTAINER: LabelActor = { login: 'reed', type: 'User', permission: 'maintain' };
const APPLIED_AT = '2026-10-01T11:30:00Z';

/** A code PR whose sign-off predates the current head, with more than a branch update since. */
function outdated(label: string, overrides: Partial<PullRequestFacts> = {}): PullRequestFacts {
  return {
    title: 'feat: add a thing',
    labels: [label],
    changedFiles: ['src/a.ts'],
    workflowChanges: [],
    manifestChanges: [],
    signOffs: [{ label, appliedBy: MAINTAINER, appliedAt: APPLIED_AT }],
    headPushedAt: '2026-10-01T12:00:00Z',
    headCommittedAt: '2026-10-01T11:45:00Z',
    ...overrides,
  };
}

/** The same, but every commit since the sign-off only updates the branch. */
const updated = (label: string) => outdated(label, { signOffsCarryFrom: '2026-10-01T11:00:00Z' });

/** The same, but the sign-off is on the current head. */
const current = (label: string) => outdated(label, { headPushedAt: '2026-10-01T11:00:00Z' });

describe.each(['UAT passed', 'no UAT needed'])('decideUat — stale modes for `%s`', (label) => {
  it.each<[StaleUatMode, string, PullRequestFacts, boolean]>([
    ['disabled', 'a new change', outdated(label), true],
    ['disabled', 'a branch update', updated(label), true],
    ['standard', 'a new change', outdated(label), false],
    ['standard', 'a branch update', updated(label), true],
    ['strict', 'a new change', outdated(label), false],
    ['strict', 'a branch update', updated(label), false],
    ['strict', 'no push', current(label), true],
  ])('%s: after %s', (mode, _since, facts, passes) => {
    const { findings, staleSignOffs } = decideUat(facts, mode);
    expect(findings[0]?.effect).toBe(passes ? 'info' : 'hold');
    expect(staleSignOffs).toEqual(passes ? undefined : [{ label, appliedAt: APPLIED_AT }]);
  });

  it('disabled says when the PR may have changed since, and only then', () => {
    const message = (facts: PullRequestFacts) => decideUat(facts, 'disabled').findings[0]?.message;
    expect(message(outdated(label))).toContain('though the PR may have changed since');
    expect(message(updated(label))).toContain('carried over a branch update');
    expect(message(current(label))).toMatch(/by `reed`$/);
  });

  it('disabled counts a sign-off whose times are unknown', () => {
    const { headPushedAt: _pushed, ...facts } = outdated(label);
    expect(decideUat(facts, 'disabled').findings[0]?.effect).toBe('info');
  });

  it('disabled still needs a trusted person', () => {
    const facts = outdated(label, { signOffs: [{ label, appliedAt: APPLIED_AT }] });
    expect(decideUat(facts, 'disabled').findings[0]?.effect).toBe('hold');
  });
});

describe('decideUat — the gate itself', () => {
  it.each(STALE_UAT_MODES)('%s still holds a PR with no sign-off', (mode) => {
    const facts = outdated('UAT passed', { labels: [], signOffs: [] });
    expect(decideUat(facts, mode).findings.map((finding) => finding.effect)).toEqual(['hold']);
  });
});

describe('parseStaleUat', () => {
  it.each(STALE_UAT_MODES)('accepts %s', (mode) => {
    expect(parseStaleUat(mode)).toBe(mode);
  });

  it.each(['', 'Strict', 'off', 'default'])('rejects "%s" rather than fall back', (value) => {
    expect(() => parseStaleUat(value)).toThrow('disabled, standard, strict');
  });
});
