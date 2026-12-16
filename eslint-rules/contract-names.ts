import * as contract from '../src/contract.ts';

/**
 * Every string `src/contract.ts` exports, alone or in an array, mapped to the
 * name of the constant that holds it. Read from the module itself, so a new
 * contract name is covered the moment it is added.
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
