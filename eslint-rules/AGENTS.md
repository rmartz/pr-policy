# Local ESLint rules

This directory is the `local` ESLint plugin: rules written for this repository,
registered in `index.ts` and enabled in `eslint.config.mjs` (repo root) as
`local/<rule-name>`. A rule here is the favored way to stop a recurring review
finding that no existing rule catches (see "Preventing recurrence" in the root
`AGENTS.md`).

| Rule                     | Catches                                                                           |
| ------------------------ | --------------------------------------------------------------------------------- |
| `no-contract-literal`    | A name `src/contract.ts` owns, spelled out in `src/` instead of imported.         |
| `require-sign-off-state` | A sign-off label checked for presence (`includes`, `===`) not via `signOffState`. |

Each rule's doc comment lists its known gaps, such as the single-word contract
names (`blocked`, `epic`) that `no-contract-literal` leaves alone because they
are ordinary words too.

## Writing a rule

- One rule per file, `<rule-name>.ts`, exporting a camelCase constant built with
  `createRule` (`create-rule.ts`), with its spec beside it as
  `<rule-name>.test.ts`. Register it in `index.ts` (alphabetical), enable it in
  `eslint.config.mjs` scoped with `files`, and add its row above.
- Name it for what it forbids or requires: `no-…` or `require-…`. Its doc
  comment says **why** the pattern is a problem; its message says what to do
  instead.
- Precise over broad. Report only what is wrong; a rule that needs frequent
  disable comments is not reliable, so narrow it or pick a lower rung.
- Read the contract names from `contract-names.ts`, which imports
  `src/contract.ts` itself, so a new name is covered as soon as it is added.
- Add an auto-fix (`fixable: 'code'`) whenever the correction is mechanical and
  safe. Report without a fix when it would need a new import or could change
  behavior.
- These files are TypeScript that Node runs directly (type stripping), so
  imports use the `.ts` extension and only erasable syntax is allowed: no
  `enum`, no `namespace`, no parameter properties. `pnpm run typecheck` checks
  them through `tsconfig.json` here.

## Testing a rule

- Use `ruleTester` from `rule-tester.ts`. Cover the finding's exact code and the
  pattern's other shapes as `invalid` cases (with `output` when there is a fix),
  and the near misses it must leave alone as `valid` cases.
- `pnpm run test` runs the specs with the rest of the suite;
  `pnpm exec vitest run eslint-rules` runs only these.

## Enabling a rule

Enable it as an `error` with every existing violation fixed, and trim the prose
it replaces, as "Preventing recurrence" in the root `AGENTS.md` describes.
