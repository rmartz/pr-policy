import type { TSESTree } from '@typescript-eslint/utils';
import { AST_NODE_TYPES } from '@typescript-eslint/utils';

import { CONTRACT_VALUES } from './contract-names.ts';
import { createRule } from './create-rule.ts';

/**
 * Contract values judged by this rule, lowercased. A single lowercase word
 * (`blocked`, `epic`, `dnm`, `hotfix`) is left out: it is as likely to be an
 * ordinary value, such as GitHub's `mergeable_state: 'blocked'`, as the label.
 */
const JUDGED: ReadonlyMap<string, string> = new Map(
  [...CONTRACT_VALUES]
    .filter(([value]) => !/^[a-z]+$/.test(value))
    .map(([value, name]) => [value.toLowerCase(), name]),
);

/**
 * Inside a longer string (a message, a template, a regex), a label is often
 * plain English (`No UAT needed: …`, `a breaking change`), so only two shapes
 * count there: a value with a colon (the marker tag), which no prose contains,
 * and a value quoted in backticks, which is how a message names a label.
 */
function embeddedMatch(text: string): [string, string] | undefined {
  const lower = text.toLowerCase();
  for (const [value, name] of JUDGED) {
    if ((value.includes(':') && lower.includes(value)) || lower.includes(`\`${value}\``)) {
      return [value, name];
    }
  }
  return undefined;
}

/** True when the string is a module specifier or a key, not a value. */
function isNonValuePosition(node: TSESTree.Node): boolean {
  const { parent } = node;
  if (parent === undefined) return false;
  switch (parent.type) {
    case AST_NODE_TYPES.ImportDeclaration:
    case AST_NODE_TYPES.ExportAllDeclaration:
    case AST_NODE_TYPES.ExportNamedDeclaration:
    case AST_NODE_TYPES.ImportExpression:
      return parent.source === node;
    case AST_NODE_TYPES.Property:
    case AST_NODE_TYPES.PropertyDefinition:
    case AST_NODE_TYPES.TSPropertySignature:
      return parent.key === node && !parent.computed;
    case AST_NODE_TYPES.TSEnumMember:
      return parent.id === node;
    default:
      return false;
  }
}

/**
 * The names in `src/contract.ts` (the check-run name, the labels, the marker
 * tag) are read outside this repo, and `test/contract.test.ts` pins each one.
 * A second spelling of one in the source escapes that pin: renaming the
 * constant would leave the copy behind, and a typo in the copy would not fail
 * any test. Import the constant instead. Matching ignores case, since labels
 * are compared case-insensitively. Known gaps: a single-word value (see
 * `JUDGED`), and a value used as a non-computed object key.
 */
export const noContractLiteral = createRule({
  name: 'no-contract-literal',
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow spelling out a name that `src/contract.ts` owns.',
    },
    messages: {
      literal:
        '`{{value}}` is a contract name. Import `{{name}}` from `src/contract.ts` instead of spelling it out.',
    },
    schema: [],
  },
  defaultOptions: [],
  create(context) {
    function report(node: TSESTree.Node, value: string, name: string): void {
      context.report({ node, messageId: 'literal', data: { value, name } });
    }

    /** Reports a value found inside a longer string (a template part, a regex). */
    function checkEmbedded(node: TSESTree.Node, text: string): void {
      const found = embeddedMatch(text);
      if (found !== undefined) report(node, found[0], found[1]);
    }

    return {
      Literal(node) {
        if (isNonValuePosition(node)) return;
        if ('regex' in node && node.regex !== undefined) {
          checkEmbedded(node, node.regex.pattern);
        } else if (typeof node.value === 'string') {
          const name = JUDGED.get(node.value.toLowerCase());
          if (name !== undefined) report(node, node.value, name);
          else checkEmbedded(node, node.value);
        }
      },
      TemplateLiteral(node) {
        const text = node.quasis.map((quasi) => quasi.value.cooked ?? '').join('\u0000');
        const name = node.expressions.length === 0 ? JUDGED.get(text.toLowerCase()) : undefined;
        if (name !== undefined) report(node, text, name);
        else checkEmbedded(node, text);
      },
    };
  },
});
