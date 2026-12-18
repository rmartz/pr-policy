/**
 * A PR's net change, reduced to what a clean branch update or rebase leaves
 * alone, like `git patch-id`.
 *
 * The input is the compare API's file list from the merge base to a head. Each
 * file contributes its status, path (and old path), and every patch line in
 * order: added, removed, context, and `\ No newline` markers. Hunk line
 * offsets (and the header's function name) and blob SHAs are dropped: a base change merged
 * elsewhere in the file moves the offsets and changes the blob, but not the
 * PR's hunks. The context lines anchor each change in place, so a line moved
 * to another function changes the fingerprint even with the same text. A base
 * change within a hunk's context changes it too, which fails closed. A
 * conflict resolution, a review fix, or a new commit changes the hunks.
 *
 * A file GitHub serves without a patch (binary, or too large) is identified by
 * its head blob instead, which is stricter: it differs whenever the content
 * does.
 */
import { createHash } from 'node:crypto';
import { isLockfile } from './lockfiles.js';

/** One entry of the compare API's `files`, reduced to what is read. */
export interface CompareFile {
  filename: string;
  status: string;
  previous_filename?: string | null;
  patch?: string;
  sha?: string | null;
}

/**
 * The compare API returns at most this many files. A list that long may be
 * truncated, so it can't be fingerprinted.
 */
export const COMPARE_FILE_LIMIT = 300;

/**
 * Every patch line, with each hunk header reduced to a bare `@@` so the hunk
 * boundaries count but their line offsets don't. GitHub's per-file patch has
 * no `---`/`+++` file header, so a line that starts `---` is a removed line.
 */
function hunkLines(patch: string): string[] {
  return patch.split('\n').map((line) => (line.startsWith('@@') ? '@@' : line));
}

/** Only the added and removed lines (and `\ No newline` markers), in order. */
function changedLines(patch: string): string[] {
  return patch.split('\n').filter((line) => /^[-+\\]/.test(line));
}

function fingerprint(
  files: readonly CompareFile[],
  lines: (patch: string) => string[],
): string | undefined {
  if (files.length >= COMPARE_FILE_LIMIT) return undefined;
  const hash = createHash('sha256');
  const sorted = [...files].sort((a, b) =>
    a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : 0,
  );
  for (const file of sorted) {
    hash.update(`\0file ${file.status} ${file.previous_filename ?? ''} ${file.filename}\n`);
    if (file.patch === undefined) {
      hash.update(`blob ${file.sha ?? ''}\n`);
      continue;
    }
    for (const line of lines(file.patch)) hash.update(`${line}\n`);
  }
  return hash.digest('hex');
}

/**
 * The fingerprint of a merge-base comparison's files, or `undefined` when the
 * list may be truncated.
 */
export function changeFingerprint(files: readonly CompareFile[]): string | undefined {
  return fingerprint(files, hunkLines);
}

/** The files left after dropping each one whose every path (old and new) is `ignored`. */
function without(
  files: readonly CompareFile[],
  ignored: (path: string) => boolean,
): readonly CompareFile[] {
  return files.filter(
    (file) =>
      !ignored(file.filename) ||
      (file.previous_filename != null && !ignored(file.previous_filename)),
  );
}

/**
 * The fingerprint of only what each file adds and removes, with context lines
 * and hunk boundaries dropped and `ignored` files left out. `undefined` when the
 * list may be truncated.
 */
export function changedLinesFingerprint(
  files: readonly CompareFile[],
  ignored: (path: string) => boolean,
): string | undefined {
  if (files.length >= COMPARE_FILE_LIMIT) return undefined;
  return fingerprint(without(files, ignored), changedLines);
}

/**
 * A looser fingerprint for the Dependabot rebuild rule, used only once
 * Dependabot is proven to have made both heads: every file except a lockfile
 * (`isLockfile`), with context lines and hunk boundaries dropped, so only what
 * each file adds and removes counts. A rebase that re-resolves a lockfile, or
 * moves a manifest's context, keeps it; a changed version line doesn't.
 * `undefined` when the list may be truncated or holds only lockfiles.
 */
export function nonLockfileFingerprint(files: readonly CompareFile[]): string | undefined {
  const onlyLockfiles = without(files, isLockfile).length === 0;
  return onlyLockfiles ? undefined : changedLinesFingerprint(files, isLockfile);
}
