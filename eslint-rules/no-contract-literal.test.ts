import { noContractLiteral } from './no-contract-literal.ts';
import { ruleTester } from './rule-tester.ts';

ruleTester.run('no-contract-literal', noContractLiteral, {
  valid: [
    "import { PR_POLICY_CHECK_NAME } from './contract.js'; const name = PR_POLICY_CHECK_NAME;",
    "const effect = 'block';",
    'const message = `Apply \\`${UAT_PASSED_LABEL}\\` once tested`;',
    // A single lowercase word is as likely an ordinary value as the label.
    "const ready = pr.mergeable_state === 'blocked';",
    "const kind = 'epic';",
    // The check name also starts every per-check status context.
    'const context = `pr-policy / ${check}`;',
    "const map = { 'UAT passed': 1 };",
    "interface Shape { 'CI approval needed': string }",
    "enum E { 'UAT needed' = 1 }",
    // A label's words in plain prose are English, not the label.
    "const note = 'No UAT needed: the PR changes only docs.';",
    'const reason = `it is a breaking change (${bumped})`;',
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
      // Labels are compared case-insensitively, so a re-cased copy counts.
      code: "const passed = label.toLowerCase() === 'uat passed';",
      errors: [{ messageId: 'literal', data: { value: 'uat passed', name: 'UAT_PASSED_LABEL' } }],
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
      // Inside a longer template: the marker comment is where a copy is likeliest.
      code: 'const body = `<!-- pr-policy:auto-merge-armed ${sha} -->`;',
      errors: [
        {
          messageId: 'literal',
          data: { value: 'pr-policy:auto-merge-armed', name: 'AUTO_MERGE_ARM_MARKER' },
        },
      ],
    },
    {
      code: 'const MARKER = /pr-policy:auto-merge-armed ([0-9a-f]+)/;',
      errors: [
        {
          messageId: 'literal',
          data: { value: 'pr-policy:auto-merge-armed', name: 'AUTO_MERGE_ARM_MARKER' },
        },
      ],
    },
    {
      code: "const hint = 'Apply `UAT passed` once tested';",
      errors: [{ messageId: 'literal', data: { value: 'UAT passed', name: 'UAT_PASSED_LABEL' } }],
    },
    {
      // In a regex every label counts, quoted or not.
      code: 'const PASSED = /^UAT passed$/i;',
      errors: [{ messageId: 'literal', data: { value: 'UAT passed', name: 'UAT_PASSED_LABEL' } }],
    },
    {
      code: "const map = { ['no UAT needed']: 1 };",
      errors: [
        { messageId: 'literal', data: { value: 'no UAT needed', name: 'NO_UAT_NEEDED_LABEL' } },
      ],
    },
  ],
});
