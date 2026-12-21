---
type: Design
title: Design decisions
description: Why pr-policy is a suite behind one check-run, why the verdict is mirrored to a commit status, why it is read-only and separate from merge-safety, how the CI approval label is reconciled, why CI sign-off is needed only for a loosened or changed check and how strictly-stricter edits and shipped reusable workflows are judged, why a held PR posts a completed red check that says it is a hold, how the title rules treat `!`, labels, and CI changes, why a dependency major is breaking unless a person waives it, why an own-CI change is never forced to ci, why the UAT gate lives here and classifies on its own since the PR automation was retired, why the uat-label check and the tested alias were dropped, why tests and refactors are UAT-exempt, how a repo turns it off, who can sign off, why both UAT sign-offs are bound to the head but carry over a branch update, why a stale UAT sign-off is removed, why each repo sets how strictly one goes stale, why pr-policy writes a UAT needed label, why a blocking label holds from any actor, why escalation needed is a blocking label again, why parked is a blocking label, why the merge target is policy, why Dependabot PRs are checked against their own description, why an agent-made PR must end with one attribution footer and how agent-made is told, why auto-merge is bound to the change it was armed on and recorded in a marker comment, why a Dependabot rebuild of the same update counts as the same change, and the questions still open.
tags: [pr-policy, design, decisions]
---

# Design decisions

When a question below is settled, move it to the decided list and trim the
discussion.

## Decided

### A suite behind one check-run

The unifying property is **a deterministic fact about a PR's own content** that
today reaches a merge gate through an agent turn or an ad-hoc script. The first
two checks are CI-change classification and title-type rules. Every check reports
into one `pr-policy` check-run, so the required-status contract is set once and
never grows. See [check-run-contract.md](check-run-contract.md).

### Read-only

Overwriting labels another party owns (verdict labels, UAT labels) is a larger
trust grant than reporting. Reading a UAT label to gate the merge is not; see
[the UAT gate](#uat-is-a-hard-gate-here). This package writes only the two
labels it owns outright, `CI approval needed` and
[`UAT needed`](#pr-policy-labels-prs-waiting-for-uat), and its own
[auto-merge arm marker](#auto-merge-is-bound-to-the-change-it-was-armed-on)
comment. The
registered checks' label edits are typed to those two labels (`OwnedLabel`,
`src/checks/built-in.ts`), so writing any other is a compile error; the exported
`CheckResult` stays open for a hosted caller's own checks. The one exception is
that it [removes a stale UAT sign-off](#a-stale-uat-sign-off-is-removed), typed
to the two UAT sign-offs (`HeadBoundSignOff`); it never applies one.

### Title rules block; they never rename

The squash merge uses the PR title, so the title is the commit subject that
reaches `main`. Native auto-merge has no merge-time step that could rewrite it, and renaming the PR here would rewrite author-owned
text and re-trigger CI. So the title check stays
red until the author (or `/fix-review`) fixes the title. See
[checks/title.md](checks/title.md).

### Not part of merge-safety

1. **Dependencies.** CI classification needs a YAML parser, and merge-safety has
   no runtime dependencies by design.
2. **Different kind of red.** A merge-safety red clears itself (rebase, resolve,
   wait). A CI-loosening red waits on a person. Changing what the frozen
   `merge-safety` check means would be a fleet-wide semantic change.
3. **Different subject.** merge-safety judges whether a PR is still safe as its
   base moves. This judges the PR's own current state, including which branch
   it targets (see [below](#the-merge-target-is-policy)).

### The verdict is mirrored to a commit status

A `GITHUB_TOKEN` check-run can land in a superseded check suite, which the merge
gate ignores while it still reads green. So every verdict also sets a
`pr-policy` commit status, following rmartz/merge-safety#74. The check-run
stays, so the name and the "one check-run" contract are unchanged. A failed
status only warns, so a caller that hasn't granted `statuses: write` loses the
mirror, not the check. See
[check-run-contract.md](check-run-contract.md#the-commit-status-is-what-the-gate-relies-on).

### Distributed as a package plus a composite Action

See [distribution.md](distribution.md). The composite-Action wrapper follows
the same pattern as `repo-hygiene-action` and `bot-automerge-action`.

### The CI approval label and `/review`

The [`ci-change` check](checks/ci-change.md) follows two policies:

- **Label removal:** reconcile `CI approval needed` to the current head while no
  one has signed off. Never remove it once `CI change approved` is present; it
  stays as the audit record. A loosening pushed _after_ sign-off is still
  covered by it, because the gate reads the label; the check's findings still
  show it. Closing that gap is a gate-model change, not a change here.
- **`/review` defers entirely** for the classification, and now for title
  typing too (the title check owns `ci`-typing and the breaking-marker rules).
  The composition judgment that a loosening must stand alone stays with the
  review.

### CI sign-off only for a loosened or changed check

The fleet's CI sign-off rule asks for `CI change approved` only when a change
loosens CI or changes what an existing check enforces. A new check, or an
existing one made strictly stricter, is a strengthening and needs none, even in
a PR that also changes product code. So
the [`ci-change` check](checks/ci-change.md) holds on a loosening or ambiguous
indicator and passes a strengthening, whatever else the PR touches.

Telling "stricter" from "different" is the hard part, and the check only claims
what a workflow diff can show:

- **Additions are structural.** A new workflow, job, step, or matrix entry adds
  a check; the containment backstop proves it. Containment also passes a field
  an existing job or step gained, such as `working-directory:`, which is a gap
  (rmartz/pr-policy#134).
- **Stricter edits come from a closed vocabulary.** A lowered `max-warnings`,
  a raised `fail-under`, `strict` turned on, a lowered `timeout-minutes`. The
  list is explicit because names lie: `--min-severity` raised reports fewer
  issues, and `--max-depth` lowered scans less. A bound outside the list holds,
  whichever way it moved. So does a known bound added where there was none:
  the value in force before (a tool default or config file) is unknown.
- **A known direction names a loosening.** The same vocabulary that proves a
  bound tightened proves one loosened or removed (`threshold-loosened`), a
  strict switch turned off (`strict-disabled`), and a timeout raised
  (`timeout-raised`). These are loosening indicators, not ambiguous ones.
- **A swallowed failure is a loosening.** A command that gains an `||`, an
  `exit 0` (anywhere, including `then exit 0`), or a `set +e` /
  `set +o errexit` can now succeed when a check in it fails, so it is
  `failure-ignored` and holds even on a shipped workflow. Any `||` counts, not
  only `|| true` (`|| /bin/true` swallows just as well), except one whose right
  side still fails: `|| exit N` or `|| return N` with N from 1 to 9, or
  `|| false`.
- **A pure append adds a check.** A command that is exactly the base, then
  `&&` and one simple command, still runs the base and still fails the step,
  so it passes as `check-appended`. Anything after that command (a new line,
  `;`, `&`, grouping) may decide the status instead, and holds.
- **Anything else holds.** A rewritten command, a swapped action, or a changed
  or removed input may tighten or loosen, and a diff can't say which. A false
  hold costs one label; a false pass skips the sign-off.
- **A command is compared word by word.** A `run:` value is opaque shell with
  no tree to compare, so after the YAML is parsed it is split into words (a
  line break is a word). That is why only the base plus vocabulary edits, or a
  pure `&&` append, pass: it is a parsed value, not diff text.

A `with:` input an existing step gains passes, like every other field an
existing step gains, unless it is a known bound: a new `max-lines` may raise
the value the action defaulted to, so it holds. Holding every gained input
would cost a label on maintenance such as `cache: pnpm` on
`actions/setup-node`, while a gained `working-directory:` still passed, so
gained inputs are treated like every other gained field. The remaining gap for
all of them is rmartz/pr-policy#134.

Thresholds outside `.github/workflows/**`, such as a repo-hygiene file cap, are
outside this check's input, so a change to them is never gated here. Widening
the input would mean reading and comparing each tool's config format.

A shipped reusable workflow (`workflow_call` only, on every side that exists)
is product code, so only its loosening holds: loosening it still needs the
sign-off unless the change was expressly requested. Its ambiguous edits don't
hold, which accepts a gap: a loosening seen only as ambiguous, like an `if:`
rewritten to match less, passes there. Holding them would gate every product
edit to the workflow. Every loosening the classifier can read still holds.

An expressly requested CI change needs nothing from pr-policy (see
[`CI change approved`](check-run-contract.md#ci-change-approved-the-human-sign-off)).

The command comparison has known limits that only matter on a shipped
workflow, where `check-changed` passes: a repeated or commented-out flag, a
removed `set -e`, a new pipe under the default shell, and the identity of a
multi-line script that starts with `set …`. They are tracked in
rmartz/pr-policy#136. Each one only holds less on a shipped workflow, so they
were accepted, documented, rather than holding the whole change back.

### A hold is a completed red that says it is a hold

Findings carry an effect: `block`, `hold`, or `info`. A `block` is a problem the
author can fix. A `hold` waits on something else, like `CI change approved` or a
base PR, and no code change clears it.

A hold used to be posted `in_progress` (pending), so that it wouldn't read as a
broken build. That was reversed: agents read pending as "CI still running"
and waited on a check that no run would ever complete. merge-safety changed the
same way, so the fleet has one convention.

- **`action_required`, not `neutral`.** Only `success`, `skipped` and `neutral`
  satisfy a required check, so `action_required` still holds the merge and
  `neutral` would let a loosening merge unsigned. Commit statuses have no such
  state, so the mirrored status is `failure`.
- **Red has to explain itself.** Tools count `action_required` as failed, and a
  red check invites a fix pass that can't clear a human gate. So a hold-only
  verdict leads with [the hold phrase](check-run-contract.md#merge-hold-not-a-ci-failure-the-hold-phrase),
  and says nothing needs fixing and who may clear it. With a `block` present the
  phrase stays out of the title, because there is something to fix.
- **The library's `outcome` stays `pending`.** It is how callers tell held from
  blocked, and renaming it would break them. It is a `feat`: what can merge is
  unchanged.

### Title rules: `!`, labels, and what counts as CI

The title check expresses the `!` ↔ label reconciliation as findings rather
than a rewrite: a functional title's `!` must agree
with `breaking change` / `hotfix` in both directions, and `breaking change` on a
non-functional type blocks. release-please release PRs are exempt.

Only a **substantive** workflow change counts as CI. A pure
action-pin bump or comment-only edit keeps its Dependabot `chore` type.
Otherwise every Dependabot `github-actions` PR in the fleet would be flagged, and
the checklist deliberately gives those PRs `chore`.

### A dependency major is breaking unless a person waives it

merge-safety reads a PR's breaking status from its title's `!` alone
(rmartz/merge-safety#85). Deciding which PRs need that `!` is title policy, so
the title check owns it: a dependency major bump on a functional type blocks
until the title has `!` and `breaking change`.

The diff can't tell whether a bump reaches consumers, so a person decides. The
waiver is a label, `contained break`, trusted through `signOffState`, because it
is the same kind of judgment as a UAT waiver. The alternatives were weaker:

- Honoring a human's _removal_ of `breaking change` would read the label's
  history, which a content check doesn't read.
- A per-repo list of exempt dependencies bakes in "this wrapper never exposes
  its CLI's majors", which is false the first time the CLI's break leaks through
  an input. A per-PR judgment is right each time.

It stays a `block`, not a `hold`: the author can always clear it by adding the
`!`, so nothing here waits only on a human. This replaces merge-safety's
add-only label, which re-added itself after every human removal
(rmartz/merge-safety#82).

### `docs`, `refactor`, `test`, and `ci` are checked against their paths

A `docs` PR may change only Markdown, a `test` PR only test files and Markdown,
and a `refactor` PR no test file (rmartz/pr-policy#28). A `ci` PR may change
only CI and tooling (rmartz/pr-policy#86). All four block.
Markdown is always docs, so `test` and `refactor` may update docs alongside
their change. A `docs` or
`test` title on code hides the change from the release. A refactor that edits
its own tests removes the evidence that behaviour is unchanged, so coverage
lands first as a `test:` PR. The strictness is deliberate: a refactor that must
update test imports is split too. The rules read the changed paths, plus both
sides of a changed workflow or manifest, so they stay content-only.

The `ci` rule allows the repo's own `scripts/**`, because a replay of 283 fleet
`ci:` PRs found those changes were always repo tooling (audits, CI checks,
release helpers). It keeps blocking `package.json` fields outside the
dependency blocks and build or deploy config (`vercel.json`, `tsconfig.json`):
each decides what is built, published, or deployed, so it can change what ships.

The `ci` rule exists because the review treats these four types as needing no
UAT, the `uat` check exempts `refactor`, and the author picks the title. An
unchecked type would be a way around UAT, so the exemption is only as strong as
these rules. The `ci` rule and
the UAT trivial-path rules read one module (`src/checks/path-kinds.ts`), so they
can't drift.

### `chore` is left to the review

`chore` claims the PR changes no behaviour, and that is a judgement about
content that no path list captures. Moving modules from a horizontal to a
vertical layout touches only source and changes nothing; a one-line config edit
can change everything. A static rule would either block honest chores or pass
dishonest ones, so the review judges it. The consequence is that a `chore`
title can't exempt a PR from UAT: the `uat` check judges it by the trivial-path
rules, like `feat` or `fix`, and leaves the rest to the review. Those rules
exempt every non-product path, CI and tooling included, so a `chore` that only
touches the repo's tooling needs no UAT.

### An own-CI change is never forced to `ci`

In an action or reusable-workflow repo the workflow is the product. Forcing a
workflow change to `ci` would suppress its release, and requiring
`breaking change` would cut a spurious major. So:

- A `workflow_call`-only workflow is shipped product code, and the title check
  ignores it. The `ci-change` check holds only on its loosening. The trigger
  alone decides this. See
  [checks/title.md](checks/title.md).
- The coordinator's sibling-rebase signal is path-based, so the `ci` type
  doesn't need to carry it. An own-CI change on a non-release type gets an
  `info` recommendation, never a block, and never needs `breaking change`.
- A release type is never told to retitle to `ci`. This covers the
  linter/formatter-bump rule too.

### UAT is a hard gate here

pr-policy enforces the hard gates a PR must pass before it merges
(rmartz/pr-policy#13). An armed PR waits on the required `pr-policy` check until
every gate is satisfied, so the UAT gate is a check that
[holds by default](checks/uat.md). It never applies a UAT sign-off label, and
removes one only when it is [stale](#a-stale-uat-sign-off-is-removed).

Static rules **only exempt** a PR from UAT, never require it. Requiring UAT is
a judgment the session driving the PR makes and expresses through the labels.

### pr-policy classifies on its own

Until pr-policy v3 dropped it, the retired PR automation decided which sign-off
each head needed and posted it as a sign-off commit status, which the `uat` and
`ci-change` checks trusted over their own classification (rmartz/pr-policy#89,
rmartz/pr-policy#109). The fleet retired that automation: each PR is now driven
by the agent session that opened it, which self-reviews, tests, and applies the
UAT label itself. So the status path, and the `--sign-off-status-creators` trust list it
needed, were removed, and the checks' own classification is the only path.

The opposite direction, rmartz/pr-policy#85, would have removed the fallback
and made the status mandatory. It was closed in favour of this.

The `uat-label` check went with it. It held a PR with no UAT label, which only
worked while the retired PR automation kept exactly one on every PR. Nothing
does now, and the `uat` gate already holds a PR that needs a sign-off and lacks
one.

`CI approval needed` is unchanged: this package always wrote it while no status
was present, and now always does.

### UAT is only for the product's user-facing behaviour

UAT is exclusively for the repository's **product's user-facing functional
behaviour**: what the product's users can observe it do. Nothing else needs it,
so a PR that can't change that has nothing to test. Tooling is never
user-facing. **CI is the clearest example:** a workflow, a composite action, a
repo script under `scripts/`, or lint, formatter, test-runner, or repo-hygiene
config changes how the repo is built and checked, not what its users see.
Whether such a change weakens a check is a CI-governance question. The review
and the [CI sign-off](checks/ci-change.md) answer it, never UAT. "It can change
what a check lets through" is therefore no reason to hold a PR for UAT.

Don't hold CI scripts or lint config for UAT because they "can change what a
check lets through": that conflates CI governance with user acceptance.

The exemptions on that ground:

- **Docs, CI, tooling, dependency pins, and repo metadata,** by path (the
  [trivial-PR rules](checks/uat.md#trivial-prs)).
- **Test-only changes,** including Storybook stories. A test locks in behaviour
  without changing it, and a story never ships in the app.
- **Refactors,** judged by the `refactor` title type rather than by paths. The
  title is the one signal of intent the paths can't give, and it is safe to
  trust here: the title check blocks a `refactor` that touches a test, and a
  behaviour change mislabeled `refactor` would also lose its release. It is
  still current content, so it stays inside "content, not history".

### A repo without UAT turns the gate off in its caller

Some repos choose not to run UAT, this one included. That's a decision, not a
claim that there is nothing to test: the library and Action this repo ships are
user-facing to their consumers. Without the switch, every non-trivial PR in such
a repo would wait on a `no UAT needed` label that says nothing. Such a repo runs the suite with `skipUat` (`--skip-uat`), set in its caller
workflow. The option lives with the caller, not in a file in the repo: a
`pull_request_target` caller runs from the base branch, so a PR can't switch off
a gate it would otherwise wait on. A gate is on unless an option turns it off, and
a skipped check is left out entirely rather than reported as passed.

### Who applied a sign-off is current state, not history

A label records nobody, so trusting one means reading its latest `labeled`
event. That is a fact about the label on the PR now, not about the PR's review
history. It is the same kind of fact the label itself is, so it stays inside
"content, not history". A sign-off counts only from a `User` with write,
maintain, or admin permission, which is someone who could merge the PR anyway.
The rule lives in one place (`src/sign-off.ts`) and applies to both gates:

- **UAT:** it rejects a bot or a triage user applying `UAT passed` or
  `no UAT needed`. Agents act with the user's token, so the review agent's
  `no UAT needed` passes, as intended. That `UAT passed` is human-only stays a
  convention.
- **CI:** `CI change approved` gets the same check. Before, any label event
  cleared the gate, so a bot or triage user could sign off a loosening. An
  untrusted approval no longer freezes `CI approval needed` either.

A failed label-event read throws instead of holding, so the run fails loudly
rather than reporting a misleading "nobody applied it". A failed permission
lookup (a non-collaborator's 404) is `none`, so the gate fails closed.

### A blocking label holds, from anyone

The blocking labels (`BLOCKING_LABELS` in `src/contract.ts`) are enforced here
because `pr-policy` is the one required check every merge path waits on, so
neither a person nor auto-merge can merge past them. The label is a fact about
the PR's current state, so it fits "content, not history".

It is a `hold`, not a `block`: the label records a decision a person owns, and
only a person taking it off clears it. It is not read through `signOffState`,
because it only adds a gate. Honoring an untrusted actor's label fails safe. See
[checks/merge-block.md](checks/merge-block.md).

### `escalation needed` holds the merge

pr-policy v3 (rmartz/pr-policy#131) dropped `escalation needed` from the
blocking labels on the premise that the retired PR automation was its only
writer. That was wrong: the `/review` skill still applies it through its
`escalation-needed` verdict, and the Dependabot sweep treats a PR carrying it as
parked for a person.

It is a blocking label again because the merge paths changed. Agents now arm
GitHub auto-merge, and bot-automerge re-arms a Dependabot patch or minor on
every rebuild. A label that no required check reads stops neither, so an
escalated PR could merge with no person looking. Holding on it in `pr-policy`
makes the escalation stick until a person removes the label.

### `parked` holds the merge

`parked` marks a PR held on purpose while a person decides whether it is worth
having: by the fleet's convention, no merge, rebase, review, UAT or other
automated work while it is on, and only that person applies or removes it, with
nothing removing it automatically. Agents and skills honor the rest of that
meaning; pr-policy's part is the merge, for the same reason as
`escalation needed`: an armed auto-merge or bot-automerge would otherwise merge
a parked PR with no person deciding. Like every blocking label, it holds from
any actor.

It ships as a `feat`, not a breaking change: it only holds more often, and a
consumer needs no code or config change.

### Dependabot PRs are checked against their own description

`bot-automerge` merges Dependabot PRs unreviewed, so the `dependabot` check
verifies that a PR changes only what its description claims (rmartz/pr-policy#19).
That makes the description, and the PR's author, check input for the first
time. Both are current state, so they stay inside "content, not history". The
author only decides whether the check applies.

- **The claim comes from the body, not the title.** Review agents retitle
  Dependabot PRs; nothing rewrites the body. `pr-policy` runs on `edited`, so a
  body edit is re-checked.
- **A mismatch is a `block`.** Recreating the PR, or dropping the foreign
  commit, clears it. Nothing waits on a person, so it is not a `hold`.
- **Unverifiable files are `info`, not `hold`.** Lockfiles and other
  ecosystems' manifests are allowed but not yet read. A `hold` needs a human act
  that clears it, and there is no sign-off label for "I checked this lockfile".
  Adding one would be a contract change for a gap the lockfile follow-up will
  close. Until then the finding says plainly what wasn't verified.

See [checks/dependabot.md](checks/dependabot.md).

### The merge target is policy

Which branch a PR may merge into was merge-safety's stacked-base barrier. It
moved here because it is policy, not safety: it doesn't change as the base
moves, and the rule is the fleet's workflow choice, not a hazard. The base
branch, and the open PRs heading it, are current state, so the rule stays
inside "content, not history".

The policy changed as it moved:

- **Only `epic` accumulates.** merge-safety exempted children of a base PR
  labelled `release` or `epic`, from a caller input. Here a non-epic PR may
  merge into an epic's branch, and nothing else is exempt. The label is a
  contract name, not an input: every repo stacks the same way.
- **An epic never merges into another epic.** Stacked epics land on the default
  branch one at a time, from the bottom up, so each is reviewed and released
  on its own.
- **A base no open PR heads blocks.** merge-safety let it through, since nothing
  would ever release it. Here it is a `block`: the fix is a retarget, which the
  author can make. A stacked PR still waiting on its base is a `hold`.

merge-safety has since removed its barrier (rmartz/merge-safety#80), so this
check is the only one. See [checks/base-branch.md](checks/base-branch.md).

### UAT sign-offs carry over only a branch update

A new head needs testing again, unless it only updates the branch from its base.
`UAT passed` and `no UAT needed` each count when applied after the current head
was pushed (rmartz/pr-policy#87 for `UAT passed`), or when every commit since
changes no file or merges the base and nothing else.

Until then every push ended a sign-off, a clean update included, on the ground
that UAT judges the running code and an update changes the code it runs with. In
practice that made UAT on several PRs a loop: merge-safety makes each PR catch up
whenever another merges, so finishing one PR's UAT undid the last one's. Half of
the sign-offs lost that way covered byte-identical files. The user chose to
accept the rest of the risk, that a PR misbehaves only beside something that just
landed, and leave it to CI.

Two narrower rules were rejected after replaying them on those PRs:

- **Trust merges GitHub made.** Sessions merge the base locally and push, so it
  would have saved none.
- **Compare the PR's net change, as the
  [auto-merge guard](#auto-merge-is-bound-to-the-change-it-was-armed-on) does.**
  A stacked parent landing, or a base change beside a hunk, moves the net change,
  so it would have saved one in six. The rule judges what the merge commit
  brought in instead.

The rules and their limits are in
[checks/uat.md](checks/uat.md#a-sign-off-carries-over-a-branch-update).

`no UAT needed` was first left unbound, as a judgment of what kind of change the
PR is. The retired PR automation stripped a stale waiver, and without it the
session had to remember to remove one. Under the session-driven process the waiver
means the session tested a minor change's current head and recorded the
evidence, which is a statement about the code, like `UAT passed`. Binding it
makes the gate enforce that: a push that changes the PR after the waiver re-holds `uat` until the
session re-tests and re-applies it. PRs that need no UAT carry no label, so
Dependabot and other path- or title-exempt PRs are unaffected.

It ships as a `feat`, not a breaking change, following the precedent of binding
`UAT passed` (rmartz/pr-policy#87). It needs no change in any consumer's code or
config. It only holds more often, and a hold is cleared by re-applying the label.
A major would send every consumer a Dependabot major for a tightening they don't have to act on.

The push time must be one the author can't forge, so it comes from GitHub's own
records (the force-push event and the head's earliest check suite), never a
commit date. Like who applied a label, when they applied it is a fact about the
label on the PR now, so the rule stays inside "content, not history". See
[checks/uat.md](checks/uat.md#sign-offs-are-bound-to-the-head).

### A stale UAT sign-off is removed

A [head-bound sign-off](#uat-sign-offs-carry-over-only-a-branch-update) applied before
the current head was pushed, and not
carried over, doesn't count, but it stayed on the PR. Adding a
label the PR already has records no `labeled` event, so to sign off again a
person first had to notice the label was stale, remove it, then apply it again.

So the `uat` check removes a stale `UAT passed` or `no UAT needed`, and the
person only applies it again. Both labels share the same binding, so both are
removed the same way. It stays inside "read-only" in the way that matters: the
package never applies a sign-off, so it can only take away a pass, never grant
one, and the label it removes already counts for nothing. It is a `feat`: no
consumer changes code or config (removing a label needs the
`pull-requests: write` callers already grant for `CI approval needed`).

It must not undo a sign-off that covers the current head, so it removes a label
only when the recorded times show it predates the head, re-checked just before
removal; any doubt keeps the label. Every remaining gap costs one
re-application, never a false pass, and the removal can't loop. The rules, the
gaps and the loop argument live in
[checks/uat.md](checks/uat.md#a-stale-sign-off-is-removed).

### Each repo chooses how strictly a UAT sign-off goes stale

Repos weigh repeated testing against untested code differently, so the caller
sets [`staleUat`](checks/uat.md#how-strictly-a-sign-off-goes-stale), as it does
[`skipUat`](#a-repo-without-uat-turns-the-gate-off-in-its-caller). `strict`
knowingly brings back the repeated testing that carry-over removed. Left out:

- **`CI change approved`** never goes stale: it is an audit record.
  Binding it changes that gate, so it is a separate decision. A useful middle
  mode would compare the CI change, so a product fix doesn't cancel it.
- **PR reviews** are review history, which this package never reads. GitHub's
  rulesets can already dismiss stale ones on push.

### pr-policy labels PRs waiting for UAT

The retired PR automation kept a visible UAT label on every PR. Without it,
`uat` applies `UAT needed` while it holds a PR for a sign-off and removes it
when the gate passes, so a person can filter for PRs waiting on them. It is reconciled the way
`CI approval needed` is: a label this package owns outright, computed from the
current verdict, so it stays inside "read-only" and "content, not history". It
isn't an audit record, so unlike `CI approval needed` it comes off on sign-off.

A draft never carries it: a draft isn't ready for UAT, and the caller already
re-runs on the draft flip, so skipping drafts costs one condition. The gate still
holds a draft; only the label waits. See
[checks/uat.md](checks/uat.md#uat-needed-marks-prs-waiting-for-a-sign-off).

### `tested` was dropped with the retired PR automation

`tested` was read as an alias of `UAT passed` while the retired PR automation
renamed it across the fleet. With that automation gone nothing writes it, and
the session applies `UAT passed` directly. The major release that removed the
status path was the cheapest point to drop it: a PR that still carries only `tested` waits
for `UAT passed`.

### Auto-merge is bound to the change it was armed on

GitHub keeps auto-merge enabled across new pushes, so a fix pushed after arming
would merge unreviewed. The [`auto-merge` check](checks/auto-merge.md) fails
`pr-policy` when the head that would merge carries a different change from the
armed head. It judges the PR's own change, not its safety as the base moves, so
it lives here rather than in merge-safety, inside the one required verdict.

- **Same change, not same SHA.** Binding to the SHA would block the branch
  updates merge-safety asks for, so each head's merge-base diff is compared
  like a patch-id: offsets dropped, context kept.
- **A block, not a hold**, and **fail closed**: the author clears it by
  re-arming, and an unknown armed head (auto-merge enabled before this check
  existed, say) blocks rather than passes.
- **A bot's own PR, armed by a bot, is exempt** when every commit is that bot's
  and verified. It reads actor types, so no fleet App is named. Its stated
  limit: an agent running as a GitHub App would be exempt too. A consumer
  allow-list was rejected for now, since an empty default would guard
  bot-automerge, whose Dependabot rebases legitimately move the change.
- **A Dependabot rebuild of the same update is the same change.** When
  Dependabot provably pushed the head and both heads are its own commits, the
  same added and removed lines outside lockfiles pass. Transitive
  re-resolution is accepted unreviewed, by the user's choice; the stale
  `updated-dependencies` block isn't read
  ([details](checks/auto-merge.md#a-dependabot-rebuild-of-the-same-update)).

**The armed head is current state, recorded.** GitHub records when auto-merge
was enabled but not on which head, so the check keeps a marker comment it owns,
like the labels it owns. Which head the current request was armed on is a fact
about that request, as who applied a label is about the label, so it stays
inside "content, not history". Findings now depend on facts beyond the diff,
but the same facts still yield the same findings. A commit status was rejected
as the record because any write user can set one; a check-run because it is
found only from the SHA it would record. Trust and its limits are on
[the check's page](checks/auto-merge.md#why-a-comment-and-how-it-resists-forgery).

It ships as a `feat`. Callers need two new trigger types
([distribution.md](distribution.md#caller-triggers)), and without them it fails
closed. `GitHubClient.send` also taking `DELETE` widens a method the package's
own clients implement; callers are unaffected, so it isn't a `!`.

### An agent-made PR ends with one attribution footer

The description becomes the squash commit, and an agent session can leave two
footers (a cloud session's own `Generated by` line beside the manual
`🤖 Created by`) or none. The [attribution check](checks/attribution.md) blocks
both, but only on an agent-made PR: a person's PR is never blocked, however
rare. Who opened the PR proves nothing, since sessions use their user's token,
so "agent-made" is read from the PR's content: an agent co-author trailer, an
agent branch prefix, or an attribution line in the body. Attribution lines are
matched by shape rather than by fixed strings, so a new agent's footer needs no
code change. The co-author and branch defaults cover only what an agent
documents or its harness always does, and a caller adds its own with
`--agent-email`, `--agent-branch-prefix`, and `--agent-name` or drops the check with
`--skip-attribution`, the same way [UAT is turned off](#a-repo-without-uat-turns-the-gate-off-in-its-caller).
A body line counts only with an agent marker (a leading 🤖, or an
agent's name as the maker, and a name-only line only as the footer), so a person's "Generated by `pnpm codegen`" or a
`Co-authored-by` credit never makes their PR agent-made. Reading the co-author
trailers costs one commit-list read, made only on a person's PR while the check
is on. It ships as a `feat`, not a breaking change: it blocks only a PR an agent
made, whose session's directive already asks for this footer, and never a
person's PR.

## Open

No questions are open.
