import { requireSignOffState } from './require-sign-off-state.ts';
import { ruleTester } from './rule-tester.ts';

ruleTester.run('require-sign-off-state', requireSignOffState, {
  valid: [
    'const approval = signOffState(pr, [CI_CHANGE_APPROVED_LABEL]);',
    'const SIGN_OFFS = [UAT_PASSED_LABEL, NO_UAT_NEEDED_LABEL];',
    // Labels this package owns are not sign-offs.
    'const flagged = pr.labels.includes(UAT_NEEDED_LABEL);',
    'const blocked = labels.has(DO_NOT_MERGE_LABEL);',
    'const message = `Apply \\`${UAT_PASSED_LABEL}\\``;',
    'const present = names.filter((name) => pr.labels.includes(name));',
  ],
  invalid: [
    {
      code: 'if (pr.labels.includes(UAT_PASSED_LABEL)) pass();',
      errors: [{ messageId: 'bare', data: { name: 'UAT_PASSED_LABEL' } }],
    },
    {
      code: 'const waived = labels.has(CONTAINED_BREAK_LABEL);',
      errors: [{ messageId: 'bare', data: { name: 'CONTAINED_BREAK_LABEL' } }],
    },
    {
      code: 'const signed = pr.signOffs.some((s) => s.label === CI_CHANGE_APPROVED_LABEL);',
      errors: [{ messageId: 'bare', data: { name: 'CI_CHANGE_APPROVED_LABEL' } }],
    },
    {
      code: 'if (NO_UAT_NEEDED_LABEL != label) skip();',
      errors: [{ messageId: 'bare', data: { name: 'NO_UAT_NEEDED_LABEL' } }],
    },
    {
      code: 'const at = labels.indexOf(UAT_PASSED_LABEL);',
      errors: [{ messageId: 'bare', data: { name: 'UAT_PASSED_LABEL' } }],
    },
  ],
});
