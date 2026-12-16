import type { TSESTree } from '@typescript-eslint/utils';
import { AST_NODE_TYPES } from '@typescript-eslint/utils';

import { CONTRACT_VALUES } from './contract-names.ts';
import { createRule } from './create-rule.ts';

/** True when the string is a module specifier or an object key, not a value. */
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
    default:
      return false;
  }
}

/**
 * The names in `src/contract.ts` (the check-run name, the labels, the marker
 * tag) are read outside this repo, and `test/contract.test.ts` pins each one.
 * A second spelling of one in the source escapes that pin: renaming the
 * constant would leave the copy behind, and a typo in the copy would not fail
 * any test. Import the constant instead.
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
    function check(node: TSESTree.Node, value: string): void {
      const name = CONTRACT_VALUES.get(value);
      if (name === undefined || isNonValuePosition(node)) return;
      context.report({ node, messageId: 'literal', data: { value, name } });
    }

    return {
      Literal(node) {
        if (typeof node.value === 'string') check(node, node.value);
      },
      TemplateLiteral(node) {
        const cooked = node.quasis[0]?.value.cooked;
        if (node.expressions.length === 0 && typeof cooked === 'string') check(node, cooked);
      },
    };
  },
});
