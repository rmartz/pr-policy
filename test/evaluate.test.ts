import { describe, expect, it } from 'vitest';
import { CHECKS, selectChecks } from '../src/checks/index.js';
import { MERGE_HOLD_PHRASE } from '../src/contract.js';
import { evaluatePolicy } from '../src/evaluate.js';
import { AGENT_NOTE } from '../src/hold.js';
import type { Finding, PolicyCheck, PullRequestFacts } from '../src/policy.js';
import { buildReport } from '../src/report.js';

const pr: PullRequestFacts = {
  title: 'feat: add a thing',
  labels: [],
  changedFiles: ['src/a.ts'],
  workflowChanges: [],
  manifestChanges: [],
  signOffs: [],
};

function stubCheck(name: string, findings: Finding[], labelsToAdd: string[] = []): PolicyCheck {
  return { name, evaluate: async () => ({ findings, labelsToAdd }) };
}

const info: Finding = { check: 'a', message: 'fyi', effect: 'info' };
const hold: Finding = { check: 'b', message: 'waiting on a human', effect: 'hold' };
const held = (waitingOn: string): Finding => ({
  ...hold,
  release: { waitingOn, clearedBy: `${waitingOn}: a person clears it.` },
});
const block: Finding = { check: 'c', message: 'bad title', effect: 'block' };

describe('buildReport', () => {
  it('is success with no findings', () => {
    const report = buildReport([]);
    expect(report.outcome).toBe('success');
    expect(report.summary).toBe('No policy findings.');
  });

  it('stays success when every finding is informational', () => {
    const report = buildReport([info]);
    expect(report.outcome).toBe('success');
    expect(report.summary).toContain('**a**: fyi');
  });

  it('titles a success with its headline finding when there is one', () => {
    const report = buildReport([info, { ...info, message: 'signed off', headline: true }]);
    expect(report.title).toBe('signed off');
  });

  it('is held, not failed, when the only gate is a hold, and names what it waits on', () => {
    const report = buildReport([info, held('UAT sign-off')]);
    expect(report.outcome).toBe('pending');
    expect(report.title).toBe('Merge hold, not a CI failure: waiting on UAT sign-off');
  });

  it('names every wait in one title', () => {
    const holds = ['#12 to merge', 'CI change approval', 'UAT sign-off'].map(held);
    expect(buildReport(holds).title).toBe(
      'Merge hold, not a CI failure: waiting on #12 to merge, CI change approval and UAT sign-off',
    );
  });

  it('names the check of a hold that does not say what it waits on', () => {
    expect(buildReport([hold]).title).toBe(
      'Merge hold, not a CI failure: waiting on the `b` check',
    );
    expect(buildReport([hold]).summary).toContain('- waiting on a human\n');
  });

  it('opens a held summary with nothing to fix, what clears it, and no invitation to agents', () => {
    const { summary } = buildReport([info, held('UAT sign-off')]);
    expect(summary).toMatch(/^\*\*Merge hold, not a CI failure\.\*\* .*nothing broken/);
    expect(summary).toContain('Any other failing check is separate.');
    expect(summary).toContain('- UAT sign-off: a person clears it.');
    expect(summary).toContain(
      'not permission to apply a sign-off label or remove a blocking label',
    );
    expect(summary).toContain('- ⏳ **b**: waiting on a human');
    expect(summary).toContain('- ℹ️ **a**: fyi');
  });

  it('is failure when anything blocks, even alongside a hold', () => {
    const report = buildReport([hold, block]);
    expect(report.outcome).toBe('failure');
    expect(report.title).toBe('1 blocking policy finding');
  });

  it('never uses the hold phrase when there is something to fix', () => {
    // Matched as readers do, ignoring case. The held report proves the match works.
    const says = (findings: Finding[]) => {
      const { title, summary } = buildReport(findings);
      return `${title}\n${summary}`.toLowerCase().includes(MERGE_HOLD_PHRASE.toLowerCase());
    };
    expect(says([held('UAT sign-off')])).toBe(true);
    expect(says([held('UAT sign-off'), block])).toBe(false);
  });

  it('separates what to fix from what only holds', () => {
    expect(buildReport([hold, info, block]).summary).toBe(
      [
        '### Fix these',
        '- ❌ **c**: bad title',
        '### Only holding the merge (nothing to fix)',
        '- ⏳ **b**: waiting on a human',
        AGENT_NOTE,
        '### Notes',
        '- ℹ️ **a**: fyi',
      ].join('\n\n'),
    );
  });

  it('lists findings plainly when nothing holds', () => {
    expect(buildReport([info, block]).summary).toBe('- ℹ️ **a**: fyi\n- ❌ **c**: bad title');
  });
});

describe('evaluatePolicy', () => {
  it('holds a well-titled code change until UAT is signed off', async () => {
    const report = await evaluatePolicy(pr);
    expect(report.outcome).toBe('pending');
    expect(report.title).toBe('Merge hold, not a CI failure: waiting on UAT sign-off');
    expect(report.findings.map((finding) => finding.check)).toEqual(['uat']);
    expect(report.labelsToAdd).toEqual(['UAT needed']);
  });

  it.each(['do not merge', 'parked'])(
    'holds a PR carrying `%s`, even one that would otherwise pass',
    async (label) => {
      const report = await evaluatePolicy(
        { ...pr, labels: [label] },
        selectChecks({ skipUat: true }),
      );
      expect(report.outcome).toBe('pending');
      expect(report.title).toContain(`waiting on removal of the \`${label}\` label`);
      expect(report.findings.map((finding) => finding.check)).toEqual(['merge-block']);
    },
  );

  it('passes a well-titled docs-only PR outright', async () => {
    expect((await evaluatePolicy({ ...pr, changedFiles: ['README.md'] })).outcome).toBe('success');
  });

  it('folds every check into one report, in check order', async () => {
    const report = await evaluatePolicy(pr, [
      stubCheck('first', [{ ...info, check: 'first' }]),
      stubCheck('second', [{ ...block, check: 'second' }]),
    ]);
    expect(report.outcome).toBe('failure');
    expect(report.findings.map((finding) => finding.check)).toEqual(['first', 'second']);
  });

  it('collects the label edits every check planned', async () => {
    const report = await evaluatePolicy(pr, [stubCheck('first', [], ['owned label'])]);
    expect(report.labelsToAdd).toEqual(['owned label']);
    expect(report.labelsToRemove).toEqual([]);
  });

  it('carries the auto-merge arm a check asked for, and none otherwise', async () => {
    const arming: PolicyCheck = {
      name: 'arming',
      evaluate: async () => ({ findings: [], autoMergeArm: 'abc' }),
    };
    expect((await evaluatePolicy(pr, [stubCheck('first', []), arming])).autoMergeArm).toBe('abc');
    expect(await evaluatePolicy(pr, [stubCheck('first', [])])).not.toHaveProperty('autoMergeArm');
  });
});

describe('evaluatePolicy — stale UAT sign-offs', () => {
  const stale = {
    ...pr,
    labels: ['UAT passed'],
    signOffs: [{ label: 'UAT passed', appliedAt: '2026-10-01T11:00:00Z' }],
    headPushedAt: '2026-10-01T12:00:00Z',
    headCommittedAt: '2026-10-01T11:30:00Z',
  };

  it("passes the uat check's planned removals through to the caller", async () => {
    const evaluation = await evaluatePolicy(stale);
    expect(evaluation.staleSignOffs).toEqual([
      { label: 'UAT passed', appliedAt: '2026-10-01T11:00:00Z' },
    ]);
  });

  it('leaves the key off when nothing is stale', async () => {
    expect(await evaluatePolicy(pr)).not.toHaveProperty('staleSignOffs');
  });

  it('removes nothing when the UAT gate is off', async () => {
    const evaluation = await evaluatePolicy(stale, selectChecks({ skipUat: true }));
    expect(evaluation).not.toHaveProperty('staleSignOffs');
  });

  it('removes nothing when staleUat is disabled', async () => {
    const evaluation = await evaluatePolicy(stale, selectChecks({ staleUat: 'disabled' }));
    expect(evaluation).not.toHaveProperty('staleSignOffs');
  });

  it('removes a sign-off a branch update carried when staleUat is strict', async () => {
    const carried = { ...stale, signOffsCarryFrom: '2026-10-01T10:00:00Z' };
    expect(await evaluatePolicy(carried)).not.toHaveProperty('staleSignOffs');
    const evaluation = await evaluatePolicy(carried, selectChecks({ staleUat: 'strict' }));
    expect(evaluation.staleSignOffs).toHaveLength(1);
  });
});

describe('selectChecks', () => {
  it('runs every check by default', () => {
    expect(selectChecks()).toEqual(CHECKS);
    expect(selectChecks({ skipUat: false })).toEqual(CHECKS);
    expect(selectChecks({ staleUat: 'standard' })).toEqual(CHECKS);
  });

  it('keeps every check, in order, whatever staleUat is', () => {
    const names = CHECKS.map((check) => check.name);
    expect(selectChecks({ staleUat: 'strict' }).map((check) => check.name)).toEqual(names);
  });

  it.each([false, true])('throws on an unknown staleUat (skipUat: %s)', (skipUat) => {
    // @ts-expect-error -- an untyped caller, such as the Action, can pass any string.
    expect(() => selectChecks({ skipUat, staleUat: 'off' })).toThrow('stale-uat must be one of');
  });

  it('drops only the UAT gate when skipUat is set', () => {
    expect(selectChecks({ skipUat: true }).map((check) => check.name)).toEqual([
      'merge-block',
      'auto-merge',
      'base-branch',
      'title',
      'attribution',
      'ci-change',
      'dependabot',
    ]);
  });

  it('drops only the attribution check when skipAttribution is set', () => {
    const names = CHECKS.map((check) => check.name).filter((name) => name !== 'attribution');
    expect(selectChecks({ skipAttribution: true }).map((check) => check.name)).toEqual(names);
  });

  it('drops the attribution check when skipped, even with extra agent signals', () => {
    const checks = selectChecks({ skipAttribution: true, agentSignals: { names: ['X'] } });
    expect(checks.map((check) => check.name)).not.toContain('attribution');
  });

  it('keeps the default checks when no extra agent signal is given', () => {
    const agentSignals = { coAuthorEmails: [], branchPrefixes: [''], names: [] };
    expect(selectChecks({ agentSignals })).toEqual(CHECKS);
  });

  it("judges a repo's own agent branch prefix as agent-made", async () => {
    const agentPr = { ...pr, author: { login: 'me', type: 'User' }, headRef: 'agent/x', body: 'x' };
    const checks = selectChecks({ skipUat: true, agentSignals: { branchPrefixes: ['agent/'] } });
    expect((await evaluatePolicy(agentPr, checks)).outcome).toBe('failure');
    const defaults = await evaluatePolicy(agentPr, selectChecks({ skipUat: true }));
    expect(defaults.outcome).toBe('success');
  });

  it('passes a well-titled code change outright with the UAT gate skipped', async () => {
    const report = await evaluatePolicy(pr, selectChecks({ skipUat: true }));
    expect(report.outcome).toBe('success');
    expect(report.findings).toEqual([]);
  });

  it('never touches `UAT needed` with the UAT gate skipped', async () => {
    const report = await evaluatePolicy(
      { ...pr, labels: ['UAT needed'] },
      selectChecks({ skipUat: true }),
    );
    expect(report.labelsToAdd).toEqual([]);
    expect(report.labelsToRemove).toEqual([]);
  });
});

describe('evaluatePolicy — Dependabot PRs with the UAT gate on', () => {
  // bot-automerge merges these unreviewed, and nothing labels them, so each has
  // to pass every check, `uat` included, with no labels at all.
  const manifest = (dependencies: Record<string, string>) =>
    JSON.stringify({ name: 'app', scripts: { dev: 'next dev' }, dependencies });
  const workflow = (checkout: string) =>
    `on: pull_request\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@${checkout}\n      - run: pnpm test\n`;
  const dependabot = (facts: Partial<PullRequestFacts>): PullRequestFacts => ({
    ...pr,
    author: { login: 'dependabot[bot]', type: 'Bot' },
    labels: [],
    ...facts,
  });

  it('passes an npm production bump', async () => {
    const facts = dependabot({
      title: 'fix(deps): bump next from 16.0.1 to 16.0.2',
      body: 'Bumps [next](https://github.com/vercel/next.js) from 16.0.1 to 16.0.2.',
      changedFiles: ['package.json', 'pnpm-lock.yaml'],
      manifestChanges: [
        {
          path: 'package.json',
          baseText: manifest({ next: '^16.0.1' }),
          headText: manifest({ next: '^16.0.2' }),
        },
      ],
    });
    const report = await evaluatePolicy(facts, selectChecks());
    expect(report.outcome).toBe('success');
    expect(report.labelsToAdd).toEqual([]);
    expect(report.findings).toContainEqual(
      expect.objectContaining({
        check: 'uat',
        message: 'No UAT needed: the PR changes only dependencies.',
      }),
    );
  });

  it('passes a GitHub Actions pin bump', async () => {
    const facts = dependabot({
      title: 'chore(deps): bump actions/checkout from 4 to 5',
      body: 'Bumps [actions/checkout](https://github.com/actions/checkout) from 4 to 5.',
      changedFiles: ['.github/workflows/ci.yml'],
      workflowChanges: [
        { path: '.github/workflows/ci.yml', baseText: workflow('v4'), headText: workflow('v5') },
      ],
    });
    const report = await evaluatePolicy(facts, selectChecks());
    expect(report.outcome).toBe('success');
    expect(report.labelsToAdd).toEqual([]);
    expect(report.findings).toContainEqual(
      expect.objectContaining({ check: 'uat', message: 'No UAT needed: the PR changes only ci.' }),
    );
  });
});
