---
type: Reference
title: Adding a policy check
description: The steps to add a check to the pr-policy suite — a module under src/checks/, registration in CHECKS, per-rule tests, and a docs/checks/ page — plus the rules every check must obey.
tags: [pr-policy, checks, contributing]
---

# Adding a policy check

A check is a `BuiltInCheck` (`src/checks/built-in.ts`): a `name` and an async
`evaluate` that turns `PullRequestFacts` into a `BuiltInCheckResult`: findings,
plus edits to any label the package owns outright, which its type limits to
`OwnedLabel`. Its `staleSignOffs` field is reserved for the
[uat](checks/uat.md#a-stale-sign-off-is-removed) check and typed to the UAT
sign-offs. [ci-change](checks/ci-change.md) is the reference implementation.

## Before you start

A rule belongs here only if it is a **fact about the PR's current state** (its
content, including its commits' trailers and head branch, a sign-off label on it, or its current auto-merge request) that
doesn't depend on review history.
Rules about review state or approvals don't belong here; the
UAT _gate_ does, as a hard gate over the labels (see
[checks/uat.md](checks/uat.md)). Rules about whether the PR is safe
against its base _as the base moves_ (staleness, conflicts, base health) belong
in `merge-safety`; which branch it may target is policy, and lives here (see
[checks/base-branch.md](checks/base-branch.md)). If the rule needs to overwrite a label someone
else owns, it is a reconciler and doesn't belong here.

## Steps

1. **Module.** Create `src/checks/<name>.ts` exporting the check, or a
   `src/checks/<name>/` directory (like `ci-change/`) once it has several rule
   modules. Split before a file approaches its cap.
2. **Register.** Add it to `CHECKS` in `src/checks/index.ts`. Array order is
   report order.
3. **Facts.** If the check needs input beyond `PullRequestFacts`, extend the
   interface, `gatherFacts` (`src/github/pull-request.ts`), and `parseFacts`
   (`src/facts.ts`). Keep every field a property of current state, and make
   gathering fail closed: a read error must not look like "nothing changed".
   A human sign-off label should count only through `signOffState`
   (`src/sign-off.ts`), after adding it to `SIGN_OFF_LABELS`.
4. **Tests.** Add `test/checks/<name>.test.ts` with one `it` per rule. Cover the
   gating case and the nearest case that must _not_ fire. Tests stay hermetic.
5. **Docs.** Add `docs/checks/<name>.md` (OKF `type: Library`,
   `resource: src/checks/<name>.ts`) documenting every rule, and link it from
   [`docs/checks/index.md`](checks/index.md). Update the checks table in the README and
   trim any "planned" wording the check just made obsolete.

## Rules every check obeys

- **Report into the one check-run.** Never post a separate check-run.
- **Pick the right effect.** `block` only for something the author can fix;
  `hold` for anything that waits on a human act or another PR, so the check-run
  says nothing needs fixing; `info` for context. A hold's `release` names what it
  waits on (for the title) and who may clear it; the type requires it. Say in the message exactly what clears
  it: a title edit, a human label, a code change.
- **Deterministic.** The same facts always yield the same findings. (The
  [auto-merge guard](checks/auto-merge.md) is why this says facts, not
  content: its facts include when auto-merge was enabled.) No LLM
  judgment, and no network beyond reading the PR itself. Reading its commits,
  their statuses, and compares against its base counts as reading the PR.
- **Err toward gating when a miss is costly.** If a false positive costs a
  human one look and a false negative bypasses a gate, make the check
  trigger-happy, and fix false positives by adding a named rule.
