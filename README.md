# @rmartz/pr-policy

**Is this pull request's content acceptable under policy?** `pr-policy` answers
that on every PR, statically, from the PR's diff, title, description, changed paths, head branch, and commit trailers, plus its auto-merge request. It
doesn't rely on a reviewer remembering to check.

Each policy rule is a small read-only classifier. All of them report into **one**
`pr-policy` check-run, which the consumer's ruleset requires. A fixable problem
(a bad title) fails it. A PR that is only waiting, on a human sign-off or another
PR, gets a red check titled "Merge hold, not a CI failure", which says what it
waits on and that nothing needs fixing. Either stops the merge. Adding a rule
later never adds a new required-status name.

## Checks

| Check                                                                 | Blocks when                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Blocking labels** ([docs](docs/checks/merge-block.md))              | The PR carries `do not merge`, `dnm`, `blocked`, `escalation needed`, or `parked` (shows as a merge hold).                                                                                                                                                                                   |
| **Auto-merge guard** ([docs](docs/checks/auto-merge.md))              | Auto-merge is enabled (other than by a bot on its own PR) and the head that would merge carries a different change from the head it was armed on. A clean branch update or rebase re-arms instead.                                                                                           |
| **CI-change classification** ([docs](docs/checks/ci-change.md))       | A `.github/workflows/**` change loosens CI or changes what an existing check enforces, and no human has applied `CI change approved` (shows as a merge hold). New checks and strictly stricter ones pass.                                                                                    |
| **Base branch** ([docs](docs/checks/base-branch.md))                  | The PR targets a branch other than the default and it isn't a non-epic PR on an open epic's branch. A stacked PR waits for its base PR (shows as a merge hold); a base no open PR heads blocks.                                                                                              |
| **Title-type rules** ([docs](docs/checks/title.md))                   | The squash title isn't a valid Conventional Commit, puts `!` on a non-functional type, disagrees with the `breaking change` label, types a linter/formatter bump as a non-release, non-`ci` type, or changes paths its type rules out (`docs`, `test`, `refactor`, `ci`).                    |
| **Attribution footer** ([docs](docs/checks/attribution.md))           | An agent-made PR (an agent co-author trailer, an agent branch, or an attribution line in the body) has more than one attribution line, or its description doesn't end with a `---` line and one attribution line. Human and bot PRs are skipped.                                             |
| **UAT sign-off** ([docs](docs/checks/uat.md))                         | The PR isn't docs, tests, CI, repo tooling, dependency-only, repo metadata, or a `refactor`, and no trusted user has applied `UAT passed` or `no UAT needed` since the last push that makes one stale (shows as a merge hold, labels a ready PR `UAT needed`, and removes a stale sign-off). |
| **Dependabot claim verification** ([docs](docs/checks/dependabot.md)) | A Dependabot PR touches a non-dependency path, changes a dependency its description doesn't claim, pins a version other than the claimed one, or edits anything Dependabot never edits (a `package.json` script, a workflow step).                                                           |
| Domain labels (backlog)                                               | Never blocks. Additive path-glob → domain-label map.                                                                                                                                                                                                                                         |
| Milestone inheritance (backlog)                                       | Never blocks. Issue → PR milestone.                                                                                                                                                                                                                                                          |

The design, and why this is separate from `merge-safety`, is
in [docs/decisions.md](docs/decisions.md).

## Using it

Add the [`rmartz/pr-policy-action`](https://github.com/rmartz/pr-policy-action)
caller workflow and require the `pr-policy` status on your default branch. Setup
is in its [consumer guide](https://github.com/rmartz/pr-policy-action/blob/main/docs/consuming.md).

## Library and CLI

Every check is importable. The `pr-policy` CLI is a thin wrapper around them:

```bash
pr-policy evaluate --pr 12 --repo rmartz/pr-policy            # post the check-run, status + labels
pr-policy evaluate --pr 12 --repo rmartz/pr-policy --json     # evaluate only, change nothing
pr-policy evaluate --facts pr.json                            # offline, from a JSON facts file
pr-policy evaluate --pr 12 --repo rmartz/pr-policy --skip-uat # for a repo with no UAT
pr-policy evaluate --pr 12 --stale-uat strict                # every push makes a UAT sign-off stale
pr-policy evaluate --pr 12 --agent-branch-prefix agent/      # also count agent/ branches as agent-made
pr-policy evaluate --pr 12 --skip-attribution                # no attribution-footer convention
pr-policy evaluate --sha <sha> --repo rmartz/pr-policy        # re-run every open PR at that head
```

## Documentation

- [What pr-policy is](docs/overview.md)
- [Policy checks](docs/checks/index.md)
- [The check-run and label contract](docs/check-run-contract.md)
- [Adding a policy check](docs/adding-a-check.md)
- [How pr-policy reaches consuming repos](docs/distribution.md)
- [Design decisions](docs/decisions.md)

---

🤖 Created by Claude Opus 5.5
