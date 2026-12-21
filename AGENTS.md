# Agent guide — @rmartz/pr-policy

This repo is the home of `@rmartz/pr-policy`: a suite of **read-only
classifiers**. Each one judges a fact about a pull request's **own content**
(its diff, title, description, changed paths, head branch, and commit
trailers, plus its auto-merge request)
against policy. Every check
reports into **one** `pr-policy` check-run, which the consumer's ruleset
requires. See
[README.md](README.md) and the [documentation](docs/index.md).

## Start and finish every task with the docs

The `docs/` bundle is this repo's working memory. Keep it accurate the way you
keep the tests green.

**At task start:**

- Read [docs/index.md](docs/index.md), then every page your change touches.
  Always read [docs/decisions.md](docs/decisions.md): it records why things are
  the way they are, and a change that contradicts it needs a new decision, not a
  quiet override.
- If you are adding a check, read [docs/adding-a-check.md](docs/adding-a-check.md).

**At task finish, in the same PR as the code:**

- **Extend.** A new check, CLI flag, input, label, or decision gets a doc page
  or a section, plus an `index.md` entry.
- **Update.** Fix anything your change made wrong. An outdated doc is worse than
  no doc.
- **Trim.** Delete what is no longer true or no longer earns its place: a
  resolved open question, a "planned" note for something that shipped, prose
  that repeats another page. Link to the one home rather than restating it.
- **Correct drift you pass.** If you notice a stale page while doing something
  else, fix it or note it in the PR. Don't leave known-wrong docs in place.

Pages follow OKF, enforced by the `okf`, `okf-index`, and `docs-links` checks.
See [docs/okf-format.md](docs/okf-format.md).

## The external names are contracts

`PR_POLICY_CHECK_NAME`, the CI gate labels, the UAT sign-off labels, the
`UAT needed` label, the merge-hold phrase, the breaking-waiver label, the
blocking labels, the epic label, and the auto-merge arm marker tag
(`src/contract.ts`) are read outside this repo. Treat them as frozen;
`test/contract.test.ts` pins them, and `local/no-contract-literal` keeps the
source on the constants. See
[docs/check-run-contract.md](docs/check-run-contract.md).

Invariants that hold whatever a future change looks like:

- **One check-run.** A new check reports findings into `pr-policy`. It never
  posts a check-run of its own, because each new name would be a fleet-wide
  required-status migration.
- **Read-only.** A check never renames the PR, edits its body, or overrides
  another party's labels. The only labels this package writes are ones it owns
  outright (`CI approval needed`, `UAT needed`; `OwnedLabel` in
  `src/checks/built-in.ts` types a registered check's label edits to them), and
  the only comment is its own auto-merge arm marker. The one exception is
  removing a UAT sign-off whose recorded times show it predates the current head
  and that the repo's `staleUat` mode calls stale (by default, only with more
  than a branch update since; [why](docs/decisions.md#a-stale-uat-sign-off-is-removed)), typed to
  `HeadBoundSignOff`; it never applies one. A reconciler doesn't belong in this
  package.
- **Never `CI change approved`.** This package never applies it. That label is
  the human act the CI gate exists to require.
- **Waiting on a human is a `hold`, never a `block`.** Both are red and both
  stop the merge, so a hold-only verdict must say it is a hold: its title and
  its commit statuses start with `MERGE_HOLD_PHRASE`, and its summary says
  nothing needs fixing and who may clear it. A verdict with a `block` never
  carries the phrase in its title, summary, or `pr-policy` status. A per-check
  status speaks for its own check only.
- **Content, not history.** A check's input is the PR's current state: its
  content (its commits' `Co-authored-by` trailers and head branch included:
  they are what the PR is, not how it got there), who applied each sign-off label on it and when (against the head's
  push and commit times, and whether the commits since only update the branch), and its current auto-merge
  request with the head pr-policy recorded it armed on (and, for a Dependabot
  rebuild, who authored and force-pushed its heads). If a rule needs review
  history, it doesn't belong here.
- **A sign-off counts only from someone who could merge.** Read every human
  sign-off label through `signOffState` (`src/sign-off.ts`);
  `local/require-sign-off-state` flags a bare presence check.

## Adding a CI-change indicator

1. Add its name to `LOOSENING_INDICATORS`, `AMBIGUOUS_INDICATORS` (both hold),
   or `STRENGTHENING_INDICATORS` (a strictly-stricter edit; evidence only) in
   `src/checks/ci-change/indicators.ts`.
2. Implement the detector in the rule module that owns that part of the
   document: `workflow-rules.ts` (`on:` and top-level blocks), `job-rules.ts`,
   `step-rules.ts`, `common-rules.ts` (a field that reads the same on a job
   and a step), `run-rules.ts` (a step's `run:`), or `stricter.ts` (`with:`
   inputs, `timeout-minutes`, and the stricter vocabulary).
3. Add an `it` for it in `test/checks/ci-change/`, mutating the shared fixture,
   plus the counterpart edit (the opposite direction) that must _not_ fire it.
4. Add its row to [docs/checks/ci-change.md](docs/checks/ci-change.md). A new
   vocabulary entry goes in its "Strictly stricter edits" section.

**Don't narrow the containment backstop** to silence an `unclassified-change`.
Add a named rule instead: it gives a specific, actionable indicator. The
backstop skips a field only when a named rule judges every edit to it
(`withoutJudgedFields` in `stricter.ts`).

## The vendored `src/lib/` is a traceable fork

`src/lib/github.ts` and `src/lib/bounded-subprocess.ts` are copied from
`@rmartz/github` and `@rmartz/agent-runtime`, as merge-safety and repo-hygiene
do, so the only runtime dependency is the YAML parser. Shell out only through
them (`no-restricted-imports` enforces it). When you touch either file, check
upstream for transport or rate-limit fixes and port them across.

Code in `src/github/` reaches GitHub only through a `GitHubClient`
(`src/github/client.ts`), never by calling `ghCall` directly (lint allows the
transport only in `client.ts`). The `gh` client is the default, and the fetch
client serves hosted callers with no `gh`. A new call must work over both, so
test it over both clients with the shared fake API in
`test/github/fake-github.ts`. See
[docs/distribution.md](docs/distribution.md#hosted-callers-the-library-with-a-token).

## Repository conformance

This repo follows the fleet's shared repository checklist.
It **self-manages** its config: fix conformance gaps here, in a PR. Bootstrap
(`ai-ensure-*`) only seeds a new repo. Don't wait for a bootstrap re-run to fix
something.

- **Hygiene** comes from `rmartz/repo-hygiene-action`
  ([repo-hygiene.yml](.github/workflows/repo-hygiene.yml)), pinned and bumped by
  Dependabot. Every check runs at `severity: error`.
- **CI** ([ci.yml](.github/workflows/ci.yml)) runs typecheck, lint, format,
  test, build, package, and release-notes-render.
- **Merge flow:** [merge-safety](.github/workflows/merge-safety.yml) and
  [bot-automerge](.github/workflows/bot-automerge.yml). bot-automerge is safe
  only while merge-safety and the CI jobs are required checks on the default
  branch.
- **Self-consumption:** [pr-policy.yml](.github/workflows/pr-policy.yml) runs
  the released `rmartz/pr-policy-action` on this repo's PRs, and `pr-policy` is
  a required check. A check change gates this repo only after it ships through
  the Action. It passes `skip-uat: true`: the repo skips UAT by choice. The
  library and Action it ships are still user-facing to their consumers. See
  [docs/distribution.md](docs/distribution.md).

## Common commands

```bash
pnpm install                 # deps (run in each worktree first)
pnpm run build               # tsup → dist (ESM + d.ts)
pnpm run typecheck           # tsc --noEmit, src and eslint-rules/
pnpm run lint                # eslint (incl. max-lines caps and local/ rules)
pnpm run format:check        # prettier --check
pnpm run test                # vitest
```

Before pushing, run `ai-pre-push-verify -C <worktree>` and fix every failure. It
re-runs the actual CI checks locally, so a green result predicts CI.

## Code standards

[`eslint.config.mjs`](eslint.config.mjs) enforces the mechanical standards: no
`any` or `@ts-ignore` (`@ts-expect-error` with a reason is the hatch), type-only
imports, named exports only, no IIFEs, `async/await` over `.then()`, no
exported `enum`, `max-lines` of 480 (src) and 720 (tests), and no direct
subprocess, socket or `fetch` use in tests. Each message names the fix. What it
can't check:

- **Strict TypeScript.** Favor type inference; explicit generic args are a
  smell. Narrow `unknown` input with type guards instead of casting.
- **Value sets:** default to a string union or an `as const` array. An enum
  that stays inside its module must still never be serialized raw.
- **File caps:** the `file-caps` check
  ([`.repo-hygiene.yml`](.repo-hygiene.yml)) warns earlier than `max-lines`
  (300 lines in `src/`) and caps the other files. Respond to a cap by extracting
  code, never by making it terser.
- **Tests are hermetic.** `gh`, the network, and subprocesses are boundaries to
  mock. Lint sees only a direct reach; a test that drives `src` code onto the
  real `gh` client is just as much a bug.
- **Pin dependencies** to full `major.minor.patch` and keep the `^` (this is a
  published library). **SHA-pin** every third-party Action with a `# vX.Y.Z`
  comment. The `package-pins` and `action-pins` checks enforce both.
- **Structural, not textual.** When a check judges a structured file (a workflow
  YAML), it parses both sides and compares trees. Never regex over diff text.

## Preventing recurrence

Every real review finding is two jobs: fix this instance, then stop the next
one. Prose here only works when the next agent reads and heeds it, so prefer a
mechanism nobody can skip. Take the first rung that reliably catches the
mistake without false alarms:

1. **Design it out.** Change a type or API so the mistake doesn't compile, the
   way `BuiltInCheckResult` (`src/checks/built-in.ts`) makes a registered check
   unable to write a label it doesn't own.
2. **Turn on an existing rule.** A stricter `tsconfig` option, a core ESLint or
   typescript-eslint rule, or a `no-restricted-syntax` / `no-restricted-imports`
   entry in [`eslint.config.mjs`](eslint.config.mjs) whose message names the
   right move.
3. **Write a custom rule** in the `local` plugin,
   [`eslint-rules/`](eslint-rules/AGENTS.md). Favor this whenever the mistake
   shows in the syntax tree and no existing rule fits: a rule and its
   `RuleTester` spec cost about what the prose would, and they run on every PR.
4. **Another check or test:** a test that pins the behavior, or a repo-hygiene
   check for what ESLint can't see (docs, file layout, workflow files).
5. **Write it down,** here or in `docs/`, only for judgment a rule can't
   express. Prose is the last resort.

A one-off slip no rule could reliably catch needs only the fix; say so in the
triage. A new rule lands as an error with every existing violation fixed in the
same PR, or, with a large backlog, as an issue that carries the ready rule.
Scope exceptions in the config (`files`), and a single justified one with
`// eslint-disable-next-line <rule> -- <reason>`. When a rule takes over a
convention, point the prose at the rule and trim what it fully covers. Record
the rung with each finding's triage: the rule or check added, the issue that
proposes it, or why none fits.
[rmartz/personal-budget#766](https://github.com/rmartz/personal-budget/pull/766)
is the same setup in another repo.

## Worktrees, PRs, and releases

- **Work in a dedicated worktree** under `.git-worktrees/` (`ai-new-worktree`),
  never on `main` in the root checkout. Run `pnpm install` in a fresh worktree
  before building.
- **PR titles must be Conventional Commits.** The repo squash-merges with the
  **PR title**, so it is the only subject that reaches `main`. `!` is allowed
  only on `feat`, `fix`, `perf`, and `revert`.
- **Releases are automatic** via `semantic-release`. Every push to `main` runs
  [release.yml](.github/workflows/release.yml). It publishes to npmjs through OIDC
  trusted publishing, which is tied to the `release.yml` filename, so there is no
  `NPM_TOKEN` and renaming that workflow breaks publishing until the trusted
  publisher on npmjs is updated. It creates the tag and Release with the built-in
  `GITHUB_TOKEN`. **Don't bump
  `package.json` by hand.** Its `version` is a frozen `0.0.0` placeholder, and
  nothing commits a version back to `main`. Config lives in
  [`.releaserc.json`](.releaserc.json).
- **Version mapping:** a breaking change (`!`) → major; `feat:` → minor;
  `fix:` / `perf:` → patch. A major reaches every consumer as a Dependabot
  major bump, so reserve `!` for a real break in the library API or in what a
  check enforces. `docs:` / `chore:` / `style:` / `refactor:` / `test:` / `ci:`
  / `build:` don't release. Dependabot uses the split-prefix convention: a
  production bump is `fix(deps):` → patch, and a dev-dependency bump is a
  release-less `chore(deps):`.
- **Three release guards** back the automatic flow:
  the `title` check inside this repo's own required `pr-policy` check (which
  runs the _released_ policy via pr-policy-action) checks the title before
  merge.
  [commit-convention.yml](.github/workflows/commit-convention.yml) is the
  post-merge tripwire, because a non-conventional subject on `main` makes
  semantic-release skip the release. The shared
  [release-check.yml](.github/workflows/release-check.yml)
  (`release-check / release-check`, a required check) loads `.releaserc.json`
  the way semantic-release does and runs the real commit-analyzer and
  release-notes-generator, so a config that would not release or render fails
  the PR, not the post-merge run.
- **The release toolchain lives in
  [semantic-release-ci](https://github.com/rmartz/semantic-release-ci).**
  `semantic-release`, its plugins and the changelog preset are **not** in this
  repo's `package.json`; [release.yml](.github/workflows/release.yml) calls the
  shared workflow, pinned by SHA and bumped by Dependabot. Never add the
  toolchain back or reintroduce a local render script: a toolchain bump is
  tested once, in semantic-release-ci, before it reaches the pin here.

## Agent directive files

- **`AGENTS.md` is the single source of truth** for a directory's agent
  instructions. Write directives here, never in `CLAUDE.md`.
- **Every `AGENTS.md` has a companion `CLAUDE.md`** in the same directory, and
  vice versa. The `CLAUDE.md` contains only `@AGENTS.md`. The `md-pairing` check
  enforces this.
