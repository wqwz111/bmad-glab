import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import {
  hashString,
  sourceHash,
  stableStringify,
} from '../../bmad-glab-autopilot/scripts/intake-core.mjs';
import {
  getAuthorRole,
  issueState,
  mapAccessLevel,
  redactSensitive,
} from '../../bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';

export const FEEDBACK_STATUS_LABELS = Object.freeze({
  new: 'feedback:new',
  proposed: 'feedback:proposed',
  needs_clarification: 'feedback:needs-clarification',
});
export const PROPOSAL_KINDS = new Set(['story', 'spike', 'bug', 'needs_clarification', 'reject']);
export const PROPOSAL_KEYS = new Set([
  'kind',
  'title',
  'summary',
  'scope',
  'non_goals',
  'acceptance_criteria',
  'risks',
  'dependencies',
  'duplicate_candidates',
  'confidence',
  'rationale',
]);
export const FORBIDDEN_PROPOSAL_KEYS = new Set([
  'labels',
  'assignee',
  'assignees',
  'state',
  'status',
  'milestone',
  'merge',
  'close',
  'admit',
  'accept',
  'issue_iid',
  'project',
  'token',
  'secret',
]);

export { hashString, sourceHash, stableStringify };

export function sanitizeUntrustedText(value, limit = 12000) {
  return Array.from(redactSensitive(value, process.env))
    .map((char) => {
      const code = char.codePointAt(0);
      if (code === 9 || code === 10 || code === 13) return char;
      return code <= 31 || (code >= 127 && code <= 159) ? '?' : char;
    })
    .join('')
    .slice(0, limit);
}

export function escapeUntrustedJson(value, limit = 64_000) {
  const escaped = JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (char) => {
    if (char === '<') return '\\u003c';
    if (char === '>') return '\\u003e';
    if (char === '&') return '\\u0026';
    if (char === '\u2028') return '\\u2028';
    return '\\u2029';
  });
  return limit > 0 ? escaped.slice(0, limit) : escaped;
}

export function feedbackAuthorRoles(policy) {
  return new Set(policy.intake?.external_feedback?.author_roles ?? ['none', 'guest', 'reporter']);
}

export function externalAuthorMatches(role, policy) {
  return feedbackAuthorRoles(policy).has(role);
}

export function buildUntrustedEnvelope(issue, comments, policy) {
  const external = policy.intake?.external_feedback ?? {};
  const maxBody = Number(external.max_body_chars ?? 12000);
  const maxComments = Number(external.max_comments ?? 50);
  const boundedComments = (comments ?? []).slice(0, maxComments).map((comment) => ({
    author: String(comment.author?.username ?? comment.author ?? 'unknown').slice(0, 100),
    body: sanitizeUntrustedText(comment.body, 4000),
    created_at: String(comment.created_at ?? ''),
  }));
  return {
    source: 'gitlab-issue',
    project: issue.references?.full ?? issue.project_id ?? '',
    issue_iid: Number(issue.iid),
    title: sanitizeUntrustedText(issue.title, 1000),
    description: sanitizeUntrustedText(issue.description, maxBody),
    labels: [...(issue.labels ?? [])],
    author: {
      id: issue.author?.id ?? null,
      username: issue.author?.username ?? 'unknown',
    },
    comments: boundedComments,
    source_hash: sourceHash(issue.title, issue.description),
  };
}

export async function resolveFeedbackAuthorRole(project, userId, options = {}) {
  if (!userId) return { role: 'none', access_level: 0 };
  const result = await getAuthorRole(project, userId, options);
  return { role: result.role, access_level: result.access_level ?? 0 };
}

export function validateProposal(
  proposal,
  { source_hash: expectedHash, allowedKinds = PROPOSAL_KINDS } = {},
) {
  const errors = [];
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) {
    return { ok: false, errors: ['proposal_not_object'] };
  }
  for (const key of Object.keys(proposal)) {
    if (FORBIDDEN_PROPOSAL_KEYS.has(key)) errors.push(`forbidden_control_key:${key}`);
    else if (!PROPOSAL_KEYS.has(key)) errors.push(`unexpected_key:${key}`);
  }
  for (const key of PROPOSAL_KEYS) {
    if (!(key in proposal)) errors.push(`missing_key:${key}`);
  }
  if (!allowedKinds.has(proposal.kind)) errors.push('invalid_kind');
  if (
    typeof proposal.title !== 'string' ||
    proposal.title.trim().length < 3 ||
    proposal.title.length > 200
  ) {
    errors.push('invalid_title');
  }
  if (
    typeof proposal.summary !== 'string' ||
    proposal.summary.trim().length < 5 ||
    proposal.summary.length > 4000
  ) {
    errors.push('invalid_summary');
  }
  for (const arrayKey of ['scope', 'non_goals', 'acceptance_criteria', 'risks', 'dependencies']) {
    const value = proposal[arrayKey];
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
      errors.push(`invalid_array:${arrayKey}`);
    } else if (value.length > 40 || value.some((item) => item.length > 1000)) {
      errors.push(`array_bounds:${arrayKey}`);
    }
  }
  if (
    ['story', 'bug', 'spike'].includes(proposal.kind) &&
    (!Array.isArray(proposal.acceptance_criteria) || proposal.acceptance_criteria.length === 0)
  ) {
    errors.push('acceptance_criteria_required');
  }
  if (!Array.isArray(proposal.duplicate_candidates))
    errors.push('invalid_array:duplicate_candidates');
  if (
    typeof proposal.confidence !== 'number' ||
    !Number.isFinite(proposal.confidence) ||
    proposal.confidence < 0 ||
    proposal.confidence > 1
  ) {
    errors.push('invalid_confidence');
  }
  if (typeof proposal.rationale !== 'string' || proposal.rationale.trim().length < 2) {
    errors.push('invalid_rationale');
  }
  if (expectedHash && proposal.source_hash && proposal.source_hash !== expectedHash) {
    errors.push('source_hash_mismatch');
  }
  const serialized = JSON.stringify(proposal);
  if (
    /\bglpat-[A-Za-z0-9_-]{12,}\b/.test(serialized) ||
    /\bsk-[A-Za-z0-9]{20,}\b/.test(serialized)
  ) {
    errors.push('secret_detected');
  }
  return { ok: errors.length === 0, errors: [...new Set(errors)] };
}

export function proposalHash(
  proposal,
  { source_hash: sourceHashValue, model_profile: modelProfile },
) {
  return hashString(
    stableStringify({
      kind: proposal.kind,
      title: proposal.title,
      summary: proposal.summary,
      scope: proposal.scope,
      non_goals: proposal.non_goals,
      acceptance_criteria: proposal.acceptance_criteria,
      risks: proposal.risks,
      dependencies: proposal.dependencies,
      duplicate_candidates: proposal.duplicate_candidates,
      confidence: proposal.confidence,
      rationale: proposal.rationale,
      source_hash: sourceHashValue,
      model_profile: modelProfile,
    }),
  );
}

export function feedbackStatusLabel(labels) {
  const found = (labels ?? []).filter((label) => String(label).startsWith('feedback:'));
  return found.length === 1 ? found[0] : found.length === 0 ? '' : 'conflict';
}

export function labelsAfterFeedbackStatus(originalLabels, desiredStatus) {
  const kept = (originalLabels ?? []).filter(
    (label) => !String(label).toLowerCase().startsWith('feedback:'),
  );
  if (desiredStatus) kept.push(desiredStatus);
  return [...new Set(kept)];
}

export function atomicWriteFile(filePath, content) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(temporary, content);
  if (existsSync(filePath)) {
    const backup = readFileSync(filePath);
    writeFileSync(filePath, readFileSync(temporary));
    unlinkSync(temporary);
    return backup;
  }
  writeFileSync(filePath, readFileSync(temporary));
  unlinkSync(temporary);
  return null;
}

export function acquireStoreLock(root, ttlMs = 180_000) {
  const lockPath = path.join(root, '_bmad-output/.bmad-glab/store.lock');
  mkdirSync(path.dirname(lockPath), { recursive: true });
  try {
    const fd = openSync(lockPath, 'wx');
    writeFileSync(
      fd,
      JSON.stringify({ pid: process.pid, created_at: new Date().toISOString(), ttl_ms: ttlMs }),
    );
    closeSync(fd);
    return {
      path: lockPath,
      release() {
        if (existsSync(lockPath)) unlinkSync(lockPath);
      },
    };
  } catch (error) {
    if (error.code === 'EEXIST') {
      try {
        const raw = JSON.parse(readFileSync(lockPath, 'utf8'));
        const created = new Date(raw.created_at).getTime();
        if (Number.isFinite(created) && Date.now() - created > (raw.ttl_ms ?? ttlMs)) {
          unlinkSync(lockPath);
          return acquireStoreLock(root, ttlMs);
        }
      } catch {
        // An unreadable live lock is still treated as busy.
      }
      const busy = new Error('feedback store lock is busy');
      busy.code = 'lock_busy';
      throw busy;
    }
    throw error;
  }
}

export { issueState, mapAccessLevel };
