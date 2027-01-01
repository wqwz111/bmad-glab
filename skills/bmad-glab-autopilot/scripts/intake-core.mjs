import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseToml, sanitizeSingleLine } from '../../bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';

export const POLICY_VERSION = 2;
export const VALID_MODES = new Set(['off', 'observe', 'assist', 'auto']);
export const VALID_ROLES = new Set([
  'owner',
  'maintainer',
  'developer',
  'reporter',
  'guest',
  'none',
]);
export const DEFAULT_STATUS_LABELS = Object.freeze({
  backlog: 'backlog',
  'in-progress': 'in-progress',
  review: 'review',
  dropped: 'dropped',
});
export const DEFAULT_TYPE_LABELS = Object.freeze({
  story: ['story'],
  spike: ['spike'],
  bug: ['bug'],
  epic: ['epic'],
});
const MODEL_KEY_ENV_RE = /^[A-Z][A-Z0-9_]*_API_KEY$/;
const FORBIDDEN_MODEL_KEY_RE =
  /(?:GITLAB|GLAB|GITHUB|GH_|CI_JOB|TICKET|BMAD|DEPLOY|RELAY|SYNC|AUTOPILOT)/i;

export function isAllowedModelKeyEnv(name) {
  const value = String(name ?? '');
  return MODEL_KEY_ENV_RE.test(value) && !FORBIDDEN_MODEL_KEY_RE.test(value);
}

export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return (
    '{' +
    Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',') +
    '}'
  );
}

export function hashString(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

export function sourceHash(title, description) {
  return hashString(`${String(title ?? '')}\n${String(description ?? '')}`);
}

export function loadPolicy(filePath) {
  let raw;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch (error) {
    throw new Error(`cannot read policy ${filePath}: ${error.message}`);
  }
  return parseToml(raw);
}

function isSafeLabel(label) {
  return (
    typeof label === 'string' && label.length > 0 && label.length <= 100 && !/[\r\n]/.test(label)
  );
}

function collectInternalLabels(value, trail = '', found = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectInternalLabels(item, trail, found);
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      collectInternalLabels(child, trail ? `${trail}.${key}` : key, found);
    }
  } else if (typeof value === 'string' && value.toLowerCase().startsWith('autopilot:')) {
    found.push({ path: trail, value });
  }
  return found;
}

export function validatePolicy(policy, { strict = true, env = process.env } = {}) {
  const errors = [];
  const warnings = [];
  if (!policy || typeof policy !== 'object') {
    return { ok: false, errors: ['policy_not_object'], warnings };
  }
  if (policy.version !== POLICY_VERSION) {
    errors.push(`unsupported_policy_version:${String(policy.version)}`);
  }
  if (typeof policy.enabled !== 'boolean') errors.push('enabled_must_be_boolean');
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: policy.timezone || 'UTC' }).format(new Date());
  } catch {
    errors.push('timezone_invalid');
  }
  const intake = policy.intake ?? {};
  if (!VALID_MODES.has(intake.mode)) errors.push('intake_mode_invalid');
  if (intake.admission !== 'issue_first') errors.push('intake_admission_must_be_issue_first');
  if (!['record', 'hold', 'explicit_sync'].includes(intake.content_drift)) {
    errors.push('content_drift_invalid');
  }
  if (!['closed', 'open'].includes(intake.legacy_backfill)) {
    errors.push('legacy_backfill_invalid');
  }
  const typeLabels = intake.type_labels ?? {};
  for (const type of ['story', 'spike', 'bug', 'epic']) {
    const labels = typeLabels[type];
    if (
      !Array.isArray(labels) ||
      labels.length === 0 ||
      labels.some((label) => !isSafeLabel(label))
    ) {
      errors.push(`type_labels_invalid:${type}`);
    }
  }
  const profiles = policy.models?.profiles ?? {};
  const roles = policy.models?.roles ?? {};
  for (const role of ['plan', 'implement', 'review', 'triage', 'feedback_analysis']) {
    if (!roles[role]) errors.push(`model_role_missing:${role}`);
    else if (!profiles[roles[role]]) errors.push(`model_profile_missing:${roles[role]}`);
  }
  for (const [profileName, profile] of Object.entries(profiles)) {
    if (!profile) continue;
    if (!profile.model) errors.push(`model_missing:${profileName}`);
    if (profile.provider && !/^[A-Za-z0-9_-]+$/.test(String(profile.provider))) {
      errors.push(`model_provider_invalid:${profileName}`);
    }
    if (!isAllowedModelKeyEnv(profile.api_key_env)) {
      errors.push(`model_api_key_env_invalid:${profileName}`);
    }
  }
  const triageMode = intake.triage?.mode ?? 'off';
  if (!['off', 'proposal', 'auto'].includes(triageMode)) errors.push('triage_mode_invalid');
  const external = intake.external_feedback ?? {};
  const effectiveTriageProfileName = intake.triage?.model_profile || roles.triage;
  const effectiveFeedbackProfileName =
    intake.external_feedback?.analysis?.model_profile || roles.feedback_analysis;
  if (triageMode !== 'off' && !profiles[effectiveTriageProfileName]) {
    errors.push(`model_profile_missing:${effectiveTriageProfileName}`);
  }
  if (external.enabled && !profiles[effectiveFeedbackProfileName]) {
    errors.push(`model_profile_missing:${effectiveFeedbackProfileName}`);
  }
  const consumeBudget = policy.consume ?? {};
  if (policy.enabled && triageMode !== 'off') {
    const triageProfile = profiles[effectiveTriageProfileName];
    if (!triageProfile) errors.push('triage_profile_missing');
    else {
      for (const role of ['plan', 'implement', 'review']) {
        const consumeProfile = profiles[roles[role]];
        if (consumeProfile?.api_key_env === triageProfile.api_key_env) {
          errors.push(`triage_api_key_overlaps_consume:${role}`);
        }
      }
    }
  }
  if (typeof external.enabled !== 'boolean') errors.push('external_feedback_enabled_invalid');
  const expectedFeedbackLabels = {
    new: 'feedback:new',
    proposed: 'feedback:proposed',
    needs_clarification: 'feedback:needs-clarification',
  };
  for (const [key, expected] of Object.entries(expectedFeedbackLabels)) {
    if (external.status_labels?.[key] !== expected) {
      errors.push('external_feedback_status_labels_invalid');
    }
  }
  if (external.enabled) {
    const feedbackProfile = profiles[effectiveFeedbackProfileName];
    if (!feedbackProfile) errors.push('feedback_profile_missing');
    else {
      for (const [role, profileName] of Object.entries(roles)) {
        if (role === 'feedback_analysis') continue;
        const otherProfile = profiles[profileName];
        if (otherProfile?.api_key_env === feedbackProfile.api_key_env) {
          errors.push('feedback_api_key_overlaps_other_role');
        }
      }
      if (
        triageMode !== 'off' &&
        profiles[effectiveTriageProfileName]?.api_key_env === feedbackProfile.api_key_env
      ) {
        errors.push('triage_and_feedback_api_keys_must_be_separate');
      }
    }
  }
  for (const [profileName, profile] of Object.entries(profiles)) {
    if (!profile?.base_url) continue;
    if (profile.base_url.startsWith('https://')) continue;
    if (/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/.test(profile.base_url)) continue;
    errors.push(`model_base_url_must_be_https:${profileName}`);
  }
  if (!VALID_MODES.has(consumeBudget.mode)) errors.push('consume_mode_invalid');
  if (typeof consumeBudget.auto_merge !== 'boolean') errors.push('consume_auto_merge_invalid');
  if (typeof consumeBudget.require_ci_green !== 'boolean')
    errors.push('consume_require_ci_green_invalid');
  if (consumeBudget.auto_merge === true && consumeBudget.require_ci_green !== true) {
    errors.push('auto_merge_requires_ci_green');
  }
  if (!Array.isArray(consumeBudget.statuses) || consumeBudget.statuses.length === 0) {
    errors.push('consume_statuses_invalid');
  }
  const leaseTtl = Number(intake.control?.lease_ttl_minutes ?? 0);
  const implementTimeout = Number(consumeBudget.implement_timeout_minutes ?? 0);
  const reviewTimeout = Number(consumeBudget.review_timeout_minutes ?? 0);
  if (!Number.isFinite(leaseTtl) || leaseTtl <= 0) errors.push('lease_ttl_invalid');
  if (!Number.isFinite(implementTimeout) || implementTimeout <= 0)
    errors.push('implement_timeout_invalid');
  if (!Number.isFinite(reviewTimeout) || reviewTimeout <= 0) errors.push('review_timeout_invalid');
  if (implementTimeout >= leaseTtl || reviewTimeout >= leaseTtl) {
    errors.push('stage_timeout_must_be_less_than_lease_ttl');
  }
  if (!Number.isInteger(consumeBudget.max_changed_files) || consumeBudget.max_changed_files <= 0) {
    errors.push('max_changed_files_invalid');
  }
  const internal = collectInternalLabels(policy);
  if (internal.length > 0) errors.push('internal_autopilot_labels_forbidden');
  if (strict) {
    for (const label of [
      ...(intake.control?.human_gate_labels ?? []),
      ...(consumeBudget.exclude_labels ?? []),
      ...(consumeBudget.scope_labels ?? []),
    ]) {
      if (!isSafeLabel(label)) errors.push('unsafe_label');
    }
    const windows = policy.schedule?.windows ?? [];
    for (const window of windows) {
      try {
        new Intl.DateTimeFormat('en-US', {
          timeZone: window.timezone || policy.timezone || 'UTC',
        }).format(new Date());
      } catch {
        errors.push(`schedule_window_timezone_invalid:${window.name || 'unnamed'}`);
      }
      if (
        !Array.isArray(window.dates) &&
        (!Array.isArray(window.days) || window.days.length === 0)
      ) {
        errors.push(`schedule_window_days_missing:${window.name || 'unnamed'}`);
      }
      if (!/^(?:[01]\d|2[0-4]):[0-5]\d$/.test(String(window.start ?? ''))) {
        errors.push(`schedule_window_start_invalid:${window.name || 'unnamed'}`);
      }
      if (!/^(?:[01]\d|2[0-4]):[0-5]\d$/.test(String(window.end ?? ''))) {
        errors.push(`schedule_window_end_invalid:${window.name || 'unnamed'}`);
      }
      for (const day of window.days ?? []) {
        if (!['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].includes(day)) {
          errors.push(`schedule_window_day_invalid:${day}`);
        }
      }
      for (const date of window.dates ?? []) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.push(`schedule_window_date_invalid:${date}`);
      }
    }
    for (const profile of Object.values(profiles)) {
      if (profile.api_key_env && env[profile.api_key_env] === '') {
        warnings.push(`model_key_env_empty:${profile.api_key_env}`);
      }
    }
  }
  return {
    ok: errors.length === 0,
    errors: [...new Set(errors)],
    warnings,
    internal_labels: internal,
  };
}

export function policyDigest(policy) {
  return hashString(stableStringify(policy));
}

function minutesOfDay(value) {
  const [hours, minutes] = String(value).split(':').map(Number);
  return hours * 60 + minutes;
}

export function localTimeParts(date, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((part) => [part.type, part.value]),
  );
  const dayMap = {
    Mon: 'mon',
    Tue: 'tue',
    Wed: 'wed',
    Thu: 'thu',
    Fri: 'fri',
    Sat: 'sat',
    Sun: 'sun',
  };
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    day: dayMap[parts.weekday] ?? '',
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

export function currentScheduleWindow(policy, now = new Date()) {
  const windows = policy.schedule?.windows ?? [];
  if (windows.length === 0) return { open: true, window: null };
  const defaultTimeZone = policy.timezone || 'UTC';
  const local = localTimeParts(now, defaultTimeZone);
  const dateWindows = windows.filter((window) => Array.isArray(window.dates));
  const inWindow = (minutes, window) => {
    const start = minutesOfDay(window.start);
    const end = minutesOfDay(window.end);
    if (start === end) return false;
    if (start < end) return minutes >= start && minutes < end;
    return minutes >= start || minutes < end;
  };
  const windowMatches = (window, { checkDate = false } = {}) => {
    const timeZone = window.timezone || defaultTimeZone;
    const current = localTimeParts(now, timeZone);
    const previous = localTimeParts(new Date(now.getTime() - 86_400_000), timeZone);
    const start = minutesOfDay(window.start);
    const end = minutesOfDay(window.end);
    const afterMidnight = start > end && current.minutes < end;
    const activeLocal = afterMidnight ? previous : current;
    if (checkDate) {
      if (!window.dates?.includes(activeLocal.date)) return false;
    } else if (!(window.days ?? []).includes(activeLocal.day)) {
      return false;
    }
    if (!inWindow(current.minutes, window)) return false;
    return { open: true, window: window.name, local: current };
  };
  const relevantDateWindows = dateWindows.filter((window) => {
    const timeZone = window.timezone || defaultTimeZone;
    const current = localTimeParts(now, timeZone);
    const previous = localTimeParts(new Date(now.getTime() - 86_400_000), timeZone);
    const start = minutesOfDay(window.start);
    const end = minutesOfDay(window.end);
    const afterMidnight = start > end && current.minutes < end;
    return window.dates.includes((afterMidnight ? previous : current).date);
  });
  if (relevantDateWindows.length > 0) {
    for (const window of relevantDateWindows) {
      const match = windowMatches(window, { checkDate: true });
      if (match) return match;
    }
    return { open: false, window: null, local };
  }
  for (const window of windows) {
    if (Array.isArray(window.dates)) continue;
    const match = windowMatches(window);
    if (match) return match;
  }
  return { open: false, window: null, local };
}

export function typeMatches(labels, policy) {
  const lower = new Set((labels ?? []).map((label) => String(label).toLowerCase()));
  const labelsMap = policy.intake?.type_labels ?? DEFAULT_TYPE_LABELS;
  const matches = [];
  for (const [type, aliases] of Object.entries(labelsMap)) {
    if ((aliases ?? []).some((label) => lower.has(String(label).toLowerCase()))) matches.push(type);
  }
  return matches;
}

export function parseLeaseMarkers(notes, now = new Date()) {
  const active = [];
  const ended = new Set();
  for (const note of notes ?? []) {
    if (note?.trusted !== true) continue;
    const endedMatch = String(note.body ?? '').match(
      /^\s*<!--\s*bmad-glab:lease-ended\s+id=([^\s]+)/,
    );
    if (endedMatch) ended.add(endedMatch[1]);
  }
  for (const note of notes ?? []) {
    if (note?.trusted !== true) continue;
    const body = String(note.body ?? '');
    const match = body.match(
      /^\s*<!--\s*bmad-glab:lease\s+id=([^\s]+)\s+actor=([^\s]+)\s+expires=([^\s]+)\s*-->/,
    );
    if (!match || ended.has(match[1])) continue;
    const expires = new Date(match[3]);
    if (Number.isNaN(expires.getTime())) continue;
    if (expires.getTime() > now.getTime()) {
      active.push({
        id: match[1],
        actor: match[2],
        expires_at: expires.toISOString(),
        note_id: note.id,
      });
    }
  }
  return active;
}

export function isActiveLeaseOwner(notes, leaseId, now = new Date()) {
  const active = parseLeaseMarkers(notes, now);
  return active.length === 1 && active[0].id === leaseId;
}

export function leaseCanBeReleased(notes, leaseId, now = new Date()) {
  const active = parseLeaseMarkers(notes, now);
  return !active.some((lease) => lease.id !== leaseId);
}

export function leaseMarker({ id, actor, expiresAt }) {
  return `<!-- bmad-glab:lease id=${id} actor=${actor} expires=${expiresAt} -->`;
}

export function failureMarker({ kind, attempt = 1, message = '' }) {
  const safe = sanitizeSingleLine(message, process.env, 300)
    .replaceAll('-->', '--&gt;')
    .slice(0, 300);
  return `<!-- bmad-glab:failed kind=${kind} attempt=${attempt} message=${safe} -->`;
}

export function trustedRoles(policy, kind = 'command') {
  const config =
    kind === 'accept' ? policy.intake?.external_feedback?.acceptance : policy.intake?.control;
  const values = config?.command_roles ?? config?.author_roles ?? ['owner', 'maintainer'];
  return new Set(values.filter((role) => VALID_ROLES.has(role)));
}

export function isRoleAllowed(role, allowed) {
  const rank = { none: 0, guest: 1, reporter: 2, developer: 3, maintainer: 4, owner: 5 };
  const minimum = Math.min(...[...allowed].map((item) => rank[item] ?? 99));
  return (rank[role] ?? 0) >= minimum && allowed.has(role);
}
