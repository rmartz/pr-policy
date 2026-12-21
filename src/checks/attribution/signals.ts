/**
 * What makes a PR count as agent-made. Who opened it proves nothing, since an
 * agent session acts with its user's token, so the evidence is in the PR's own
 * content: a co-author trailer naming an agent, a branch an agent names, or an
 * attribution line in the description.
 */
import type { PullRequestFacts } from '../../policy.js';
import { attributionLines, endsWithFooter, isRobotLine } from './lines.js';

/** What marks a PR, or a description line, as an agent's. */
export interface AgentSignals {
  /** A commit co-authored by one of these emails (matched case-insensitively). */
  coAuthorEmails: readonly string[];
  /** A head branch starting with one of these prefixes. */
  branchPrefixes: readonly string[];
  /**
   * Agent names, matched as a whole word at the start of the maker: an
   * attribution line with no leading 🤖 counts only when one made it.
   */
  names: readonly string[];
}

/**
 * The defaults, limited to what each agent documents or its harness always
 * does. Claude Code adds a `Co-Authored-By: Claude … <noreply@anthropic.com>`
 * trailer to every commit, and its cloud sessions push to `claude/` branches.
 * Copilot's co-author trailer is left out (editors add it to commits a person
 * wrote), and so is its `copilot/` branch: a bot opens those PRs, so they are
 * skipped anyway.
 */
export const DEFAULT_AGENT_SIGNALS: AgentSignals = {
  coAuthorEmails: ['noreply@anthropic.com'],
  branchPrefixes: ['claude/'],
  names: ['Claude', 'Copilot'],
};

const nonEmpty = (values: readonly string[] = []) =>
  values.map((value) => value.trim()).filter((value) => value !== '');

/** Add a repo's own signals to the defaults. A blank value is dropped, never a catch-all. */
export function withSignals(extra: Partial<AgentSignals> = {}): AgentSignals {
  return {
    coAuthorEmails: [...DEFAULT_AGENT_SIGNALS.coAuthorEmails, ...nonEmpty(extra.coAuthorEmails)],
    branchPrefixes: [...DEFAULT_AGENT_SIGNALS.branchPrefixes, ...nonEmpty(extra.branchPrefixes)],
    names: [...DEFAULT_AGENT_SIGNALS.names, ...nonEmpty(extra.names)],
  };
}

/** Whether `extra` adds anything to the defaults. */
export function addsSignals(extra: Partial<AgentSignals> = {}): boolean {
  return [extra.coAuthorEmails, extra.branchPrefixes, extra.names].some(
    (values) => nonEmpty(values).length > 0,
  );
}

/** `text` as inline code that survives backticks inside it. */
export function code(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const ticks = '`'.repeat(longest + 1);
  return longest === 0 ? `${ticks}${text}${ticks}` : `${ticks} ${text} ${ticks}`;
}

/**
 * Every reason this PR counts as agent-made, each phrased for a finding. Empty
 * means it reads as human-made.
 */
export function agentSignals(pr: PullRequestFacts, signals: AgentSignals): string[] {
  const reasons: string[] = [];
  const emails = new Set(signals.coAuthorEmails.map((email) => email.toLowerCase()));
  const coAuthor = (pr.coAuthors ?? []).find(({ email }) => emails.has(email.toLowerCase()));
  if (coAuthor !== undefined) {
    reasons.push(`a commit is co-authored by ${code(`${coAuthor.name} <${coAuthor.email}>`)}`);
  }
  const branch = pr.headRef ?? '';
  const prefix = signals.branchPrefixes.find((p) => p !== '' && branch.startsWith(p));
  if (prefix !== undefined) {
    reasons.push(`the head branch ${code(branch)} starts with ${code(prefix)}`);
  }
  // A line marked only by an agent's name could be a person's ("Written by
  // Claude Dupont"), so it is a signal only as a footer. A 🤖 line is one anywhere.
  const body = pr.body ?? '';
  const lines = attributionLines(body, signals.names);
  const line = endsWithFooter(body, signals.names)
    ? lines.at(-1)
    : lines.find(({ text }) => isRobotLine(text, signals.names));
  if (line !== undefined) {
    reasons.push(`the description has the attribution line ${code(line.text)}`);
  }
  return reasons;
}
