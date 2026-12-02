import { describe, expect, it } from 'vitest';
import { updatedDependencies } from '../../../src/checks/auto-merge/dependabot-update.js';
import { dependabotMessage } from './dependabot-message.js';

const foo = (version: string, extra = '') =>
  `updated-dependencies:\n- dependency-name: foo\n  dependency-version: ${version}\n  dependency-type: direct:production\n  update-type: version-update:semver-major${extra}`;

describe('updatedDependencies', () => {
  it('reads each dependency’s name, version and type', () => {
    expect(updatedDependencies(dependabotMessage(foo('2.0.0')))).toBe(
      JSON.stringify([JSON.stringify(['foo', '2.0.0', null, 'direct:production'])]),
    );
  });

  it('ignores the update type, the release notes, and the entry order', () => {
    const grouped = (a: string, b: string) => `updated-dependencies:\n${a}\n${b}`;
    const x =
      '- dependency-name: x\n  dependency-version: 1.1.0\n  update-type: version-update:semver-minor';
    const y =
      '- dependency-name: y\n  dependency-version: 3.0.0\n  update-type: version-update:semver-major';
    const yPatch = y.replace('semver-major', 'semver-patch');
    expect(updatedDependencies(dependabotMessage(grouped(x, y), 'notes v1'))).toBe(
      updatedDependencies(dependabotMessage(grouped(yPatch, x), 'notes v2')),
    );
  });

  it('reads a message with CRLF line endings', () => {
    const message = dependabotMessage(foo('2.0.0'));
    expect(updatedDependencies(message.replaceAll('\n', '\r\n'))).toBe(
      updatedDependencies(message),
    );
  });

  it('keeps a version as written, so 5.0 and 5.00 differ', () => {
    expect(updatedDependencies(dependabotMessage(foo('5.0')))).not.toBe(
      updatedDependencies(dependabotMessage(foo('5.00'))),
    );
  });

  it('tells directories apart', () => {
    const at = (dir: string) => foo('2.0.0', `\n  directory: ${dir}`);
    expect(updatedDependencies(dependabotMessage(at('/a')))).not.toBe(
      updatedDependencies(dependabotMessage(at('/b'))),
    );
    expect(updatedDependencies(dependabotMessage(at('/a')))).not.toBe(
      updatedDependencies(dependabotMessage(foo('2.0.0'))),
    );
  });

  it('reads the last block, so one quoted in the release notes is ignored', () => {
    const quoted = `---\n${foo('9.9.9')}\n...`;
    expect(updatedDependencies(dependabotMessage(foo('2.0.0'), quoted))).toBe(
      updatedDependencies(dependabotMessage(foo('2.0.0'))),
    );
  });

  it.each([
    ['no block', 'Bump foo from 1.0.0 to 2.0.0'],
    [
      'trailing space on the `---` line',
      dependabotMessage(foo('2.0.0')).replace('\n---\n', '\n--- \n'),
    ],
    ['no terminator', `Bump foo\n\n---\n${foo('2.0.0')}\n`],
    [
      'no version (an older message)',
      dependabotMessage(
        'updated-dependencies:\n- dependency-name: foo\n  dependency-type: direct:production',
      ),
    ],
    ['no entries', dependabotMessage('updated-dependencies: []')],
    ['a non-list block', dependabotMessage('updated-dependencies: foo')],
    ['a malformed entry', dependabotMessage('updated-dependencies:\n- foo')],
    ['a nested directory', dependabotMessage(foo('2.0.0', '\n  directory:\n    a: b'))],
    ['invalid YAML', dependabotMessage('updated-dependencies:\n- dependency-name: [foo')],
  ])('is unreadable with %s', (_name, message) => {
    expect(updatedDependencies(message)).toBeUndefined();
  });
});
