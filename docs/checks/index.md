# Policy checks

One page per registered check, each bound to its module under `src/checks/`.

- [Title-type rules](title.md): the Conventional-Commit, breaking-marker, and
  `ci`-typing rules the squash title must meet, the dependency-major rule and
  its `contained break` waiver, the paths a `docs`,
  `refactor`, or `test` PR may change, and why a shipped reusable
  workflow is product code.
- [Attribution footer](attribution.md): an agent-made PR's description ends
  with exactly one attribution footer; what counts as agent-made, how
  attribution lines are recognized by shape, and how a repo adds its own agent
  signals or turns the check off.
- [CI-change classification](ci-change.md): structural detection of a
  loosened or changed check in a PR's workflow diff, which strictly-stricter
  edits pass, how a shipped reusable workflow is judged, and the
  `CI approval needed` merge gate.
- [Dependabot claim verification](dependabot.md): for a PR opened by
  Dependabot, the check that its content changes only the updates its
  description claims, per ecosystem, and what is allowed but not yet verified.
- [UAT sign-off](uat.md): the hold-by-default UAT gate, the trivial-PR rules that
  exempt from it, who can sign off, the head binding, the branch updates a
  sign-off carries over, the removal of a stale one, how a repo sets how strictly
  one goes stale, the `UAT needed` label, and how a repo without UAT turns it off.
- [Base branch](base-branch.md): any PR may merge into the default branch, and
  a non-epic PR into an open epic's branch; every other stacked PR waits for its
  base to merge.
- [Blocking labels](merge-block.md): the hold `do not merge`, `dnm`,
  `blocked`, `escalation needed`, and `parked` put on a PR, and why any actor's label counts.
- [Auto-merge guard](auto-merge.md): fails `pr-policy` when native auto-merge
  would merge a change other than the one it was armed on, how a clean branch
  update or rebase still passes, how a Dependabot rebuild of the same update
  passes, the arm marker it records, the bot exemption, and the caller triggers
  it needs.
