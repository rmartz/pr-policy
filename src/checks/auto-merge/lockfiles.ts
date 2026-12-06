/**
 * The lockfiles the Dependabot rebuild rule leaves out of its comparison
 * (src/checks/auto-merge/fingerprint.ts), matched by basename at any depth.
 * Dependabot regenerates a lockfile on every rebase, re-resolving transitive
 * dependencies, so its added and removed lines move with no change to the
 * bump. The versions the PR sets live in the manifest beside it, which is
 * compared. See docs/checks/auto-merge.md.
 */
export const LOCKFILES = [
  'pnpm-lock.yaml',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'poetry.lock',
  'uv.lock',
  'Pipfile.lock',
  'Gemfile.lock',
  'Cargo.lock',
  'go.sum',
  'composer.lock',
] as const;

const NAMES: ReadonlySet<string> = new Set(LOCKFILES);

/** Whether `path`'s basename is a known lockfile. */
export function isLockfile(path: string): boolean {
  return NAMES.has(path.slice(path.lastIndexOf('/') + 1));
}
