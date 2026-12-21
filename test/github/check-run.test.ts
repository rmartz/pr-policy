import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PolicyEvaluation } from '../../src/evaluate.js';
import { buildReport } from '../../src/report.js';
import { github, transports } from './fake-github.js';

// GitHub is a boundary: both transports read and write the same fake API.
vi.mock('../../src/lib/github.js', async () => {
  const fake = await import('./fake-github.js');
  return { ghCall: fake.fakeGhCall, ...fake.fakeLabels };
});

const { checkRunBody, postCheckRun, postVerdict, statusBody } =
  await import('../../src/github/check-run.js');

function evaluation(outcome: PolicyEvaluation['outcome']): PolicyEvaluation {
  return { outcome, title: 't', summary: 's', findings: [], labelsToAdd: [], labelsToRemove: [] };
}

const RUNS = 'repos/o/r/commits/sha1/check-runs?check_name=pr-policy&filter=latest';
const now = new Date('2026-09-23T00:00:00Z');

beforeEach(() => {
  github.reset();
});

describe('checkRunBody', () => {
  it('completes a hold as action_required, with one notice saying it is a hold', () => {
    const finding = { check: 'uat', message: 'Waiting for UAT.', effect: 'hold' } as const;
    const body = checkRunBody({ ...evaluation('pending'), findings: [finding] }, now);
    expect(body).toMatchObject({
      status: 'completed',
      conclusion: 'action_required',
      completed_at: now.toISOString(),
      output: {
        annotations: [
          {
            path: '.github',
            start_line: 1,
            end_line: 1,
            annotation_level: 'notice',
            title: 'Merge hold, not a CI failure',
            message: expect.stringContaining('- Waiting for UAT.'),
          },
        ],
      },
    });
  });

  it.each(['success', 'failure'] as const)('annotates nothing on %s', (outcome) => {
    expect(checkRunBody(evaluation(outcome), now).output).toEqual({ title: 't', summary: 's' });
  });

  it('completes success and failure with that conclusion', () => {
    expect(checkRunBody(evaluation('failure'), now)).toMatchObject({
      status: 'completed',
      conclusion: 'failure',
      completed_at: now.toISOString(),
    });
  });
});

describe.each(await transports())('postCheckRun over %s', (_name, makeClient) => {
  const target = () => ({ repo: 'o/r', pr: 7, client: makeClient() });

  it('creates a new run when none is open on the head', async () => {
    github.responses.set(RUNS, { check_runs: [{ id: 1, status: 'completed' }] });
    await postCheckRun(target(), 'sha1', evaluation('success'));
    expect(github.writes).toMatchObject([
      {
        method: 'POST',
        path: 'repos/o/r/check-runs',
        body: { name: 'pr-policy', head_sha: 'sha1' },
      },
    ]);
  });

  it('completes a run an earlier release left in_progress instead of orphaning it', async () => {
    github.responses.set(RUNS, { check_runs: [{ id: 42, status: 'in_progress' }] });
    await postCheckRun(target(), 'sha1', evaluation('pending'));
    expect(github.writes).toMatchObject([
      {
        method: 'PATCH',
        path: 'repos/o/r/check-runs/42',
        body: { status: 'completed', conclusion: 'action_required' },
      },
    ]);
  });

  it('re-posts a hold as a new run, so annotations never pile up on one', async () => {
    github.responses.set(RUNS, {
      check_runs: [{ id: 42, status: 'completed', conclusion: 'action_required' }],
    });
    await postCheckRun(target(), 'sha1', evaluation('pending'));
    expect(github.writes.map(({ method, path }) => [method, path])).toEqual([
      ['POST', 'repos/o/r/check-runs'],
    ]);
  });

  it('updates an open run to a passing verdict too', async () => {
    github.responses.set(RUNS, { check_runs: [{ id: 42, status: 'in_progress' }] });
    await postCheckRun(target(), 'sha1', evaluation('success'));
    expect(github.writes.map(({ method, path }) => [method, path])).toEqual([
      ['PATCH', 'repos/o/r/check-runs/42'],
    ]);
  });

  it('creates and looks up a run under a shadow name instead of pr-policy', async () => {
    github.responses.set(
      'repos/o/r/commits/sha1/check-runs?check_name=pr-policy%20(app)&filter=latest',
      { check_runs: [] },
    );
    await postCheckRun(target(), 'sha1', evaluation('success'), { name: 'pr-policy (app)' });
    expect(github.writes).toMatchObject([{ body: { name: 'pr-policy (app)' } }]);
  });

  it('throws when the open runs cannot be listed', async () => {
    await expect(postCheckRun(target(), 'sha1', evaluation('success'))).rejects.toThrow(
      'could not list pr-policy check-runs',
    );
  });

  it('throws when the run cannot be posted', async () => {
    github.responses.set(RUNS, { check_runs: [] });
    github.failingWrites.add('repos/o/r/check-runs');
    await expect(postCheckRun(target(), 'sha1', evaluation('success'))).rejects.toThrow(
      'could not post the pr-policy check-run',
    );
  });
});

// The commit status is what the merge gate can rely on: a GITHUB_TOKEN check-run can
// be filed into a superseded suite that the gate ignores (#24).
describe('statusBody', () => {
  it.each([
    ['success', 'success'],
    ['failure', 'failure'],
    ['pending', 'failure'],
  ] as const)('maps a %s verdict to the %s status state', (outcome, state) => {
    expect(statusBody(evaluation(outcome), undefined)).toEqual({
      state,
      context: 'pr-policy',
      description: 't',
    });
  });

  it('truncates the description to GitHub’s 140-character limit', () => {
    const long = { ...evaluation('failure'), title: 'x'.repeat(200) };
    expect(statusBody(long, undefined).description).toHaveLength(140);
  });

  it('leads a held description with the hold phrase, even when cut', () => {
    const release = { waitingOn: 'x'.repeat(200), clearedBy: 'A person.' };
    const report = buildReport([{ check: 'uat', message: 'm', effect: 'hold', release }]);
    const { description } = statusBody({ ...evaluation('pending'), ...report }, undefined);
    expect(description).toHaveLength(140);
    expect(description).toMatch(/^Merge hold, not a CI failure: waiting on x/);
  });

  it('names the status context after a shadow name', () => {
    expect(statusBody(evaluation('success'), undefined, 'pr-policy (app)')).toMatchObject({
      context: 'pr-policy (app)',
    });
  });

  it('links the Actions run when one is given', () => {
    expect(statusBody(evaluation('success'), 'https://run')).toMatchObject({
      target_url: 'https://run',
    });
  });
});

describe.each(await transports())('postVerdict over %s', (_name, makeClient) => {
  const target = () => ({ repo: 'o/r', pr: 7, client: makeClient() });
  const statuses = () => github.writes.filter((write) => write.path.includes('/statuses/'));

  it('posts the check-run and mirrors the verdict to the pr-policy commit status', async () => {
    github.responses.set(RUNS, { check_runs: [] });
    await postVerdict(target(), 'sha1', evaluation('pending'));
    expect(github.writes.some((write) => write.path === 'repos/o/r/check-runs')).toBe(true);
    expect(statuses()).toMatchObject([
      { path: 'repos/o/r/statuses/sha1', body: { state: 'failure', context: 'pr-policy' } },
    ]);
  });

  it('posts the status under the same shadow name as the run', async () => {
    github.responses.set(
      'repos/o/r/commits/sha1/check-runs?check_name=pr-policy%20(app)&filter=latest',
      { check_runs: [] },
    );
    await postVerdict(target(), 'sha1', evaluation('failure'), { name: 'pr-policy (app)' });
    expect(statuses()).toMatchObject([{ body: { context: 'pr-policy (app)' } }]);
  });

  it('only warns when the status cannot be set (no statuses: write)', async () => {
    github.responses.set(RUNS, { check_runs: [] });
    github.failingWrites.add('repos/o/r/statuses/sha1');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(postVerdict(target(), 'sha1', evaluation('success'))).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('statuses: write'));
    warn.mockRestore();
  });
});
