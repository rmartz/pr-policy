import * as contract from '../src/contract.ts';

/**
 * Every string constant `src/contract.ts` exports, mapped to the constant's
 * name. Read from the module itself, so a new contract name is covered the
 * moment it is added. (The arrays it exports list those same constants.)
 *
 * Node loads that module directly when ESLint starts, so it must stay a leaf
 * with no imports of its own.
 */
export const CONTRACT_VALUES: ReadonlyMap<string, string> = new Map(
  Object.entries(contract).flatMap(([name, value]) =>
    typeof value === 'string' ? [[value, name] as const] : [],
  ),
);

/** The names of the constants that hold a sign-off label (`SIGN_OFF_LABELS`). */
export const SIGN_OFF_CONSTANTS: ReadonlySet<string> = new Set(
  contract.SIGN_OFF_LABELS.flatMap((label) => {
    const name = CONTRACT_VALUES.get(label);
    return name === undefined ? [] : [name];
  }),
);
