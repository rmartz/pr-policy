import { noContractLiteral } from './no-contract-literal.ts';
import { ruleTester } from './rule-tester.ts';

ruleTester.run('no-contract-literal', noContractLiteral, {
  valid: [
    "import { PR_POLICY_CHECK_NAME } from './contract.js'; const name = PR_POLICY_CHECK_NAME;",
    "const effect = 'block';",
    "const label = 'UAT Passed';",
    'const message = `Apply \\`${UAT_PASSED_LABEL}\\` once tested`;',
    "const map = { 'epic': 1 };",
    "interface Shape { 'blocked': string }",
  ],
  invalid: [
    {
      // The finding behind the rule: a default that spells out the check name.
      code: "const context = options.context ?? 'pr-policy';",
      errors: [
        { messageId: 'literal', data: { value: 'pr-policy', name: 'PR_POLICY_CHECK_NAME' } },
      ],
    },
    {
      code: "if (labels.includes('UAT passed')) {}",
      errors: [{ messageId: 'literal', data: { value: 'UAT passed', name: 'UAT_PASSED_LABEL' } }],
    },
    {
      code: 'const label = `CI approval needed`;',
      errors: [
        {
          messageId: 'literal',
          data: { value: 'CI approval needed', name: 'CI_APPROVAL_NEEDED_LABEL' },
        },
      ],
    },
    {
      code: "type Marker = 'pr-policy:auto-merge-armed';",
      errors: [
        {
          messageId: 'literal',
          data: { value: 'pr-policy:auto-merge-armed', name: 'AUTO_MERGE_ARM_MARKER' },
        },
      ],
    },
    {
      code: "const map = { ['epic']: 1 };",
      errors: [{ messageId: 'literal', data: { value: 'epic', name: 'EPIC_LABEL' } }],
    },
  ],
});
