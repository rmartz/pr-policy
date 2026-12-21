---
type: Library
title: Blocking labels
description: The merge-block check — holds pr-policy pending while a PR carries do not merge, dnm, blocked, escalation needed, or parked, how labels are matched, why it holds rather than blocks, and why any actor's label counts.
resource: src/checks/merge-block.ts
tags: [pr-policy, labels, merge-gate]
---

# Blocking labels

The `merge-block` check (`src/checks/merge-block.ts`) holds `pr-policy` pending
while the PR carries any of these labels:

| Label               | Usual meaning                                     |
| ------------------- | ------------------------------------------------- |
| `do not merge`      | A person's explicit veto.                         |
| `dnm`               | Shorthand for `do not merge`.                     |
| `blocked`           | Waiting on something outside the PR.              |
| `escalation needed` | An agent's verdict that a person must decide it.  |
| `parked`            | Held on purpose while a person decides its value. |

Because `pr-policy` is a required check, the label stops every merge path: a
person pressing merge, native auto-merge, and bot-automerge. `escalation needed`
matters most for the two automated paths: an agent may arm auto-merge, and
bot-automerge re-arms a Dependabot patch or minor on every rebuild, so without
the hold an escalated PR could merge with no person looking. See
[decisions](../decisions.md#escalation-needed-holds-the-merge).

`parked` holds a PR from all activity, not only merging, while a person decides
whether it is worth having. By convention only that person puts it on or takes
it off, and nothing removes it automatically; pr-policy honors it from anyone,
like every blocking label. Here it does what every blocking label does: it
holds the merge. See [decisions](../decisions.md#parked-holds-the-merge).

Matching ignores case and treats `-`, `_`, and spaces alike, so `Do Not Merge`,
`do-not-merge`, and `DO_NOT_MERGE` all count. The finding names each label as
spelled on the PR. The names are pinned in `src/contract.ts`.

| PR state                    | Findings                      | `pr-policy`      |
| --------------------------- | ----------------------------- | ---------------- |
| One or more blocking labels | one `hold` naming every label | pending          |
| No blocking label           | none                          | passes this gate |

The caller runs on `labeled` / `unlabeled`, so removing the label re-evaluates
the PR straight away.

## A hold, not a block

The label records a decision a person owns: a person's veto, an agent's
verdict that a person must decide, or a deliberate park. The author can't clear it by changing the
PR's content, only a person removing the label can. That is the definition of a
[hold](../check-run-contract.md#pr-policy-the-check-run).

## Any actor's label counts

Unlike a sign-off, a blocking label isn't read through `signOffState`. A sign-off
_lifts_ a gate, so it counts only from someone who could merge. A blocking label
only _adds_ one, so honoring it from a bot or a triage user fails safe: the
worst case is a PR that waits for a person to look.

The check never applies or removes a blocking label.
