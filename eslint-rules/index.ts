import { noContractLiteral } from './no-contract-literal.ts';
import { requireSignOffState } from './require-sign-off-state.ts';

/** This repository's own ESLint rules, registered as the `local` plugin. */
export const localPlugin = {
  meta: { name: 'local' },
  rules: {
    'no-contract-literal': noContractLiteral,
    'require-sign-off-state': requireSignOffState,
  },
};
