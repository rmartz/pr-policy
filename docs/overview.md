---
type: Reference
title: What pr-policy is
description: The suite of read-only PR content classifiers behind the single required pr-policy check-run — what each check judges, what it may write (its own labels and auto-merge arm marker, and the removal of a stale UAT sign-off), and where it sits relative to merge-safety.
tags: [pr-policy, overview, merge-gate]
---

# What pr-policy is

`@rmartz/pr-policy` answers one question about a pull request: **is its content
acceptable under policy?** Each policy rule is a **check**: a read-only
classifier over the PR's current title, description, author, labels, head
branch, commit co-author trailers, and changed files (and, for checks that need them, the changed files' contents and
the PR's auto-merge request). Every check's findings are
folded into **one** [`pr-policy` check-run](check-run-contract.md).

## How a PR is evaluated

1. **Gather facts** about the PR's current state (`PullRequestFacts` in
   `src/policy.ts`): title, labels, head branch, base branch (and the open PRs that head it),
   the commits' `Co-authored-by` trailers (on a person's PR),
   changed paths, both sides of every changed
   workflow file and dependency manifest, who applied each sign-off label on
   the PR (`src/github/sign-offs.ts`), and, while auto-merge is enabled, when it
   was enabled, pr-policy's arm record, and the change at both heads
   (`src/github/auto-merge.ts`).
2. **Run every registered check** (`CHECKS` in `src/checks/index.ts`). Each one
   returns zero or more findings, each a **block** (fixable problem), a
   **hold** (waiting on a human or another PR), or **info**.
3. **Build one report** (`buildReport` in `src/report.ts`). Any block makes the
   check-run `failure`; otherwise any hold makes it `action_required`, titled as
   a merge hold; otherwise it is `success`. See [check-run-contract.md](check-run-contract.md).
4. **Post the check-run**, mirror it to the `pr-policy` commit status the merge
   gate relies on, and write any labels a check owns outright and the
   auto-merge arm marker comment, and remove a
   [stale UAT sign-off](decisions.md#a-stale-uat-sign-off-is-removed). See
   [the commit status](check-run-contract.md#the-commit-status-is-what-the-gate-relies-on).

`pr-policy evaluate --pr <n>` runs all four against a live PR (the plumbing
is in `src/github/pull-request.ts`); `--facts` runs steps 2–3 offline. The
registered checks are listed in [checks/index.md](checks/index.md). Consumers
run it through the `rmartz/pr-policy-action` Action: see
[distribution.md](distribution.md).

## Where it sits in the fleet

| Package         | Question                                         | Kind                                                     |
| --------------- | ------------------------------------------------ | -------------------------------------------------------- |
| `merge-safety`  | Is this PR safe to merge against _current_ base? | Classifier of the PR's **freshness against its base**    |
| **`pr-policy`** | Is this PR's **own content** acceptable?         | Classifier. Reports only; never overrides another party. |

The two are independent. None imports another or reads another's outputs.
They meet only in the consumer's ruleset, where each is a required check. The
boundary reasoning is in [decisions.md](decisions.md).
