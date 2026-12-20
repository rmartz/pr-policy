/**
 * What makes a PR count as agent-made. Who opened it proves nothing, since an
 * agent session acts with its user's token, so the evidence is in the PR's own
 * content: a co-author trailer naming an agent, a branch an agent names, or an
 * attribution line in the description.
 */
import type { PullRequestFacts } from '../../policy.js';
import { attributionLines } from './lines.js';

/** Which co-authors and branch prefixes mark a PR as agent-made. */
export interface AgentSignals {
  /** A commit co-authored by one of these emails (matched case-insensitively). */
  coAuthorEmails: readonly string[];
  /** A head branch starting with one of these prefixes. */
  branchPrefixes: readonly string[];
}

/**
 * The defaults, limited to what each agent documents or its harness always
 * does. Claude Code adds a `Co-Authored-By: Claude … <noreply@anthropic.com>`
 * trailer to every commit, and its cloud sessions push to `claude/` branches.
 * GitHub's Copilot coding agent pushes only to `copilot/` branches. A Copilot
 * co-author trailer is left out: editors add one to human commits too.
 */
export const DEFAULT_AGENT_SIGNALS: AgentSignals = {
  coAuthorEmails: ['noreply@anthropic.com'],
  branchPrefixes: ['claude/', 'copilot/'],
};

/** Add a repo's own signals to the defaults. */
export function withSignals(extra: Partial<AgentSignals> = {}): AgentSignals {
  return {
    coAuthorEmails: [...DEFAULT_AGENT_SIGNALS.coAuthorEmails, ...(extra.coAuthorEmails ?? [])],
    branchPrefixes: [...DEFAULT_AGENT_SIGNALS.branchPrefixes, ...(extra.branchPrefixes ?? [])],
  };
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
    reasons.push(`a commit is co-authored by \`${coAuthor.name} <${coAuthor.email}>\``);
  }
  const branch = pr.headRef;
  const prefix = signals.branchPrefixes.find((p) => branch?.startsWith(p) === true);
  if (branch !== undefined && prefix !== undefined) {
    reasons.push(`the head branch \`${branch}\` starts with \`${prefix}\``);
  }
  const line = attributionLines(pr.body ?? '')[0];
  if (line !== undefined) reasons.push(`the description has the attribution line \`${line.text}\``);
  return reasons;
}
