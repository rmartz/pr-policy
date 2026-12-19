---
type: Design
title: How pr-policy reaches consuming repos
description: The npm package this repo publishes, the rmartz/pr-policy-action composite Action that consumers pin and Dependabot bumps, how this repo gates itself through that same Action, and how a hosted caller runs the library with a token instead of gh.
tags: [pr-policy, distribution, github-actions]
---

# How pr-policy reaches consuming repos

## The package (this repo)

`@rmartz/pr-policy` is published to npmjs (public, with provenance; versions up to
0.2.0 were also published to GitHub Packages and stay there) by
[release.yml](../.github/workflows/release.yml) on every releasable push to
`main`. The version lives only in the git tag. `package.json` stays `0.0.0`.

## The Action: `rmartz/pr-policy-action`

Consumers don't install the CLI themselves. The
[`rmartz/pr-policy-action`](https://github.com/rmartz/pr-policy-action) composite
Action pins a released CLI in its own lockfile and re-releases whenever
Dependabot bumps that pin, following `repo-hygiene-action` and
`bot-automerge-action`. A consumer adds one `pull_request_target` caller
workflow, pins the Action by SHA, and requires the `pr-policy` status. The caller,
its permissions, and why `pull_request_target` is safe here are in the Action's
[consumer guide](https://github.com/rmartz/pr-policy-action/blob/main/docs/consuming.md).

So a change here reaches consumers in three hops: a release of this package, a
Dependabot bump and release of the Action, then each consumer's Dependabot bump
of its Action pin.

### Caller triggers

The caller's `pull_request_target` types decide when the suite runs. Besides
the PR events every check needs (`opened`, `synchronize`, `reopened`, `edited`,
`labeled`, `unlabeled`, and the draft flips), the
[auto-merge guard](checks/auto-merge.md) needs `auto_merge_enabled` and
`auto_merge_disabled`: the first records the head auto-merge was armed on, and
the second re-evaluates a PR whose guard no longer applies. Without them the
guard is effectively bound to the SHA, blocking even a clean branch update,
and one narrow gap opens (see
[the check's known gaps](checks/auto-merge.md#failing-closed)). A hosted caller subscribes to the same
`pull_request` webhook actions.

## Self-consumption

This repo gates its own PRs through the same released Action
([pr-policy.yml](../.github/workflows/pr-policy.yml)), and `pr-policy` is a
required check on its ruleset. It is judged by the **released** policy, never by
the code under review, so a change to a check takes effect here only after it
ships through the Action like it does everywhere else.

## Hosted callers: the library with a token

A caller with no `gh` binary, such as a GitHub App's webhook server, runs the
library directly. Every GitHub call in `src/github/` goes through one
`GitHubClient` ([`src/github/client.ts`](../src/github/client.ts)), with two
implementations:

| Client              | Used by                | Reaches GitHub through                                                     |
| ------------------- | ---------------------- | -------------------------------------------------------------------------- |
| `createGhClient`    | the CLI and the Action | the vendored `gh` transport, with its retry and GraphQL fallback (default) |
| `createFetchClient` | hosted callers         | `fetch` with a bearer token, following `Link` pagination, with no retry    |

The I/O functions (`gatherFacts`, `openPullRequestsAtHead`, `applyLabelEdits`,
`postVerdict`) take a target whose optional `client` selects the transport.
Without one they use `gh` in the target's `cwd`, so the CLI is unchanged.
`applyLabelEdits` applies every edit the checks planned: the labels, the stale
UAT sign-offs the `uat` check found (`staleSignOffs`, each removed only after
re-reading the label events), and the auto-merge arm marker comment:

```ts
const client = createFetchClient({ token: installationToken });
const target = { repo: 'owner/name', pr: 42, client };
const { facts, headSha } = await gatherFacts(target, { staleUat: 'standard' });
const checks = selectChecks({ skipUat: false, staleUat: 'standard' });
const evaluation = await evaluatePolicy(facts, checks);
await applyLabelEdits(target, evaluation);
await postVerdict(target, headSha, evaluation);
```

Both options are the defaults; pass the same
[`staleUat`](checks/uat.md#how-strictly-a-sign-off-goes-stale) to both calls.

Both clients fail the same way. A read returns `null`, and a read the facts
depend on throws rather than reading as "absent". The exceptions fail safe by
reading as absent: a user's permission (`none`, which never passes a gate) and
the head commit time (`headCommittedAt`, without which no stale sign-off is
removed). A failed read of the commits a UAT sign-off might carry over also
leaves that time absent, so the gate holds and the label stays. The tests run every gatherer
over both clients against the same raw API responses.

A wrapper does a little more than `pr-policy evaluate`, and the library exports
those pieces too, so the Action and a hosted App behave the same:

- **Per-check statuses.** `checkStatuses(checks, evaluation.findings)` gives one
  informational `pr-policy / <check>` status per check that ran, and
  `postCheckStatuses` posts them. The `pr-policy` verdict status stays the gate.
- **The Dependabot `ci` retitle.** `ciRetitle(facts)` returns the `ci` title a
  Dependabot linter or formatter bump needs, or `undefined`. The library never
  renames a PR, so applying it (opt-in) is the wrapper's job.
- **A shadow name.** `postVerdict(target, sha, evaluation, { name })` posts the
  check-run and status under another name, such as `pr-policy (app)`, while a
  second poster is compared against the one that still owns `pr-policy`. Two
  creators posting one context would overwrite each other. The contract name
  is unchanged: a caller switches to `pr-policy` at cutover.
