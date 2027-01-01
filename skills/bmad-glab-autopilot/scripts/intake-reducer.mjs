import {
  DEFAULT_STATUS_LABELS,
  issueState,
} from '../../bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';
import {
  currentScheduleWindow,
  parseLeaseMarkers,
  typeMatches,
  VALID_MODES,
} from './intake-core.mjs';

const COMMANDS = [
  { name: 'admit', re: /^\/bmad\s+admit\b/ },
  { name: 'run', re: /^\/bmad\s+run\b/ },
  { name: 'pause', re: /^\/bmad\s+pause\b/ },
  { name: 'resume', re: /^\/bmad\s+resume\b/ },
  { name: 'retry', re: /^\/bmad\s+retry\b/ },
  { name: 'drop', re: /^\/bmad\s+drop\b/ },
  { name: 'accept-feedback', re: /^\/bmad\s+accept-feedback\s+(story|spike|bug)\b/ },
];

export function parseTrustedCommands(notes = []) {
  const commands = [];
  for (const note of notes) {
    if (!note?.trusted) continue;
    const body = String(note.body ?? '').trim();
    const firstLine = body.split(/\r?\n/, 1)[0].trim();
    for (const command of COMMANDS) {
      if (command.re.test(firstLine)) {
        const typeMatch = firstLine.match(/accept-feedback\s+(story|spike|bug)/);
        commands.push({
          name: command.name,
          type: typeMatch?.[1] ?? '',
          note_id: note.id ?? null,
          author: note.author ?? '',
          created_at: note.created_at ?? '',
          body: firstLine,
        });
      }
    }
  }
  return commands.sort((left, right) =>
    String(left.created_at).localeCompare(String(right.created_at)),
  );
}

function latestCommand(commands) {
  return commands.at(-1) ?? null;
}

function hasAcceptedMarker(notes) {
  return notes.some(
    (note) =>
      note?.trusted && /^\s*<!--\s*bmad-glab-feedback:accepted\b/.test(String(note.body ?? '')),
  );
}

function failureAttempts(notes) {
  let attempts = 0;
  let lastFailureAt = '';
  let lastFailureKind = '';
  let lastFailureTime = 0;
  for (const note of notes) {
    if (note?.trusted !== true) continue;
    const body = String(note.body ?? '');
    const match = body.match(/^\s*<!--\s*bmad-glab:failed\b([^>]*)-->/);
    if (match) {
      attempts += 1;
      const createdAt = String(note.created_at ?? '');
      const createdTime = Date.parse(createdAt);
      const kind = match[1].match(/\bkind=([^\s]+)/)?.[1] ?? '';
      const isNewer =
        Number.isFinite(createdTime) &&
        (!Number.isFinite(lastFailureTime) || createdTime >= lastFailureTime);
      if (isNewer || !lastFailureAt) {
        lastFailureAt = createdAt;
        lastFailureKind = kind;
        lastFailureTime = createdTime;
      }
    }
  }
  return { attempts, lastFailureAt, lastFailureKind, lastFailureTime };
}

function activeBlockers(links = []) {
  if (!Array.isArray(links)) return [];
  return links.filter((link) => {
    const type = String(link.link_type ?? link.type ?? '').toLowerCase();
    if (!['is_blocked_by', 'blocked_by'].includes(type)) return false;
    return String(link.state ?? 'opened').toLowerCase() !== 'closed';
  });
}

export function reduceIssue({
  issue,
  notes = [],
  links = [],
  policy,
  now = new Date(),
  leaseTtlMinutes = 180,
} = {}) {
  if (!issue) return { action: 'skip', reason: 'issue_missing' };
  if (!policy?.enabled) return { action: 'skip', reason: 'policy_disabled' };
  const intakeMode = policy.intake?.mode ?? 'off';
  if (!VALID_MODES.has(intakeMode) || intakeMode === 'off') {
    return { action: 'skip', reason: 'intake_mode_off' };
  }
  const schedule = currentScheduleWindow(policy, now);
  if (!schedule.open) return { action: 'skip', reason: 'outside_schedule_window', schedule };
  if (issue.state === 'closed') return { action: 'skip', reason: 'issue_closed' };
  const labels = (issue.labels ?? []).map((label) => String(label));
  const lowerLabels = new Set(labels.map((label) => label.toLowerCase()));
  const commands = parseTrustedCommands(notes);
  const command = latestCommand(commands);
  if (command?.name === 'pause')
    return { action: 'pause', reason: 'trusted_pause_command', command };
  if (command?.name === 'drop') return { action: 'drop', reason: 'trusted_drop_command', command };
  if (lowerLabels.has('needs-human')) {
    return { action: 'needs_human', reason: 'human_gate_label' };
  }
  const external = policy.intake?.external_feedback ?? {};
  const feedbackLabels = labels.filter((label) => label.toLowerCase().startsWith('feedback:'));
  const externalAuthorRoles = new Set(external.author_roles ?? ['none', 'guest', 'reporter']);
  const externalCandidate =
    feedbackLabels.length > 0 ||
    issue.feedback_template === true ||
    (issue.author_role && externalAuthorRoles.has(issue.author_role));
  if (externalCandidate) {
    if (!external.enabled) {
      return { action: 'skip', reason: 'external_feedback_disabled', labels: feedbackLabels };
    }
    if (!hasAcceptedMarker(notes)) {
      return {
        action: external.require_human_acceptance === false ? 'feedback_proposal' : 'needs_human',
        reason: 'external_feedback_requires_acceptance',
        labels: feedbackLabels,
        feedback_template: issue.feedback_template === true,
      };
    }
  }
  const matchedTypes = typeMatches(labels, policy);
  if (matchedTypes.length === 0) {
    const triageMode = policy.intake?.triage?.mode ?? 'off';
    if (triageMode === 'off') return { action: 'skip', reason: 'missing_type' };
    if (command?.name === 'admit') {
      return { action: 'admit_without_type', reason: 'admission_requires_type', command };
    }
    return { action: 'triage_required', reason: 'missing_type', mode: triageMode };
  }
  if (matchedTypes.length > 1) {
    return { action: 'skip', reason: 'type_conflict', types: matchedTypes };
  }
  const type = matchedTypes[0];
  if (type === 'epic') {
    return { action: 'container', reason: 'epic_container', type, commands };
  }
  if (
    (policy.intake?.control?.human_gate_labels ?? []).some((label) =>
      lowerLabels.has(String(label).toLowerCase()),
    )
  ) {
    return { action: 'needs_human', reason: 'human_gate_label', type };
  }
  if (command?.name === 'accept-feedback') {
    return { action: 'needs_human', reason: 'acceptance_requires_feedback_flow', type, command };
  }
  const activeLeases = parseLeaseMarkers(notes, now);
  if (activeLeases.length > 0) {
    return { action: 'busy', reason: 'active_lease', leases: activeLeases, type };
  }
  const blockers = activeBlockers(links);
  if (blockers.length > 0) {
    return { action: 'blocked', reason: 'issue_blocked_by_open_issue', blockers, type };
  }
  const state = issueState(issue, DEFAULT_STATUS_LABELS);
  if (!(policy.consume?.statuses ?? ['backlog']).includes(state)) {
    return { action: 'skip', reason: 'status_not_consumable', status: state, type };
  }
  const excluded = (policy.consume?.exclude_labels ?? []).some((label) =>
    lowerLabels.has(String(label).toLowerCase()),
  );
  if (excluded) return { action: 'skip', reason: 'excluded_label', type };
  const scopeLabels = policy.consume?.scope_labels ?? [];
  if (
    scopeLabels.length > 0 &&
    !scopeLabels.some((label) => lowerLabels.has(String(label).toLowerCase()))
  ) {
    return { action: 'skip', reason: 'scope_label_missing', type };
  }
  const failures = failureAttempts(notes);
  const maxAttempts = Number(policy.consume?.max_attempts ?? 3);
  const commandTime = Date.parse(String(command?.created_at ?? ''));
  const retryAfterFailure =
    command?.name === 'retry' &&
    Number.isFinite(commandTime) &&
    (!Number.isFinite(failures.lastFailureTime) || commandTime > failures.lastFailureTime);
  if (failures.attempts >= maxAttempts) {
    if (!retryAfterFailure) {
      return {
        action: 'retry_exhausted',
        reason: 'max_attempts_reached',
        attempts: failures.attempts,
        type,
      };
    }
  }
  if (failures.lastFailureKind === 'tea_unavailable' && !retryAfterFailure) {
    return {
      action: 'blocked',
      reason: 'tea_unavailable_nonretryable',
      attempts: failures.attempts,
      type,
    };
  }
  if (failures.lastFailureAt && !retryAfterFailure) {
    const backoffMinutes = Number(policy.consume?.retry_backoff_minutes ?? 30);
    if (Number.isFinite(failures.lastFailureTime) && backoffMinutes > 0) {
      const elapsed = now.getTime() - failures.lastFailureTime;
      if (elapsed >= 0 && elapsed < backoffMinutes * 60_000) {
        return {
          action: 'backoff_wait',
          reason: 'retry_backoff_active',
          retry_after: new Date(failures.lastFailureTime + backoffMinutes * 60_000).toISOString(),
          attempts: failures.attempts,
          type,
        };
      }
    }
  }
  return {
    action: 'ready',
    reason: 'explicit_type_fast_path',
    type,
    status: state,
    commands,
    run_authorized: command?.name === 'run',
    attempts: failures.attempts,
    lease_ttl_minutes: leaseTtlMinutes,
  };
}
