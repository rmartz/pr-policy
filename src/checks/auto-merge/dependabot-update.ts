/**
 * Whether two Dependabot heads carry the same update, read from the
 * `updated-dependencies` block Dependabot appends to its commit message:
 *
 * ```text
 * ---
 * updated-dependencies:
 * - dependency-name: foo
 *   dependency-version: 2.0.0
 *   dependency-type: direct:production
 *   update-type: version-update:semver-major
 * ...
 * ```
 *
 * A rebase or recreate rebuilds the commit on a newer base, so its lockfile
 * context lines (and the merge-base fingerprint) can move while the update
 * stays the same. The block names the update itself: each dependency's name,
 * target version, and (where present) directory and type. `update-type` and
 * `dependency-group` are left out: they follow from the versions, and a base
 * that moved the starting version can change the update type without changing
 * where the dependency lands.
 *
 * The block is trusted only on a commit Dependabot authored with a signature
 * GitHub verified (`sameDependabotUpdate` in index.ts), since anyone can type
 * the same text into their own commit message.
 */
import { parse } from 'yaml';

const BLOCK_START = 'updated-dependencies:';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An optional string field: `null` when absent, `undefined` when malformed. */
function optional(entry: Record<string, unknown>, key: string): string | null | undefined {
  const value = entry[key];
  if (value === undefined) return null;
  return typeof value === 'string' ? value : undefined;
}

/**
 * The block's YAML text: from the last `---` line followed by
 * `updated-dependencies:` to the next `...` line. Dependabot appends the block
 * after the release notes it quotes, so the last one is its own. A block with
 * no `...` terminator is unreadable.
 */
function blockText(message: string): string | undefined {
  const lines = message.split(/\r?\n/);
  let start = -1;
  for (let i = lines.length - 2; i >= 0; i -= 1) {
    if (lines[i] === '---' && lines[i + 1] === BLOCK_START) {
      start = i + 1;
      break;
    }
  }
  if (start < 0) return undefined;
  const end = lines.indexOf('...', start + 1);
  if (end < 0) return undefined;
  return lines.slice(start, end).join('\n');
}

/**
 * The update a Dependabot commit message records, as a canonical string (the
 * sorted list of each dependency's name, version, directory, and type), or
 * `undefined` when the message has no readable block. Every entry must name a
 * dependency and its target version; an older message without
 * `dependency-version` is unreadable, so it falls through to the fingerprint.
 */
export function updatedDependencies(message: string): string | undefined {
  const text = blockText(message);
  if (text === undefined) return undefined;
  let doc: unknown;
  try {
    // The failsafe schema reads every scalar as a string, so `5.0` stays `5.0`.
    doc = parse(text, { schema: 'failsafe' });
  } catch {
    return undefined;
  }
  if (!isRecord(doc)) return undefined;
  const entries = doc[BLOCK_START.slice(0, -1)];
  if (!Array.isArray(entries) || entries.length === 0) return undefined;
  const keys: string[] = [];
  for (const entry of entries) {
    if (!isRecord(entry)) return undefined;
    const name = entry['dependency-name'];
    const version = entry['dependency-version'];
    if (typeof name !== 'string' || typeof version !== 'string') return undefined;
    if (name === '' || version === '') return undefined;
    const directory = optional(entry, 'directory');
    const type = optional(entry, 'dependency-type');
    if (directory === undefined || type === undefined) return undefined;
    keys.push(JSON.stringify([name, version, directory, type]));
  }
  return JSON.stringify(keys.sort());
}
