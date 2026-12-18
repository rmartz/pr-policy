import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompareFile } from '../../src/checks/auto-merge/fingerprint.js';
import { github, transports } from './fake-github.js';

// GitHub is a boundary: both transports read the same raw API responses.
vi.mock('../../src/lib/github.js', async () => {
  const fake = await import('./fake-github.js');
  return { ghCall: fake.fakeGhCall, ...fake.fakeLabels };
});

const { CARRY_LIMIT, gatherSignOffsCarryFrom } = await import('../../src/github/sign-off-carry.js');

const SIGNED_AT = '2026-12-18T12:30:00Z';
const BEFORE = '2026-12-18T12:00:00.000Z';
const AFTER = '2026-12-18T13:00:00.000Z';

const get = (path: string, value: unknown) => github.responses.set(`repos/o/r/${path}`, value);
const commit = (sha: string, tree: string, ...parents: string[]) =>
  get(`git/commits/${sha}`, { tree: { sha: tree }, parents: parents.map((p) => ({ sha: p })) });
const pushed = (sha: string, ...at: string[]) =>
  get(`commits/${sha}/check-suites`, {
    check_suites: at.map((created_at) => ({ created_at })),
  });
const compare = (from: string, to: string, files: CompareFile[], status = 'diverged') =>
  get(`compare/${from}...${to}`, { status, files });
const file = (filename: string, patch: string): CompareFile => ({
  filename,
  status: 'modified',
  patch,
});

const FROM_BASE = file('src/a.ts', '@@ -1,2 +1,2 @@\n ctx\n-old\n+new');

/** `tested` (signed off), then `head`: a merge of the base commit `main1`. */
function baseMerge(brought: CompareFile[], incoming: CompareFile[] = [FROM_BASE]) {
  commit('head', 't2', 'tested', 'main1');
  commit('tested', 't1', 'older');
  compare('main1', 'main', [], 'ahead');
  compare('tested', 'main1', incoming);
  compare('tested', 'head', brought, 'ahead');
}

beforeEach(() => {
  github.reset();
  get('issues/7/events', []);
  pushed('tested', BEFORE);
});

describe.each(await transports())('gatherSignOffsCarryFrom over %s', (_name, makeClient) => {
  const gather = () =>
    gatherSignOffsCarryFrom(
      { repo: 'o/r', pr: 7, client: makeClient() },
      { sha: 'head', baseRef: 'main' },
      SIGNED_AT,
    );

  it('carries over a merge that brings in exactly what the base changed', async () => {
    baseMerge([file('src/a.ts', '@@ -9,2 +9,2 @@ fn\n moved ctx\n-old\n+new')]);
    expect(await gather()).toBe(BEFORE);
  });

  it('does not carry over a merge that also changes product code', async () => {
    baseMerge([FROM_BASE, file('src/b.ts', '@@ -1 +1 @@\n-x\n+y')]);
    expect(await gather()).toBeUndefined();
  });

  it('does not carry over a merge that drops a base change', async () => {
    baseMerge([]);
    expect(await gather()).toBeUndefined();
  });

  it('ignores a hand-resolved test, story, or lockfile', async () => {
    baseMerge([
      FROM_BASE,
      file('src/a.spec.ts', '@@ -1 +1 @@\n-x\n+y'),
      file('src/a.stories.tsx', '@@ -1 +1 @@\n-x\n+y'),
      file('pnpm-lock.yaml', '@@ -1 +1 @@\n-x\n+y'),
    ]);
    expect(await gather()).toBe(BEFORE);
  });

  it.each(['package.json', '.github/workflows/shared.yml'])(
    'does not ignore %s, which is judged by its content',
    async (path) => {
      baseMerge([FROM_BASE, file(path, '@@ -1 +1 @@\n-x\n+y')]);
      expect(await gather()).toBeUndefined();
    },
  );

  it('does not ignore product code renamed into a test path', async () => {
    const renamed = { ...file('test/b.ts', ''), status: 'renamed', previous_filename: 'src/b.ts' };
    baseMerge([FROM_BASE, renamed]);
    expect(await gather()).toBeUndefined();
  });

  it('does not carry over a file list that may be truncated', async () => {
    const many = Array.from({ length: 300 }, (_, n) => file(`src/${n}.ts`, '@@ -1 +1 @@\n+x'));
    baseMerge(many, many);
    expect(await gather()).toBeUndefined();
  });

  it('does not carry over a merge of a branch that is not the base', async () => {
    baseMerge([FROM_BASE]);
    compare('main1', 'main', [], 'diverged');
    get('commits/main1/pulls', [
      { number: 7, merged_at: AFTER, base: { ref: 'main' } },
      { number: 8, merged_at: null, base: { ref: 'main' } },
      { number: 9, merged_at: AFTER, base: { ref: 'other' } },
    ]);
    expect(await gather()).toBeUndefined();
  });

  it('carries over a merge of a stacked parent that has since landed on the base', async () => {
    baseMerge([FROM_BASE]);
    compare('main1', 'main', [], 'diverged');
    get('commits/main1/pulls', [{ number: 6, merged_at: AFTER, base: { ref: 'main' } }]);
    expect(await gather()).toBe(BEFORE);
  });

  it('carries over a merge of the base that leaves every file as it was', async () => {
    commit('head', 't1', 'tested', 'main1');
    commit('tested', 't1', 'older');
    compare('main1', 'main', [], 'identical');
    expect(await gather()).toBe(BEFORE);
  });

  it('does not carry over an unchanged tree that discards another branch', async () => {
    commit('head', 't1', 'tested', 'side');
    commit('tested', 't1', 'older');
    compare('side', 'main', [], 'diverged');
    get('commits/side/pulls', []);
    expect(await gather()).toBeUndefined();
  });

  it('carries over an empty commit, but not an ordinary one', async () => {
    commit('head', 't1', 'tested');
    commit('tested', 't1', 'older');
    expect(await gather()).toBe(BEFORE);
    commit('head', 't2', 'tested');
    expect(await gather()).toBeUndefined();
  });

  it('does not carry over an octopus merge or a root commit', async () => {
    commit('head', 't1', 'tested', 'a', 'b');
    expect(await gather()).toBeUndefined();
    commit('head', 't1');
    expect(await gather()).toBeUndefined();
  });

  it('walks several updates, past one pushed after the sign-off and one never a head', async () => {
    commit('head', 't1', 'second');
    commit('second', 't1', 'first');
    commit('first', 't1', 'tested');
    commit('tested', 't1', 'older');
    pushed('second', AFTER);
    pushed('first');
    expect(await gather()).toBe(BEFORE);
  });

  it('stops at a real change between the sign-off and the latest update', async () => {
    commit('head', 't2', 'fix');
    commit('fix', 't2', 'tested');
    commit('tested', 't1', 'older');
    pushed('fix', AFTER);
    expect(await gather()).toBe(AFTER);
  });

  it('never reaches back past a force push, which can drop the tested head', async () => {
    commit('head', 't1', 'tested');
    commit('tested', 't1', 'older');
    get('issues/7/events', [{ event: 'head_ref_force_pushed', created_at: AFTER }]);
    expect(await gather()).toBe(AFTER);
  });

  it('gives up after the limit', async () => {
    commit('head', 't', 'c0');
    for (let n = 0; n <= CARRY_LIMIT; n += 1) {
      commit(`c${n}`, 't', `c${n + 1}`);
      pushed(`c${n}`, n < CARRY_LIMIT ? AFTER : BEFORE);
    }
    expect(await gather()).toBe(AFTER);
  });

  it.each(['git/commits/head', 'compare/main1...main', 'compare/tested...main1'])(
    'throws when %s cannot be read, rather than calling the sign-off stale',
    async (path) => {
      baseMerge([FROM_BASE]);
      github.responses.delete(`repos/o/r/${path}`);
      await expect(gather()).rejects.toThrow(`could not read repos/o/r/${path}`);
    },
  );
});
