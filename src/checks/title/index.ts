/**
 * Check 2: title-type rules. The repo squash-merges with the PR title, so the
 * title *is* the commit subject that reaches `main` and drives the release.
 * Nothing rewrites it at merge time, so an invalid title stays red until the
 * author (or a fix pass) edits it. This package never renames a PR.
 */
import {
  BREAKING_CHANGE_LABEL,
  HOTFIX_LABEL,
  CONTAINED_BREAK_LABEL,
  RELEASE_PLEASE_PENDING_LABEL,
} from '../../contract.js';
import type { PullRequestFacts } from '../../policy.js';
import type { BuiltInCheck, BuiltInCheckResult, BuiltInFinding } from '../built-in.js';
import { signOffState } from '../../sign-off.js';
import {
  COMMIT_TYPES,
  FUNCTIONAL_TYPES,
  isFunctionalType,
  isReleasePleaseTitle,
  parseTitle,
} from './conventional.js';
import { majorBumps } from './major-bump.js';
import { sensitiveBumps } from './sensitive-bump.js';
import { typePathViolation } from './type-paths.js';
import { substantiveWorkflowChanges } from './workflow-change.js';
import { stripWipMarker } from './wip.js';

export const TITLE_CHECK = 'title';

const FUNCTIONAL = FUNCTIONAL_TYPES.map((type) => `\`${type}\``).join('/');

function block(message: string): BuiltInFinding {
  return { check: TITLE_CHECK, message, effect: 'block' };
}

/**
 * Every title rule violated by this PR's current title, labels, and diff. A WIP
 * marker requires the PR to be a draft, which GitHub won't merge; a WIP draft is
 * fine. The other rules judge the title without the marker, so a leading one
 * reads as "not ready" rather than "not a Conventional Commit".
 */
export function decideTitle(pr: PullRequestFacts): BuiltInCheckResult {
  const { title, marked } = stripWipMarker(pr.title);
  const { findings } = titleRules(pr, title);
  // An absent `draft` reads as ready for review, so a WIP title fails closed.
  if (!marked || pr.draft === true) return { findings };
  const wip = block(
    `The title carries a WIP marker, but the PR isn't a draft, so it could merge unfinished. Convert the PR to a draft while the work is in progress, or remove the marker from the title when it's done.`,
  );
  return { findings: [wip, ...findings] };
}

function titleRules(pr: PullRequestFacts, text: string): BuiltInCheckResult {
  const labels = new Set(pr.labels.map((label) => label.toLowerCase()));
  if (labels.has(RELEASE_PLEASE_PENDING_LABEL) || isReleasePleaseTitle(text)) {
    return { findings: [] };
  }

  const title = parseTitle(text);
  if (title === null) {
    return {
      findings: [
        block(
          `\`${text}\` is not a Conventional Commit. Expected \`<type>[(<scope>)][!]: <subject>\` with a type of ${COMMIT_TYPES.join(', ')}. Edit the title; it becomes the squash commit on \`main\`.`,
        ),
      ],
    };
  }

  const findings: BuiltInFinding[] = [];
  const functional = isFunctionalType(title.type);
  const breakingTitle = `${title.type}${title.scope ? `(${title.scope})` : ''}!: ${title.subject}`;
  const breakingLabel = labels.has(BREAKING_CHANGE_LABEL);
  const breakingIntent = breakingLabel || labels.has(HOTFIX_LABEL);

  if (!functional) {
    if (title.breaking) {
      findings.push(
        block(
          `\`!\` is only allowed on ${FUNCTIONAL}; on \`${title.type}\` it would cut a spurious major release. Drop the \`!\`.`,
        ),
      );
    }
    if (breakingLabel) {
      findings.push(
        block(
          `\`${BREAKING_CHANGE_LABEL}\` is only meaningful on ${FUNCTIONAL}. Remove the label, or retitle to the functional type if this really is a breaking code change. (A CI change doesn't need it: sibling rebases key off the changed paths.)`,
        ),
      );
    }
  } else if (breakingIntent && !title.breaking) {
    findings.push(
      block(
        `The PR is labelled breaking but the title has no \`!\`, so the release would miss the major. Retitle to \`${breakingTitle}\`.`,
      ),
    );
  } else if (!breakingIntent && title.breaking) {
    findings.push(
      block(
        `The title marks a breaking change but the PR lacks the \`${BREAKING_CHANGE_LABEL}\` label; the two must agree. Add the label, or drop the \`!\`.`,
      ),
    );
  }

  // Whoever applied it, the waiver contradicts a breaking title or label, so
  // bare presence is what this rule judges; the waiver itself is read below.
  // eslint-disable-next-line local/require-sign-off-state -- presence, not trust
  const containedBreakLabel = labels.has(CONTAINED_BREAK_LABEL);
  if (containedBreakLabel && (breakingIntent || title.breaking)) {
    findings.push(
      block(
        `\`${CONTAINED_BREAK_LABEL}\` says the break doesn't reach consumers, but the PR is also marked breaking. Remove \`${CONTAINED_BREAK_LABEL}\`, or drop the \`!\` and the breaking label.`,
      ),
    );
  }

  // A dependency major bump is a breaking change on a functional type. Only the
  // unmarked, unlabelled case needs this finding: a label without `!` is already
  // reported above, with the same retitle. Someone who could merge may waive it
  // with `contained break` when consumers can't see the bump, such as a wrapper
  // that absorbs its CLI's major.
  const majors = majorBumps(pr.manifestChanges);
  if (functional && !breakingIntent && !title.breaking && majors.length > 0) {
    const bumped = majors.map((bump) => `\`${bump}\``).join(', ');
    const waiver = signOffState(pr, [CONTAINED_BREAK_LABEL]);
    if (waiver.status === 'trusted') {
      findings.push({
        check: TITLE_CHECK,
        effect: 'info',
        message: `\`${waiver.appliedBy.login}\` waived the dependency major bump (${bumped}) with \`${CONTAINED_BREAK_LABEL}\`, so it releases without \`!\`.`,
      });
    } else {
      const untrusted =
        waiver.status === 'untrusted'
          ? ` The \`${CONTAINED_BREAK_LABEL}\` label doesn't count: ${waiver.reason}.`
          : '';
      findings.push(
        block(
          `This PR bumps a dependency's major version (${bumped}), so it is a breaking change. Retitle to \`${breakingTitle}\` and add the \`${BREAKING_CHANGE_LABEL}\` label. If the bump is invisible to this package's consumers, someone who can merge may add \`${CONTAINED_BREAK_LABEL}\` instead.${untrusted}`,
        ),
      );
    }
  }

  const pathViolation = typePathViolation(title.type, pr);
  if (pathViolation !== undefined) findings.push(block(pathViolation));

  // A release type is never told to become `ci`: that would suppress the
  // release. Sibling rebases for a CI change key off its paths, not its type,
  // so on the remaining types `ci` is only a recommendation.
  const mayRetitle = !functional && title.type !== 'ci';

  const workflows = substantiveWorkflowChanges(pr.workflowChanges);
  if (workflows.length > 0 && mayRetitle) {
    findings.push({
      check: TITLE_CHECK,
      effect: 'info',
      message: `This PR changes this repo's own CI (${workflows.map((path) => `\`${path}\``).join(', ')}); consider titling it \`ci(<scope>): …\`.`,
    });
  }

  const bumps = sensitiveBumps(pr.manifestChanges);
  if (bumps.length > 0 && mayRetitle) {
    findings.push(
      block(
        `This PR changes the version of ${bumps.map((name) => `\`${name}\``).join(', ')}, which can change lint/format results on every in-flight PR. Retitle to \`ci(deps): …\` so siblings re-test; do not use \`!\` or \`${BREAKING_CHANGE_LABEL}\` for it.`,
      ),
    );
  }

  return { findings };
}

export const titleCheck: BuiltInCheck = {
  name: TITLE_CHECK,
  evaluate: async (pr: PullRequestFacts) => decideTitle(pr),
};
