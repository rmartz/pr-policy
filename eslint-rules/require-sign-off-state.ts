import type { TSESTree } from '@typescript-eslint/utils';
import { AST_NODE_TYPES } from '@typescript-eslint/utils';

import { SIGN_OFF_CONSTANTS } from './contract-names.ts';
import { createRule } from './create-rule.ts';

const LOOKUP_METHODS: ReadonlySet<string> = new Set([
  'get',
  'has',
  'includes',
  'indexOf',
  'lastIndexOf',
]);
const EQUALITY_OPERATORS: ReadonlySet<string> = new Set(['===', '!==', '==', '!=']);
// Calls that normalise a label before comparing it, such as `toLowerCase()`.
const NORMALISERS: ReadonlySet<string> = new Set([
  'toLowerCase',
  'toLocaleLowerCase',
  'toUpperCase',
  'toLocaleUpperCase',
  'trim',
]);

/** The name of a non-computed member's property, if it has one. */
function propertyName(node: TSESTree.MemberExpression): string | undefined {
  return !node.computed && node.property.type === AST_NODE_TYPES.Identifier
    ? node.property.name
    : undefined;
}

/**
 * A sign-off label counts only when someone who could merge applied it, which
 * `signOffState` (`src/sign-off.ts`) decides from the labeling event. Testing
 * whether the label is present (`labels.includes(UAT_PASSED_LABEL)`, a
 * comparison, a `case`) skips that trust check, so a bot or a triage-only user
 * could sign off. Where bare presence is genuinely what a rule means, say so
 * with a disable comment and its reason. Known gaps: a sign-off label reached
 * through a local array (`const PASSING = [UAT_PASSED_LABEL]`) or a `Set` built
 * from one, a computed or optional-chained member, and `localeCompare`.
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
    // Local bindings of the sign-off constants, including aliased imports.
    const locals = new Map<string, string>([...SIGN_OFF_CONSTANTS].map((name) => [name, name]));

    /** The sign-off constant `node` evaluates to, seen through a normaliser. */
    function signOffName(node: TSESTree.Node): string | undefined {
      if (node.type === AST_NODE_TYPES.Identifier) return locals.get(node.name);
      if (node.type === AST_NODE_TYPES.MemberExpression) {
        // `contract.UAT_PASSED_LABEL`, through a namespace import.
        const name = propertyName(node);
        return name !== undefined && SIGN_OFF_CONSTANTS.has(name) ? name : undefined;
      }
      if (
        node.type === AST_NODE_TYPES.CallExpression &&
        node.callee.type === AST_NODE_TYPES.MemberExpression &&
        NORMALISERS.has(propertyName(node.callee) ?? '')
      ) {
        return signOffName(node.callee.object);
      }
      return undefined;
    }

    function report(node: TSESTree.Node): void {
      const name = signOffName(node);
      if (name !== undefined) context.report({ node, messageId: 'bare', data: { name } });
    }

    return {
      ImportSpecifier(node) {
        const imported =
          node.imported.type === AST_NODE_TYPES.Identifier
            ? node.imported.name
            : node.imported.value;
        if (SIGN_OFF_CONSTANTS.has(imported)) locals.set(node.local.name, imported);
      },
      CallExpression(node) {
        const { callee } = node;
        if (
          callee.type !== AST_NODE_TYPES.MemberExpression ||
          !LOOKUP_METHODS.has(propertyName(callee) ?? '')
        ) {
          return;
        }
        if (node.arguments[0] !== undefined) report(node.arguments[0]);
        // `[UAT_PASSED_LABEL].includes(label)`: the label list is the receiver.
        if (callee.object.type === AST_NODE_TYPES.ArrayExpression) {
          for (const element of callee.object.elements) if (element !== null) report(element);
        }
      },
      BinaryExpression(node) {
        if (!EQUALITY_OPERATORS.has(node.operator)) return;
        report(node.left);
        report(node.right);
      },
      SwitchCase(node) {
        if (node.test !== null) report(node.test);
      },
    };
  },
});
