---
type: Reference
title: The check-run and label contract
description: The external names pr-policy is bound to — the pr-policy check-run and its mirrored commit status, the CI gate labels, the UAT sign-off labels and the UAT needed label, the breaking-waiver label, the blocking labels, and the epic label — what its failure, pending, and success states mean, which checks report into it, and why there is exactly one check-run.
tags: [pr-policy, contract, labels, check-run, commit-status]
---

# The check-run and label contract

The strings below are read outside this repo. They are declared once
in [`src/contract.ts`](../src/contract.ts) and pinned by `test/contract.test.ts`.
Renaming any of them is a coordinated cross-repo migration, never a local
refactor.

## `pr-policy`: the check-run

The one check-run this package posts, mirrored to a commit status with the same
context (see [below](#the-commit-status-is-what-the-gate-relies-on)). Consumers
mark it a **required status check** on the default-branch ruleset, and match it
by literal name. That's why the name is frozen from `v0.1.0`.

Each finding has an **effect** (`src/policy.ts`), and the strongest one sets the
check-run's state:

| Effect  | Meaning                                 | Check-run state                         | Commit status |
| ------- | --------------------------------------- | --------------------------------------- | ------------- |
| `block` | A problem the author can fix (a title). | `completed` / `failure` (red)           | `failure`     |
| `hold`  | Waiting on a human act (a sign-off).    | `in_progress`, no conclusion (pending)  | `pending`     |
| `info`  | Context only.                           | doesn't gate; `success` if nothing else | `success`     |

A `block` outranks a `hold`, so the author sees what they can act on. The
summary lists every finding, attributed to its check.

**Why a hold is pending, not red.** Nothing is broken while a PR waits for a
sign-off. A red check reads as a failing build to people and to every routing
rule that scans for failures, and would send the PR round a fix pass that
cannot clear it. A required check that is `in_progress` still holds the merge.

A pending run is never completed by the job that posted it. The next evaluation
of the same head **updates** that run instead of creating another, so no
orphaned pending run sits beside the real verdict. GitHub marks a run that stays
incomplete for 14 days as `stale`; that still holds the merge, and the next
event on the PR posts a fresh run.

Findings come from these checks, in this order:
[`merge-block`](checks/merge-block.md),
[`auto-merge`](checks/auto-merge.md),
[`base-branch`](checks/base-branch.md), [`title`](checks/title.md),
[`attribution`](checks/attribution.md) (unless the repo
[turns it off](checks/attribution.md#configuring-it)),
[`ci-change`](checks/ci-change.md), [`uat`](checks/uat.md) (unless the
repo [turns UAT off](checks/uat.md#repos-without-uat)), and
[`dependabot`](checks/dependabot.md). A PR waiting on
both a CI sign-off and UAT holds twice, and the title reads "Waiting on 2 human
sign-offs".

### The commit status is what the gate relies on

Every verdict also sets a commit status with the context `pr-policy` and the
same state. The check-run's title becomes its description, cut to GitHub's
140-character limit, and it links the Actions run when there is one. The status
exists because the check-run alone can leave a PR `BLOCKED` while every check
shows green (rmartz/merge-safety#73):

- A check-run created with `GITHUB_TOKEN` gets no check suite of its own. GitHub
  files it into the head SHA's **oldest `github-actions` suite**.
- When a newer run of that suite's workflow and event lands on the same SHA,
  GitHub treats the older suite as superseded, and **the merge gate ignores
  every check-run in it**. REST and GraphQL's `isRequired` rollup still report
  the run as `SUCCESS`, and re-running doesn't help, because the new run goes
  into the same old suite.

A commit status belongs to no suite, so nothing can supersede it. The check-run
is kept, with the same verdict, for tooling that reads it by name.

Setting the status needs `statuses: write` in the caller workflow. Without it the
check-run still posts and the run logs a warning, but the PR stays exposed to
the superseded-suite block. A status set with a workflow's `GITHUB_TOKEN` is
attributed to the GitHub Actions app, so a ruleset that pins `pr-policy` to it
(`integration_id: 15368`) should accept the status too; rmartz/pr-policy#24
tracks confirming that on a consumer after release.

### One check-run for the whole suite

There is exactly **one** check-run, however many checks the suite grows. A new
check reports into it rather than posting its own, so adding a check never
requires a ruleset edit in every consumer. `repo-hygiene` bundles its checks
behind a single status for the same reason.

## `CI approval needed`: the CI merge-gate label

Owned outright by the [CI-change check](checks/ci-change.md), one of the two
labels this package writes (with [`UAT needed`](#uat-needed-the-uat-wait-label)).
It is applied when a workflow change loosens CI or changes what an existing
check enforces in a way not shown to be strictly stricter (a loosening or
ambiguous indicator). A change that only strengthens CI never gets it. It stays
on after sign-off as the audit record. While it is present
without the sign-off, the CI-change check reports a `hold`, leaving `pr-policy`
pending.

## `CI change approved`: the human sign-off

Read-only here. **This package never applies it.** It is the deliberate human act
the CI gate exists to require, and it is the only sanctioned sign-off. It counts
only when a user with write, maintain, or admin permission applied it (see
[who can sign off](checks/uat.md#who-can-sign-off)). The check re-runs on
`labeled`, so applying it clears the finding.

When a person expressly asks an agent session for a targeted CI change, that
session may apply the label itself, quoting the request. It still counts only
under the same write-permission rule, and pr-policy itself still never applies
it.

## `UAT passed` and `no UAT needed`: the UAT sign-offs

**This package never applies them.** It removes one only when it is stale:
applied before the current head was pushed, with more than a
[branch update](checks/uat.md#a-sign-off-carries-over-a-branch-update) since, so
the person just applies it again
([why](decisions.md#a-stale-uat-sign-off-is-removed)). A repo can make that
[stricter or turn it off](checks/uat.md#how-strictly-a-sign-off-goes-stale). Either one,
applied by a trusted user after the current head was pushed, or carried over
branch updates since, passes the
[UAT gate](checks/uat.md). `UAT passed` is the statement that a person tested
the PR's current head. `no UAT needed` is a waiver from the session that tested
a minor change's current head itself. Both are
[bound to the head](checks/uat.md#sign-offs-are-bound-to-the-head). The legacy
alias `tested` is [no longer read](checks/uat.md#tested-no-longer-counts).

## `UAT needed`: the UAT wait label

Owned outright by the [UAT check](checks/uat.md#uat-needed-marks-prs-waiting-for-a-sign-off).
It is on a ready-for-review PR exactly while the `uat` check holds it for a
sign-off, and off otherwise, drafts included. It only reflects the gate: the
`hold` finding is what keeps `pr-policy` pending, so removing the label by hand
clears nothing, and the next run puts it back.

## `contained break`: the dependency-major waiver

Read-only here. **This package never applies or removes it.** It is a judgment
that a dependency major bump doesn't reach the package's consumers, such as a
wrapper Action that absorbs its CLI's major. Applied by a trusted user, it
clears the [title check](checks/title.md#waiving-a-dependency-major)'s
dependency-major rule, so the PR releases without `!`. It waives nothing else.

## `do not merge`, `dnm`, `blocked`, `escalation needed`, and `parked`: the blocking labels

Read-only here. **This package never applies or removes them.** While any one is
on the PR, the [merge-block check](checks/merge-block.md) holds `pr-policy`
pending.

## `pr-policy:auto-merge-armed`: the arm marker tag

The tag that opens the [auto-merge guard](checks/auto-merge.md)'s marker
comment, `<!-- pr-policy:auto-merge-armed <sha> -->`. Only this package reads
it, but one release writes what the next reads, so renaming it strands every
armed PR, which then fails closed.

## `epic`: the accumulator label

Read-only here. **This package never applies or removes it.** It marks a PR
whose branch other PRs may merge into; the
[base-branch check](checks/base-branch.md) reads it on the PR and on the PR that
heads its base branch, ignoring case.
