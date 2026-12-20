import { describe, expect, it } from 'vitest';
import { coAuthorsOf } from '../../src/github/commits.js';

describe('coAuthorsOf', () => {
  it('reads every trailer, whatever its case', () => {
    const message =
      'Fix x\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\nco-authored-by: Pat <pat@example.com>';
    expect(coAuthorsOf(message)).toEqual([
      { name: 'Claude Opus 5.5', email: 'noreply@anthropic.com' },
      { name: 'Pat', email: 'pat@example.com' },
    ]);
  });

  it.each([
    'Co-authored-by: Pat',
    'Co-authored-by: Pat <>',
    'Co-authored-by: Pat <pat at example.com>',
    'Mentions Co-authored-by: Pat <pat@example.com> mid-line',
  ])('skips a malformed trailer: %s', (line) => {
    expect(coAuthorsOf(line)).toEqual([]);
  });

  it('stays linear on a long trailer with no email', () => {
    const started = performance.now();
    coAuthorsOf(`Co-authored-by:${' a'.repeat(100_000)}`);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
