#!/usr/bin/env node
// Thin CLI over the policy suite. All judgment lives in the library; this only
// parses arguments and talks to `gh`.
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { selectChecks } from '../checks/index.js';
import { parseStaleUat } from '../checks/uat/stale-mode.js';
import { evaluatePolicy } from '../evaluate.js';
import { parseFacts } from '../facts.js';
import { postVerdict } from '../github/check-run.js';
import { applyLabelEdits, gatherFacts, openPullRequestsAtHead } from '../github/pull-request.js';
import type { GatherOptions } from '../github/pull-request.js';
import { resolveRepoTarget } from '../lib/github.js';

const USAGE = `Usage:
  pr-policy evaluate --pr <n> [--repo <owner/repo>] [--json] [<policy>]
  pr-policy evaluate --sha <sha> [--repo <owner/repo>] [--json] [<policy>]
  pr-policy evaluate --facts <path|-> [<policy>]
  <policy>: [--skip-uat] [--stale-uat <disabled|standard|strict>]
            [--skip-attribution] [--agent-email <email>]...
            [--agent-branch-prefix <prefix>]... [--agent-name <name>]...

--pr     Evaluate a live PR, post the pr-policy check-run and commit status on
         its head, and apply the label edits the checks planned. --json
         prints the evaluation instead and changes nothing.
--sha    Evaluate every open PR whose head is <sha>, as --pr does. For a
         caller trigger that carries a SHA, not a PR.
--facts  Evaluate an offline JSON facts document ("-" reads stdin) and print
         the evaluation. Exits 1 only on "failure". A PR that is only held
         ("pending") exits 0: it has nothing to fix.
--skip-uat
         Don't run the UAT gate, for a repo with no user-acceptance testing.
--stale-uat
         When a push makes a UAT sign-off stale: never (disabled), unless it
         only updates the branch (standard, the default), or always (strict).
--skip-attribution
         Don't check that an agent-made PR's description ends with one
         attribution footer.
--agent-email, --agent-branch-prefix, --agent-name
         Also count a commit co-authored by this email, a head branch with this
         prefix, or a description line naming this agent as agent-made.
         Repeatable; adds to the defaults.`;

async function readInput(path: string): Promise<string> {
  if (path !== '-') return readFile(path, 'utf8');
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

async function main(argv: readonly string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      facts: { type: 'string' },
      pr: { type: 'string' },
      sha: { type: 'string' },
      repo: { type: 'string' },
      json: { type: 'boolean' },
      'skip-uat': { type: 'boolean' },
      'stale-uat': { type: 'string' },
      'skip-attribution': { type: 'boolean' },
      'agent-email': { type: 'string', multiple: true },
      'agent-branch-prefix': { type: 'string', multiple: true },
      'agent-name': { type: 'string', multiple: true },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  if (positionals[0] !== 'evaluate') {
    console.error(USAGE);
    return 2;
  }
  const staleUat = values['stale-uat'];
  const checks = selectChecks({
    skipUat: values['skip-uat'],
    staleUat: staleUat === undefined ? undefined : parseStaleUat(staleUat),
    skipAttribution: values['skip-attribution'],
    agentSignals: {
      coAuthorEmails: values['agent-email'] ?? [],
      branchPrefixes: values['agent-branch-prefix'] ?? [],
      names: values['agent-name'] ?? [],
    },
  });
  const gather = { skipAttribution: values['skip-attribution'] === true };

  if (values.facts !== undefined) {
    const evaluation = await evaluatePolicy(parseFacts(await readInput(values.facts)), checks);
    console.log(JSON.stringify(evaluation, null, 2));
    return evaluation.outcome === 'failure' ? 1 : 0;
  }

  const pr = Number(values.pr);
  const bySha = values.sha !== undefined && values.pr === undefined;
  if (!bySha && (!Number.isInteger(pr) || pr <= 0)) {
    console.error(USAGE);
    return 2;
  }
  const repo = await resolveRepoTarget({ repo: values.repo });
  if (!repo) {
    console.error('Could not resolve owner/repo — pass --repo <owner/repo>.');
    return 2;
  }
  const prs = bySha ? await openPullRequestsAtHead({ repo }, values.sha ?? '') : [pr];
  if (bySha && prs.length === 0)
    console.log(`${repo}@${values.sha ?? ''}: no open PR at that head`);
  for (const number of prs) {
    await evaluateOne({ repo, pr: number }, checks, gather, values.json === true);
  }
  return 0;
}

async function evaluateOne(
  target: { repo: string; pr: number },
  checks: ReturnType<typeof selectChecks>,
  gather: GatherOptions,
  json: boolean,
): Promise<void> {
  const { facts, headSha } = await gatherFacts(target, gather);
  const evaluation = await evaluatePolicy(facts, checks);
  if (json) {
    console.log(JSON.stringify(evaluation, null, 2));
    return;
  }
  await applyLabelEdits(target, evaluation);
  await postVerdict(target, headSha, evaluation);
  const verdict = evaluation.outcome === 'pending' ? 'held' : evaluation.outcome;
  console.log(`${target.repo}#${target.pr}: ${verdict} — ${evaluation.title}`);
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 2;
}
