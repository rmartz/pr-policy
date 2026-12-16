// @ts-check
import tseslint from '@typescript-eslint/eslint-plugin';
import tsparser from '@typescript-eslint/parser';
import importPlugin from 'eslint-plugin-import';

import { localPlugin } from './eslint-rules/index.ts';

/**
 * Flat ESLint config for the standalone pr-policy package. Its code-style
 * rules are promoted from AGENTS.md prose to static enforcement so they hold at
 * every model tier instead of relying on a reviewer's eye. This repo's own
 * rules live in the `local` plugin (eslint-rules/, see its AGENTS.md).
 */

const tsParserOptions = { sourceType: 'module', ecmaVersion: 2023 };

/**
 * Code-style conventions enforced statically. Every rule is core ESLint or an
 * already-installed plugin — no type-aware rules, so a file does not need to live
 * in a tsconfig to be linted.
 */
const STYLE_RULES = {
  // "Strict TypeScript throughout — no `any`, no `@ts-ignore`." `ban-ts-comment`
  // still permits `@ts-expect-error` with a description (the sanctioned hatch).
  '@typescript-eslint/no-explicit-any': 'error',
  '@typescript-eslint/ban-ts-comment': 'error',
  // Type-only imports: `import type`, side-effect-free (companion pair).
  '@typescript-eslint/consistent-type-imports': 'error',
  '@typescript-eslint/no-import-type-side-effects': 'error',
  '@typescript-eslint/no-inferrable-types': 'error',
};

// "Prefer async/await over .then() chains", "No IIFEs", and "Named exports only —
// no default exports". Core `no-restricted-syntax` selectors, so there is no
// plugin-compat risk. Config files are globally ignored, so tsup / eslint /
// vitest configs keep their required default export.
const RESTRICTED_SYNTAX = [
  {
    selector: "CallExpression[callee.property.name='then']",
    message: 'Prefer async/await over .then() chains (AGENTS.md).',
  },
  {
    selector: 'CallExpression[callee.type=/FunctionExpression|ArrowFunctionExpression/]',
    message:
      'No IIFEs — extract a named helper or compute the value with a plain expression (AGENTS.md).',
  },
  {
    selector: 'ExportDefaultDeclaration',
    message: 'Named exports only — no default exports (AGENTS.md).',
  },
];

// "Reserve `enum` for internal-only sets that are never serialized raw": an
// exported enum reaches other modules and callers, so it is a string union or
// an `as const` array instead.
const SOURCE_RESTRICTED_SYNTAX = [
  ...RESTRICTED_SYNTAX,
  {
    selector: 'ExportNamedDeclaration > TSEnumDeclaration',
    message:
      'Export a value set as a string union or an `as const` array, not an enum (AGENTS.md).',
  },
];

// Tests additionally forbid Vitest's `test()` global — the repo uses describe/it.
const TEST_RESTRICTED_SYNTAX = [
  ...RESTRICTED_SYNTAX,
  {
    selector: "CallExpression[callee.name='test']",
    message: 'Use it() from Vitest, not test() (AGENTS.md).',
  },
];

// Shelling out goes only through the vendored bounded-subprocess (AGENTS.md,
// "The vendored src/lib/ is a traceable fork").
const SUBPROCESS_IMPORTS = ['child_process', 'node:child_process'].map((name) => ({
  name,
  message: 'Shell out only through src/lib/bounded-subprocess.ts (AGENTS.md).',
}));

// Code reaches GitHub only through a GitHubClient, so every call works over both
// the gh and the fetch client. Only the gh client may import the transport.
const GH_TRANSPORT_IMPORTS = {
  group: ['**/lib/github.js'],
  importNames: ['ghCall', 'addLabels', 'removeLabel'],
  message:
    'Reach GitHub through a GitHubClient (src/github/client.ts), never the gh transport directly (AGENTS.md).',
};

// "Tests are hermetic": gh, the network, and subprocesses are boundaries to mock
// (at src/lib/ or an injected client). This catches a direct reach only; a test
// that drives src code onto the real gh client is still the review's to catch.
const HERMETIC_MESSAGE =
  'Tests are hermetic: mock the subprocess or network boundary instead (AGENTS.md).';
const HERMETIC_IMPORTS = [
  'child_process',
  'node:child_process',
  'http',
  'node:http',
  'https',
  'node:https',
  'net',
  'node:net',
  'dns',
  'node:dns',
  'http2',
  'node:http2',
  'tls',
  'node:tls',
  'undici',
].map((name) => ({ name, message: HERMETIC_MESSAGE }));

export default [
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/.turbo/**', '**/*.config.*'],
  },
  {
    // Package source — full rules.
    files: ['src/**/*.ts'],
    languageOptions: { parser: tsparser, parserOptions: tsParserOptions },
    plugins: { '@typescript-eslint': tseslint, import: importPlugin, local: localPlugin },
    settings: {
      'import/resolver': {
        typescript: { alwaysTryTypes: true, project: ['tsconfig.json'] },
        node: true,
      },
    },
    rules: {
      // File size: the sole file-length cap (there is no separate CI ratchet).
      // Hard ceiling at 2x the 240 split point; counts every line.
      'max-lines': ['error', { max: 480, skipBlankLines: false, skipComments: false }],
      'import/no-cycle': ['error', { maxDepth: 1 }],
      ...STYLE_RULES,
      'no-restricted-syntax': ['error', ...SOURCE_RESTRICTED_SYNTAX],
      'no-restricted-imports': [
        'error',
        { paths: SUBPROCESS_IMPORTS, patterns: [GH_TRANSPORT_IMPORTS] },
      ],
      'local/no-contract-literal': 'error',
      'local/require-sign-off-state': 'error',
    },
  },
  {
    // The one module that owns the contract names spells them out.
    files: ['src/contract.ts'],
    rules: { 'local/no-contract-literal': 'off' },
  },
  {
    // The one module that judges a sign-off reads the labels directly.
    files: ['src/sign-off.ts'],
    rules: { 'local/require-sign-off-state': 'off' },
  },
  {
    // The vendored fork owns the subprocess and the gh transport.
    files: ['src/lib/**/*.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    // The gh client is the transport's one caller.
    files: ['src/github/client.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: SUBPROCESS_IMPORTS }],
    },
  },
  {
    // Tests — longer ceiling.
    files: ['test/**/*.ts', '**/*.test.ts'],
    languageOptions: { parser: tsparser, parserOptions: tsParserOptions },
    plugins: { '@typescript-eslint': tseslint },
    rules: {
      'max-lines': ['error', { max: 720 }],
      ...STYLE_RULES,
      'no-restricted-syntax': ['error', ...TEST_RESTRICTED_SYNTAX],
      'no-restricted-imports': ['error', { paths: HERMETIC_IMPORTS }],
      'no-restricted-globals': ['error', { name: 'fetch', message: HERMETIC_MESSAGE }],
      'no-restricted-properties': [
        'error',
        ...['globalThis', 'global', 'window'].map((object) => ({
          object,
          property: 'fetch',
          message: HERMETIC_MESSAGE,
        })),
      ],
    },
  },
  {
    // The local plugin's rules (TypeScript that Node runs directly).
    files: ['eslint-rules/**/*.ts'],
    ignores: ['**/*.test.ts'],
    languageOptions: { parser: tsparser, parserOptions: tsParserOptions },
    plugins: { '@typescript-eslint': tseslint },
    rules: {
      'max-lines': ['error', { max: 480 }],
      ...STYLE_RULES,
      'no-restricted-syntax': ['error', ...RESTRICTED_SYNTAX],
    },
  },
];
