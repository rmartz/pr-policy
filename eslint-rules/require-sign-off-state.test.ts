import { requireSignOffState } from './require-sign-off-state.ts';
import { ruleTester } from './rule-tester.ts';

const bare = (name: string) => [{ messageId: 'bare' as const, data: { name } }];

ruleTester.run('require-sign-off-state', requireSignOffState, {
  valid: [
    'const approval = signOffState(pr, [CI_CHANGE_APPROVED_LABEL]);',
    'const SIGN_OFFS = [UAT_PASSED_LABEL, NO_UAT_NEEDED_LABEL];',
    // Labels this package owns are not sign-offs.
    'const flagged = pr.labels.includes(UAT_NEEDED_LABEL);',
    'const blocked = labels.has(DO_NOT_MERGE_LABEL);',
    'const message = `Apply \\`${UAT_PASSED_LABEL}\\``;',
    'const present = names.filter((name) => pr.labels.includes(name));',
    "import { UAT_NEEDED_LABEL as WAITING } from './contract.js'; labels.includes(WAITING);",
    'switch (label) { case UAT_NEEDED_LABEL: break; }',
  ],
  invalid: [
    {
      code: 'if (pr.labels.includes(UAT_PASSED_LABEL)) pass();',
      errors: bare('UAT_PASSED_LABEL'),
    },
    {
      code: 'const waived = labels.has(CONTAINED_BREAK_LABEL);',
      errors: bare('CONTAINED_BREAK_LABEL'),
    },
    {
      code: 'const signed = pr.signOffs.some((s) => s.label === CI_CHANGE_APPROVED_LABEL);',
      errors: bare('CI_CHANGE_APPROVED_LABEL'),
    },
    { code: 'if (NO_UAT_NEEDED_LABEL != label) skip();', errors: bare('NO_UAT_NEEDED_LABEL') },
    { code: 'const at = labels.lastIndexOf(UAT_PASSED_LABEL);', errors: bare('UAT_PASSED_LABEL') },
    {
      code: 'const who = byLabel.get(CI_CHANGE_APPROVED_LABEL);',
      errors: bare('CI_CHANGE_APPROVED_LABEL'),
    },
    {
      code: "import { UAT_PASSED_LABEL as PASSED } from './contract.js'; labels.includes(PASSED);",
      errors: bare('UAT_PASSED_LABEL'),
    },
    {
      code: 'const passed = labels.includes(contract.UAT_PASSED_LABEL);',
      errors: bare('UAT_PASSED_LABEL'),
    },
    {
      code: 'switch (label) { case UAT_PASSED_LABEL: pass(); }',
      errors: bare('UAT_PASSED_LABEL'),
    },
    {
      code: 'const passed = [UAT_PASSED_LABEL, NO_UAT_NEEDED_LABEL].includes(label);',
      errors: [...bare('UAT_PASSED_LABEL'), ...bare('NO_UAT_NEEDED_LABEL')],
    },
    {
      // Labels are compared case-folded; the constant is still the sign-off.
      code: 'const passed = l.toLowerCase() === UAT_PASSED_LABEL.toLowerCase();',
      errors: bare('UAT_PASSED_LABEL'),
    },
  ],
});
