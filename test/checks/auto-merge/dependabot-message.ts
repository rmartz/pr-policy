/** A Dependabot commit message with release notes and the given metadata block. */
export function dependabotMessage(block: string, notes = '- [Release notes](https://x)'): string {
  return [
    'Bump foo from 1.0.0 to 2.0.0',
    '',
    'Bumps [foo](https://x) from 1.0.0 to 2.0.0.',
    notes,
    '',
    '---',
    block,
    '...',
    '',
    'Signed-off-by: dependabot[bot] <support@github.com>',
  ].join('\n');
}
