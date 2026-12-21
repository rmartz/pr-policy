export { CHECKS, selectChecks, type PolicyOptions } from './checks/index.js';
export {
  AUTO_MERGE_CHECK,
  autoMergeCheck,
  currentRecord,
  decideAutoMerge,
  isBotArmed,
} from './checks/auto-merge/index.js';
export { changeFingerprint, type CompareFile } from './checks/auto-merge/fingerprint.js';
export { markerBody, parseMarker } from './checks/auto-merge/marker.js';
export { CI_CHANGE_CHECK, ciChangeCheck, decideCiChange } from './checks/ci-change/index.js';
export {
  classifyWorkflowChanges,
  classifyWorkflowFile,
  type Classification,
  type WorkflowFileChange,
} from './checks/ci-change/classify.js';
export {
  AMBIGUOUS_INDICATORS,
  CI_CHANGE_VERDICTS,
  LOOSENING_INDICATORS,
  STRENGTHENING_INDICATORS,
  holds,
  type AmbiguousIndicator,
  type CiChangeVerdict,
  type Indicator,
  type IndicatorClass,
  type IndicatorKind,
  type LooseningIndicator,
  type StrengtheningIndicator,
} from './checks/ci-change/indicators.js';
export { isShippedReusableWorkflow } from './checks/ci-change/shipped-workflow.js';
export {
  DEPENDABOT_CHECK,
  DEPENDABOT_LOGIN,
  decideDependabot,
  dependabotCheck,
} from './checks/dependabot/index.js';
export { parseClaims, type Claim } from './checks/dependabot/claims.js';
export { MERGE_BLOCK_CHECK, decideMergeBlock, mergeBlockCheck } from './checks/merge-block.js';
export { isWorkflowPath } from './checks/ci-change/workflow-paths.js';
export { TITLE_CHECK, decideTitle, titleCheck } from './checks/title/index.js';
export {
  COMMIT_TYPES,
  FUNCTIONAL_TYPES,
  parseTitle,
  type CommitType,
  type ParsedTitle,
} from './checks/title/conventional.js';
export {
  CI_SENSITIVE_PACKAGES,
  isManifestPath,
  sensitiveBumps,
} from './checks/title/sensitive-bump.js';
export {
  BLOCKED_LABEL,
  BLOCKING_LABELS,
  BREAKING_CHANGE_LABEL,
  CI_APPROVAL_NEEDED_LABEL,
  CI_CHANGE_APPROVED_LABEL,
  DNM_LABEL,
  DO_NOT_MERGE_LABEL,
  ESCALATION_NEEDED_LABEL,
  HOTFIX_LABEL,
  MERGE_HOLD_PHRASE,
  PARKED_LABEL,
  PR_POLICY_CHECK_NAME,
  RELEASE_PLEASE_PENDING_LABEL,
  UAT_NEEDED_LABEL,
} from './contract.js';
export { STALE_UAT_MODES, parseStaleUat, type StaleUatMode } from './checks/uat/stale-mode.js';
export { evaluatePolicy, type PolicyEvaluation } from './evaluate.js';
export { parseFacts } from './facts.js';
export {
  checkRunBody,
  postCheckRun,
  postVerdict,
  statusBody,
  type VerdictOptions,
} from './github/check-run.js';
export {
  checkStatuses,
  postCheckStatuses,
  type CheckStatus,
  type CheckStatusOptions,
} from './github/check-statuses.js';
export { ciRetitle } from './checks/title/ci-retitle.js';
export {
  ATTRIBUTION_CHECK,
  attributionCheck,
  attributionCheckFor,
  decideAttribution,
} from './checks/attribution/index.js';
export {
  attributionLines,
  endsWithFooter,
  isAttributionLine,
  type AttributionLine,
} from './checks/attribution/lines.js';
export {
  DEFAULT_AGENT_SIGNALS,
  agentSignals,
  withSignals,
  type AgentSignals,
} from './checks/attribution/signals.js';
export { clientOf, createGhClient, type ClientTarget, type GitHubClient } from './github/client.js';
export { createFetchClient, type FetchClientOptions } from './github/fetch-client.js';
export {
  AUTO_MERGE_ENABLED_EVENTS,
  applyAutoMergeArm,
  gatherAutoMerge,
} from './github/auto-merge.js';
export {
  applyLabelEdits,
  gatherFacts,
  openPullRequestsAtHead,
  type GatherOptions,
  type PullRequestTarget,
} from './github/pull-request.js';
export type {
  ArmRecord,
  AuthoredCommit,
  AutoMergeFacts,
  CheckResult,
  CoAuthor,
  CommitAuthorship,
  FileChange,
  Finding,
  HoldRelease,
  PolicyCheck,
  PullRequestAuthor,
  PullRequestFacts,
  StaleSignOff,
} from './policy.js';
export { buildReport } from './report.js';
export { POLICY_OUTCOMES } from './report.js';
export type { CheckRunReport, PolicyOutcome } from './report.js';
