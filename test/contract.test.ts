import { describe, expect, it } from 'vitest';
import {
  AUTO_MERGE_ARM_MARKER,
  BLOCKED_LABEL,
  BLOCKING_LABELS,
  CI_APPROVAL_NEEDED_LABEL,
  CI_CHANGE_APPROVED_LABEL,
  DNM_LABEL,
  DO_NOT_MERGE_LABEL,
  EPIC_LABEL,
  MERGE_HOLD_PHRASE,
  ESCALATION_NEEDED_LABEL,
  NO_UAT_NEEDED_LABEL,
  CONTAINED_BREAK_LABEL,
  PARKED_LABEL,
  PR_POLICY_CHECK_NAME,
  UAT_NEEDED_LABEL,
  UAT_PASSED_LABEL,
} from '../src/contract.js';

// These strings are read outside this repo (rulesets, the coordinator's gate
// model, a human applying a label). A failure here means a fleet migration, not a
// test to update — see docs/check-run-contract.md.
describe('external contract names', () => {
  it('pins the check-run name', () => {
    expect(PR_POLICY_CHECK_NAME).toBe('pr-policy');
  });

  it('pins the phrase that marks a red verdict as a hold', () => {
    expect(MERGE_HOLD_PHRASE).toBe('merge hold, not a CI failure');
  });

  it('pins the auto-merge arm marker tag, which later releases read back', () => {
    expect(AUTO_MERGE_ARM_MARKER).toBe('pr-policy:auto-merge-armed');
  });

  it('pins the CI merge-gate labels', () => {
    expect(CI_APPROVAL_NEEDED_LABEL).toBe('CI approval needed');
    expect(CI_CHANGE_APPROVED_LABEL).toBe('CI change approved');
  });

  it('pins the UAT sign-off labels', () => {
    expect(UAT_PASSED_LABEL).toBe('UAT passed');
    expect(NO_UAT_NEEDED_LABEL).toBe('no UAT needed');
  });

  it('pins the UAT wait label', () => {
    expect(UAT_NEEDED_LABEL).toBe('UAT needed');
  });

  it('pins the breaking-waiver label', () => {
    expect(CONTAINED_BREAK_LABEL).toBe('contained break');
  });

  it('pins the blocking labels', () => {
    expect(DO_NOT_MERGE_LABEL).toBe('do not merge');
    expect(DNM_LABEL).toBe('dnm');
    expect(BLOCKED_LABEL).toBe('blocked');
    expect(ESCALATION_NEEDED_LABEL).toBe('escalation needed');
    expect(PARKED_LABEL).toBe('parked');
    expect(BLOCKING_LABELS).toEqual([
      'do not merge',
      'dnm',
      'blocked',
      'escalation needed',
      'parked',
    ]);
  });

  it('pins the epic label', () => {
    expect(EPIC_LABEL).toBe('epic');
  });
});
