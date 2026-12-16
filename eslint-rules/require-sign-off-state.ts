import type { TSESTree } from '@typescript-eslint/utils';
import { AST_NODE_TYPES } from '@typescript-eslint/utils';

import { SIGN_OFF_CONSTANTS } from './contract-names.ts';
import { createRule } from './create-rule.ts';

const MEMBERSHIP_METHODS: ReadonlySet<string> = new Set(['has', 'includes', 'indexOf']);
const EQUALITY_OPERATORS: ReadonlySet<string> = new Set(['===', '!==', '==', '!=']);

/** The sign-off constant `node` names, if it names one. */
function signOffName(node: TSESTree.Node): string | undefined {
  return node.type === AST_NODE_TYPES.Identifier && SIGN_OFF_CONSTANTS.has(node.name)
    ? node.name
    : undefined;
}

/**
 * A sign-off label counts only when someone who could merge applied it, which
 * `signOffState` (`src/sign-off.ts`) decides from the labeling event. Testing
 * whether the label is present (`labels.includes(UAT_PASSED_LABEL)`, or
 * comparing a label to it) skips that trust check, so a bot or a triage-only
 * user could sign off. Where bare presence is genuinely what a rule means, say
 * so with a disable comment and its reason.
 */
export const requireSignOffState = createRule({
  name: 'require-sign-off-state',
  meta: {
    type: 'problem',
    docs: {
      description: 'Require reading a sign-off label through `signOffState`.',
    },
    messages: {
      bare: '`{{name}}` is a sign-off label, which counts only when a trusted person applied it. Read it through `signOffState` (`src/sign-off.ts`), not by checking the label is present.',
    },
    schema: [],
  },
  defaultOptions: [],
  create(context) {
    function report(node: TSESTree.Node): void {
      const name = signOffName(node);
      if (name !== undefined) context.report({ node, messageId: 'bare', data: { name } });
    }

    return {
      CallExpression(node) {
        const { callee } = node;
        if (
          callee.type === AST_NODE_TYPES.MemberExpression &&
          !callee.computed &&
          callee.property.type === AST_NODE_TYPES.Identifier &&
          MEMBERSHIP_METHODS.has(callee.property.name) &&
          node.arguments[0] !== undefined
        ) {
          report(node.arguments[0]);
        }
      },
      BinaryExpression(node) {
        if (!EQUALITY_OPERATORS.has(node.operator)) return;
        report(node.left);
        report(node.right);
      },
    };
  },
});
