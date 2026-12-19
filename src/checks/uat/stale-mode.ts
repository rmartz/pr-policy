/**
 * How strictly a UAT sign-off goes stale after a push. The caller picks one
 * (`--stale-uat`, `PolicyOptions.staleUat`), never the PR. See docs/checks/uat.md.
 *
 * - `disabled`: a push never makes a sign-off stale.
 * - `standard`: any push does, unless every commit since only updates the branch.
 * - `strict`: any push does, a branch update included.
 */
export const STALE_UAT_MODES = ['disabled', 'standard', 'strict'] as const;
export type StaleUatMode = (typeof STALE_UAT_MODES)[number];

export const DEFAULT_STALE_UAT: StaleUatMode = 'standard';

/**
 * Narrow a configured value. An unknown one throws: falling back would run a
 * gate the repo didn't ask for, and say nothing.
 */
export function parseStaleUat(value: string): StaleUatMode {
  const mode = STALE_UAT_MODES.find((known) => known === value);
  if (mode === undefined) {
    throw new Error(`stale-uat must be one of ${STALE_UAT_MODES.join(', ')}; got "${value}"`);
  }
  return mode;
}
