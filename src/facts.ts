import { REPO_PERMISSIONS } from './policy.js';
import { isRepoPermission } from './sign-off.js';
import type {
  ArmRecord,
  AutoMergeFacts,
  CoAuthor,
  CommitAuthorship,
  FileChange,
  LabelActor,
  OpenPullRequest,
  PullRequestAuthor,
  PullRequestBase,
  PullRequestFacts,
  SignOff,
} from './policy.js';

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}

function parseFileChange(field: string, value: unknown, index: number): FileChange {
  const where = `facts.${field}[${index}]`;
  if (typeof value !== 'object' || value === null) throw new Error(`${where} must be an object`);
  const { path, baseText, headText } = value as Record<string, unknown>;
  if (typeof path !== 'string') throw new Error(`${where}.path must be a string`);
  if (!isOptionalString(baseText) || !isOptionalString(headText)) {
    throw new Error(`${where}.baseText / headText must be strings when present`);
  }
  return { path, baseText, headText };
}

function parseFileChanges(field: string, value: unknown): FileChange[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`facts.${field} must be an array`);
  return value.map((item, index) => parseFileChange(field, item, index));
}

function parseActor(where: string, value: unknown): LabelActor | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null) throw new Error(`${where} must be an object`);
  const { login, type, permission } = value as Record<string, unknown>;
  if (typeof login !== 'string' || typeof type !== 'string') {
    throw new Error(`${where}.login / type must be strings`);
  }
  if (!isRepoPermission(permission)) {
    throw new Error(`${where}.permission must be one of ${REPO_PERMISSIONS.join(', ')}`);
  }
  return { login, type, permission };
}

function parseSignOffs(value: unknown): SignOff[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('facts.signOffs must be an array');
  return value.map((item, index) => {
    const where = `facts.signOffs[${index}]`;
    if (typeof item !== 'object' || item === null) throw new Error(`${where} must be an object`);
    const { label, appliedBy, appliedAt } = item as Record<string, unknown>;
    if (typeof label !== 'string') throw new Error(`${where}.label must be a string`);
    if (!isOptionalString(appliedAt)) throw new Error(`${where}.appliedAt must be a string`);
    const signOff: SignOff = { label };
    const actor = parseActor(`${where}.appliedBy`, appliedBy);
    if (actor !== undefined) signOff.appliedBy = actor;
    if (appliedAt !== undefined) signOff.appliedAt = appliedAt;
    return signOff;
  });
}

function parseAuthor(value: unknown): PullRequestAuthor | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null)
    throw new Error('facts.author must be an object');
  const { login, type } = value as Record<string, unknown>;
  if (typeof login !== 'string' || typeof type !== 'string') {
    throw new Error('facts.author.login / type must be strings');
  }
  return { login, type };
}

function parseCoAuthors(value: unknown): CoAuthor[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error('facts.coAuthors must be an array');
  return value.map((item, index) => {
    const where = `facts.coAuthors[${index}]`;
    if (typeof item !== 'object' || item === null) throw new Error(`${where} must be an object`);
    const { name, email } = item as Record<string, unknown>;
    if (typeof name !== 'string' || typeof email !== 'string') {
      throw new Error(`${where}.name / email must be strings`);
    }
    return { name, email };
  });
}

function parseOpenPullRequest(value: unknown, index: number): OpenPullRequest {
  const where = `facts.base.headOf[${index}]`;
  if (typeof value !== 'object' || value === null) throw new Error(`${where} must be an object`);
  const { number, labels } = value as Record<string, unknown>;
  if (typeof number !== 'number') throw new Error(`${where}.number must be a number`);
  if (!isStringArray(labels)) throw new Error(`${where}.labels must be a string array`);
  return { number, labels };
}

function parseBase(value: unknown): PullRequestBase | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null) throw new Error('facts.base must be an object');
  const { branch, defaultBranch, headOf } = value as Record<string, unknown>;
  if (typeof branch !== 'string' || typeof defaultBranch !== 'string') {
    throw new Error('facts.base.branch / defaultBranch must be strings');
  }
  if (headOf !== undefined && !Array.isArray(headOf)) {
    throw new Error('facts.base.headOf must be an array');
  }
  return { branch, defaultBranch, headOf: (headOf ?? []).map(parseOpenPullRequest) };
}

function parseArmRecord(value: unknown): ArmRecord | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null) {
    throw new Error('facts.autoMerge.armed must be an object');
  }
  const { sha, at } = value as Record<string, unknown>;
  if (typeof sha !== 'string' || typeof at !== 'string') {
    throw new Error('facts.autoMerge.armed.sha / at must be strings');
  }
  return { sha, at };
}

function parseCommits(value: unknown): CommitAuthorship[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error('facts.autoMerge.commits must be an array');
  return value.map((item, index) => {
    const where = `facts.autoMerge.commits[${index}]`;
    if (typeof item !== 'object' || item === null) throw new Error(`${where} must be an object`);
    const { login, verified } = item as Record<string, unknown>;
    if (!isOptionalString(login) || typeof verified !== 'boolean') {
      throw new Error(`${where}.login must be a string and verified a boolean`);
    }
    return login === undefined ? { verified } : { login, verified };
  });
}

function parseAutoMerge(value: unknown): AutoMergeFacts | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null) {
    throw new Error('facts.autoMerge must be an object');
  }
  const { enabledBy, enabledAt, headSha, headPushedAt, armed, armedChange, headChange, commits } =
    value as Record<string, unknown>;
  if (typeof enabledBy !== 'object' || enabledBy === null) {
    throw new Error('facts.autoMerge.enabledBy must be an object');
  }
  const { login, type } = enabledBy as Record<string, unknown>;
  if (typeof login !== 'string' || typeof type !== 'string') {
    throw new Error('facts.autoMerge.enabledBy.login / type must be strings');
  }
  if (typeof headSha !== 'string') throw new Error('facts.autoMerge.headSha must be a string');
  if (
    !isOptionalString(enabledAt) ||
    !isOptionalString(armedChange) ||
    !isOptionalString(headChange)
  ) {
    throw new Error('facts.autoMerge.enabledAt / armedChange / headChange must be strings');
  }
  const autoMerge: AutoMergeFacts = { enabledBy: { login, type }, headSha };
  const record = parseArmRecord(armed);
  const parsedCommits = parseCommits(commits);
  if (parsedCommits !== undefined) autoMerge.commits = parsedCommits;
  if (!isOptionalString(headPushedAt)) {
    throw new Error('facts.autoMerge.headPushedAt must be a string');
  }
  if (enabledAt !== undefined) autoMerge.enabledAt = enabledAt;
  if (headPushedAt !== undefined) autoMerge.headPushedAt = headPushedAt;
  if (record !== undefined) autoMerge.armed = record;
  if (armedChange !== undefined) autoMerge.armedChange = armedChange;
  if (headChange !== undefined) autoMerge.headChange = headChange;
  return autoMerge;
}

/**
 * Parse and validate a JSON facts document into `PullRequestFacts`.
 * `workflowChanges`, `manifestChanges`, and `signOffs` are optional and default
 * to none; `body`, `author`, `headRef`, `coAuthors`, `base`, `draft`, `headPushedAt`,
 * `headCommittedAt`, `signOffsCarryFrom`, and `signOffsCarryUnknown` are optional
 * and stay absent, as does `autoMerge` (auto-merge off). With no `signOffs`, no
 * sign-off label counts. With no `headPushedAt`, no UAT sign-off does either,
 * unless `staleUat` is `disabled`: trust fails closed.
 */
export function parseFacts(raw: string): PullRequestFacts {
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('facts must be a JSON object');
  }
  const {
    title,
    body,
    author,
    headRef,
    coAuthors,
    base,
    draft,
    labels,
    changedFiles,
    workflowChanges,
    manifestChanges,
    signOffs,
    headPushedAt,
    headCommittedAt,
    signOffsCarryFrom,
    signOffsCarryUnknown,
    autoMerge,
  } = parsed as Record<string, unknown>;
  if (typeof title !== 'string') throw new Error('facts.title must be a string');
  if (!isOptionalString(body)) throw new Error('facts.body must be a string');
  if (!isOptionalString(headRef)) throw new Error('facts.headRef must be a string');
  if (!isOptionalString(headPushedAt)) throw new Error('facts.headPushedAt must be a string');
  if (!isOptionalString(headCommittedAt)) {
    throw new Error('facts.headCommittedAt must be a string');
  }
  if (!isOptionalString(signOffsCarryFrom)) {
    throw new Error('facts.signOffsCarryFrom must be a string');
  }
  if (signOffsCarryUnknown !== undefined && typeof signOffsCarryUnknown !== 'boolean') {
    throw new Error('facts.signOffsCarryUnknown must be a boolean');
  }
  if (draft !== undefined && typeof draft !== 'boolean') {
    throw new Error('facts.draft must be a boolean');
  }
  if (!isStringArray(labels)) throw new Error('facts.labels must be a string array');
  if (!isStringArray(changedFiles)) throw new Error('facts.changedFiles must be a string array');
  const pr: PullRequestFacts = {
    title,
    labels,
    changedFiles,
    workflowChanges: parseFileChanges('workflowChanges', workflowChanges),
    manifestChanges: parseFileChanges('manifestChanges', manifestChanges),
    signOffs: parseSignOffs(signOffs),
  };
  const parsedAuthor = parseAuthor(author);
  const parsedBase = parseBase(base);
  if (body !== undefined) pr.body = body;
  if (parsedAuthor !== undefined) pr.author = parsedAuthor;
  if (headRef !== undefined) pr.headRef = headRef;
  const parsedCoAuthors = parseCoAuthors(coAuthors);
  if (parsedCoAuthors !== undefined) pr.coAuthors = parsedCoAuthors;
  if (parsedBase !== undefined) pr.base = parsedBase;
  if (draft !== undefined) pr.draft = draft;
  if (headPushedAt !== undefined) pr.headPushedAt = headPushedAt;
  if (headCommittedAt !== undefined) pr.headCommittedAt = headCommittedAt;
  if (signOffsCarryFrom !== undefined) pr.signOffsCarryFrom = signOffsCarryFrom;
  if (signOffsCarryUnknown !== undefined) pr.signOffsCarryUnknown = signOffsCarryUnknown;
  const parsedAutoMerge = parseAutoMerge(autoMerge);
  if (parsedAutoMerge !== undefined) pr.autoMerge = parsedAutoMerge;
  return pr;
}
