#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { evaluateAutoMergeGuards } from '../../skills/bmad-glab-autopilot/scripts/autopilot.mjs';
import { loadPolicy, policyDigest } from '../../skills/bmad-glab-autopilot/scripts/intake-core.mjs';
import {
  addIssueNote,
  buildClosingReference,
  checkMergeRequestCi,
  createIssue,
  createMergeRequest,
  getAuthorRole,
  getIssue,
  getMergeRequest,
  getMergeRequestChanges,
  glabApi,
  issueState,
  listIssueLinks,
  listIssueNotes,
  listPipelineJobs,
  listPipelines,
  parseGitLabProjectRef,
  resolveRepositoryContext,
  safeChildEnv,
  statusLabelMutation,
  updateIssue,
  updateMergeRequest,
  verifyMergedMrProof,
} from '../../skills/bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SCRIPT_PATHS = {
  gitlabOps: path.join(REPO_ROOT, 'skills/bmad-glab-gitlab-ops/scripts/gitlab-ops.mjs'),
  openMr: path.join(REPO_ROOT, 'skills/bmad-glab-story-open-mr/scripts/open-mr.mjs'),
  mrCheck: path.join(REPO_ROOT, 'skills/bmad-glab-story-mr-check/scripts/mr-check.mjs'),
  sync: path.join(REPO_ROOT, 'skills/bmad-glab-story-sync/scripts/sync-gitlab-status.mjs'),
  syncContent: path.join(
    REPO_ROOT,
    'skills/bmad-glab-story-sync-content/scripts/sync-issue-content.mjs',
  ),
  autopilot: path.join(REPO_ROOT, 'skills/bmad-glab-autopilot/scripts/autopilot.mjs'),
  triage: path.join(REPO_ROOT, 'skills/bmad-glab-autopilot/scripts/triage-pipeline.mjs'),
  relay: path.join(REPO_ROOT, 'skills/bmad-glab-story-setup-ci/assets/webhook-relay.mjs'),
  colabHelper: path.join(REPO_ROOT, 'scripts/online/colab-gitlab-helper.sh'),
};

export const ONLINE_STAGE_NAMES = Object.freeze([
  'preflight',
  'resources',
  'token-isolation',
  'control-plane',
  'runner',
  'pipeline-states',
  'cross-project-mr',
  'merged-proof',
  'sync',
  'content-sync',
  'autopilot-guards',
  'triggers',
  'model-provider',
  'opencode-v2',
]);

export function isAuthorizationDenial(status) {
  return [401, 403, 404].includes(Number(status));
}

export function isShaMismatchRejection(status) {
  return Number(status) === 409;
}

export function resolveDefaultBranch(projectInfo) {
  const branch =
    typeof projectInfo?.default_branch === 'string' ? projectInfo.default_branch.trim() : '';
  return branch || 'main';
}

export function summarizeReportStatus(report) {
  const checks = report?.checks ?? [];
  const allowed = new Set(['passed', 'not_verified']);
  const failed = checks.length === 0 || checks.some((item) => !allowed.has(item.status));
  if (failed) return { ok: false, status: 'failed' };
  return {
    ok: true,
    status: (report?.limitations ?? []).length > 0 ? 'passed_with_limitations' : 'passed',
  };
}

export function buildColabExecCode(shellCommand) {
  return [
    'import subprocess, sys',
    `proc = subprocess.run(["bash", "-lc", ${JSON.stringify(shellCommand)}], text=True, capture_output=True)`,
    'sys.stdout.write(proc.stdout)',
    'sys.stderr.write(proc.stderr)',
    'sys.exit(proc.returncode)',
    '',
  ].join('\n');
}

export function renderPresenceProbe(variableName, label) {
  if (!/^[A-Z][A-Z0-9_]*$/.test(variableName) || !/^[A-Z][A-Z0-9_]*$/.test(label)) {
    throw new Error('presence probe names must be shell identifiers');
  }
  return `if [ -n "\${${variableName}:-}" ]; then echo "${label}=yes"; else echo "${label}=no"; fi`;
}

export function isUnsupportedBlockingLinkResponse(detail) {
  if (Number(detail?.status) !== 400) return false;
  const text = [detail?.message, detail?.body?.error, detail?.body?.message]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return (
    text.includes('link_type does not have a valid value') ||
    (text.includes('link_type') && /(?:invalid|not valid|unsupported)/.test(text))
  );
}

export function selectLatestWebhookPipeline(pipelines, previousId) {
  return (pipelines ?? [])
    .filter((item) => item?.source === 'trigger' && Number(item.id) > Number(previousId ?? 0))
    .sort((left, right) => Number(right.id) - Number(left.id))[0];
}

const SECRET_KEY_RE = /(?:token|secret|password|passwd|authorization|api[_-]?key)$/i;
const SECRET_VALUE_PATTERNS = [
  [/\bglpat-[A-Za-z0-9_-]{8,}\b/g, '[redacted-token]'],
  [/\bglrt-[A-Za-z0-9_-]{8,}\b/g, '[redacted-token]'],
  [/\bglcbt-[A-Za-z0-9_-]{8,}\b/g, '[redacted-token]'],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{12,}\b/g, '[redacted-token]'],
  [/\bgithub_pat_[A-Za-z0-9_]{12,}\b/g, '[redacted-token]'],
  [/\bsk-[A-Za-z0-9_-]{12,}\b/g, '[redacted-token]'],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [redacted]'],
];
const ANSI_ESCAPE_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-?]*[ -/]*[@-~]`, 'g');

function stripTerminalControls(value) {
  let output = '';
  for (const char of String(value ?? '')) {
    const code = char.codePointAt(0);
    if (code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127)) {
      output += char;
    }
  }
  return output;
}

function secretRegex(value) {
  return new RegExp(String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
}

export function redactOnlineReport(value, secrets = []) {
  const known = [...new Set([...secrets, ...(value?.__secrets ?? [])])]
    .map((item) => String(item ?? ''))
    .filter((item) => item.length >= 4);
  const cleanString = (input) => {
    let output = String(input ?? '');
    for (const secret of known) output = output.replace(secretRegex(secret), '[redacted]');
    for (const [pattern, replacement] of SECRET_VALUE_PATTERNS) {
      output = output.replace(pattern, replacement);
    }
    return output;
  };
  const walk = (input, key = '') => {
    if (input === null || input === undefined) return input;
    if (typeof input === 'string') {
      if (SECRET_KEY_RE.test(key)) return '[redacted]';
      return cleanString(input);
    }
    if (typeof input !== 'object') return input;
    if (Array.isArray(input)) return input.map((item) => walk(item, key));
    const output = {};
    for (const [childKey, childValue] of Object.entries(input)) {
      if (childKey === '__secrets') continue;
      output[childKey] = walk(childValue, childKey);
    }
    return output;
  };
  return walk(value);
}

export function parseOnlineConfig(env = process.env) {
  if (env.BMAD_ONLINE_GITLAB !== '1') {
    return { ok: true, enabled: false };
  }
  const host = String(env.GITLAB_HOST ?? '')
    .trim()
    .toLowerCase();
  const tokenFile = String(
    env.BMAD_ONLINE_GITLAB_TOKEN_FILE ?? env.GITLAB_ROOT_TOKEN_FILE ?? '',
  ).trim();
  const missing = [];
  if (!host) missing.push('GITLAB_HOST');
  if (!tokenFile) missing.push('BMAD_ONLINE_GITLAB_TOKEN_FILE');
  if (missing.length > 0) {
    return { ok: false, enabled: true, error: 'config_invalid', missing };
  }
  if (!existsSync(tokenFile)) {
    return { ok: false, enabled: true, error: 'token_file_missing', tokenFile };
  }
  if (process.platform !== 'win32') {
    const mode = statSync(tokenFile).mode & 0o777;
    if ((mode & 0o077) !== 0) {
      return { ok: false, enabled: true, error: 'token_file_insecure', tokenFile, mode };
    }
  }
  return {
    ok: true,
    enabled: true,
    host,
    tokenFile,
    prefix: String(env.BMAD_ONLINE_GITLAB_PREFIX ?? 'bmad-glab-online').trim(),
    workdirBase: String(env.BMAD_ONLINE_GITLAB_WORKDIR ?? '').trim(),
    colabSession: String(env.BMAD_ONLINE_COLAB_SESSION ?? '').trim(),
    colabBin: String(env.BMAD_ONLINE_COLAB_BIN ?? '/root/.local/bin/colab').trim(),
    googleCredentials: String(
      env.GOOGLE_APPLICATION_CREDENTIALS ??
        '/root/.config/gcloud/application_default_credentials.json',
    ).trim(),
    skipModel: env.BMAD_ONLINE_SKIP_MODEL === '1',
    skipWebhook: env.BMAD_ONLINE_SKIP_WEBHOOK === '1',
  };
}

class OnlineError extends Error {
  constructor(code, message, details = {}) {
    super(String(message));
    this.name = 'OnlineError';
    this.code = code;
    this.details = details;
  }
}

function readTokenFile(file) {
  const value = readFileSync(file, 'utf8').trim();
  if (!value) throw new OnlineError('token_empty', `token file is empty: ${file}`);
  return value;
}

function sanitizeText(ctx, text, limit = 800) {
  let output = String(text ?? '');
  for (const secret of ctx.secrets) {
    if (secret) output = output.replace(secretRegex(secret), '[redacted]');
  }
  for (const [pattern, replacement] of SECRET_VALUE_PATTERNS) {
    output = output.replace(pattern, replacement);
  }
  output = output.replace(/\s+/g, ' ').trim();
  return output.length > limit ? `${output.slice(0, limit)}...` : output;
}

function sanitizeLogText(ctx, text, limit = 64_000) {
  let output = String(text ?? '')
    .replace(ANSI_ESCAPE_RE, '')
    .replace(/\r/g, '');
  for (const secret of ctx.secrets) {
    if (secret) output = output.replace(secretRegex(secret), '[redacted]');
  }
  for (const [pattern, replacement] of SECRET_VALUE_PATTERNS) {
    output = output.replace(pattern, replacement);
  }
  output = stripTerminalControls(output);
  return output.length > limit ? `${output.slice(0, limit)}...` : output;
}

export function jobOutputValue(log, marker) {
  const clean = String(log ?? '')
    .replace(ANSI_ESCAPE_RE, '')
    .replace(/\r/g, '');
  const escapedMarker = String(marker).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^${escapedMarker}=(.*)$`);
  for (const rawLine of clean.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const body = line.replace(/^\S+\s+\S+\s+/, '').trim();
    if (!body || body.startsWith('$ ') || body.startsWith('> ')) continue;
    const match = body.match(pattern);
    if (match) return match[1].trim();
  }
  return null;
}

export function runCommand(
  command,
  args,
  { cwd = REPO_ROOT, env = process.env, input, timeoutMs } = {},
) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const max = 12 * 1024 * 1024;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...result, duration_ms: Date.now() - started });
    };
    const timer = setTimeout(() => {
      let killedGroup = false;
      if (child.pid && process.platform !== 'win32') {
        try {
          process.kill(-child.pid, 'SIGKILL');
          killedGroup = true;
        } catch {
          // Fall back to the direct child when the group has already exited.
        }
      }
      if (!killedGroup) child.kill('SIGKILL');
      finish({ status: 124, signal: 'SIGKILL', stdout, stderr, timedOut: true });
    }, timeoutMs ?? 120_000);
    child.stdout.on('data', (chunk) => {
      stdout = (stdout + chunk.toString()).slice(-max);
    });
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-max);
    });
    child.once('error', (error) => {
      finish({ status: 127, stdout, stderr: `${stderr}${error.message}`, error });
    });
    child.once('close', (status, signal) => finish({ status, signal, stdout, stderr }));
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

function registerSecret(ctx, value) {
  if (typeof value === 'string' && value.length >= 4) ctx.secrets.add(value);
}

function productEnv(ctx, { issue = true, code = true, sync = false, extra = {} } = {}) {
  const env = safeChildEnv(process.env, {
    GITLAB_HOST: ctx.host,
    ...(issue && ctx.tokens.issue ? { BMAD_GITLAB_ISSUE_TOKEN: ctx.tokens.issue } : {}),
    ...(code && ctx.tokens.code ? { BMAD_GITLAB_CODE_TOKEN: ctx.tokens.code } : {}),
    ...(sync && ctx.tokens.sync ? { BMAD_GITLAB_SYNC_TOKEN: ctx.tokens.sync } : {}),
    ...extra,
  });
  delete env.GITLAB_TOKEN;
  delete env.GLAB_TOKEN;
  delete env.DEEPSEEK_API_KEY;
  return env;
}

async function glabApiAs(ctx, token, endpoint, { method = 'GET', data } = {}) {
  const normalized = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const args = ['api', '--method', method.toUpperCase(), normalized];
  if (data !== undefined) {
    args.push('--header', 'Content-Type: application/json', '--input', '-');
  }
  const env = safeChildEnv(process.env, { GITLAB_HOST: ctx.host, GITLAB_TOKEN: token });
  const result = await runCommand('glab', args, {
    env,
    input: data === undefined ? undefined : JSON.stringify(data),
    timeoutMs: 120_000,
  });
  if (result.timedOut || result.status !== 0) {
    const message = sanitizeText(
      ctx,
      result.stderr || result.stdout || `glab exited ${result.status}`,
    );
    const status = Number(message.match(/\b(400|401|403|404|409|422)\b/)?.[1] ?? 0);
    const error = new OnlineError('glab_api_failed', message, { status, endpoint });
    error.httpStatus = status;
    throw error;
  }
  if (!result.stdout.trim()) return null;
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new OnlineError('glab_invalid_json', 'glab api returned non-JSON output', {
      endpoint,
    });
  }
}

async function glabApiAttempt(ctx, token, endpoint, options = {}) {
  try {
    return { ok: true, data: await glabApiAs(ctx, token, endpoint, options) };
  } catch (error) {
    return { ok: false, status: error.httpStatus ?? 0, message: sanitizeText(ctx, error.message) };
  }
}

async function glabApiDetailedAttempt(ctx, token, endpoint, { method = 'GET', data } = {}) {
  const normalized = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const args = ['api', '--method', method.toUpperCase(), '--include', normalized];
  if (data !== undefined) {
    args.push('--header', 'Content-Type: application/json', '--input', '-');
  }
  const env = safeChildEnv(process.env, { GITLAB_HOST: ctx.host, GITLAB_TOKEN: token });
  const result = await runCommand('glab', args, {
    env,
    input: data === undefined ? undefined : JSON.stringify(data),
    timeoutMs: 120_000,
  });
  const combined = `${result.stdout}\n${result.stderr}`;
  const status = Number(
    result.stdout.match(/^HTTP\/[^\s]+ (\d{3})/m)?.[1] ??
      combined.match(/\bHTTP (\d{3})\b/)?.[1] ??
      0,
  );
  const separator = result.stdout.search(/\r?\n\r?\n/);
  const bodyText = (separator >= 0 ? result.stdout.slice(separator) : result.stdout).trim();
  let body = null;
  try {
    body = JSON.parse(bodyText);
  } catch {
    // Non-JSON error bodies are still available through the sanitized message.
  }
  return {
    ok: result.status === 0 && status >= 200 && status < 300,
    status,
    body,
    message: sanitizeText(ctx, combined),
  };
}

async function addIssueNoteAs(ctx, token, project, iid, body) {
  const env = productEnv(ctx, { issue: true, code: false });
  env.BMAD_GITLAB_ISSUE_TOKEN = token;
  return addIssueNote(project, iid, body, { env, project });
}

async function runProductScript(ctx, scriptPath, args, options = {}) {
  const env = options.env ?? productEnv(ctx);
  const result = await runCommand(process.execPath, [scriptPath, ...args], {
    cwd: options.cwd ?? ctx.workdir,
    env,
    timeoutMs: options.timeoutMs ?? 120_000,
  });
  let json = null;
  if (result.stdout.trim()) {
    try {
      json = JSON.parse(result.stdout);
    } catch {
      // Keep the raw sanitized output for diagnostics.
    }
  }
  if (result.status !== 0 && !options.allowFailure) {
    const detail = json?.message || json?.error || result.stderr || result.stdout;
    throw new OnlineError(
      json?.error ?? `product_exit_${result.status}`,
      sanitizeText(ctx, detail),
    );
  }
  return { ...result, json };
}

function makeAskpass(ctx) {
  if (ctx.askpassPath) return ctx.askpassPath;
  const askpass = path.join(ctx.tempDir, 'askpass.sh');
  writeFileSync(
    askpass,
    [
      '#!/bin/sh',
      'case "$1" in',
      '  *Username*) printf "%s\\n" "oauth2" ;;',
      '  *Password*) printf "%s\\n" "$BMAD_GLAB_GIT_PASSWORD" ;;',
      'esac',
      '',
    ].join('\n'),
  );
  chmodSync(askpass, 0o700);
  ctx.askpassPath = askpass;
  return askpass;
}

export async function runGit(
  ctx,
  args,
  { token = '', cwd = ctx.workdir, allowFailure = false } = {},
) {
  const env = safeChildEnv(process.env, {
    GIT_ASKPASS: makeAskpass(ctx),
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    ...(token ? { BMAD_GLAB_GIT_PASSWORD: token } : {}),
  });
  const result = await runCommand('git', ['-c', 'credential.helper=', ...args], {
    cwd,
    env,
    timeoutMs: 120_000,
  });
  if (result.status !== 0 && !allowFailure) {
    throw new OnlineError('git_failed', sanitizeText(ctx, result.stderr || result.stdout));
  }
  return result;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function recordCheck(report, name, status, details = {}) {
  report.checks.push({ ...details, name, status });
}

export function recordLimitation(report, name, reason, details = {}) {
  report.limitations.push({ ...details, name, reason });
  report.checks.push({ ...details, name, status: 'not_verified', reason });
}

function addResource(report, key, value) {
  report.resources[key] = value;
}

function expirationDate(days = 7) {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

function writePrivateFile(file, content) {
  writeFileSync(file, content, { mode: 0o600 });
  chmodSync(file, 0o600);
}

export async function withPrivateTempFiles(ctx, entries, callback) {
  const files = [];
  try {
    for (const { path: file, content } of entries) {
      const resolved = path.resolve(file);
      const root = path.resolve(ctx.tempDir);
      if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
        throw new OnlineError(
          'temp_secret_path_invalid',
          'temporary secret file must be inside tempDir',
        );
      }
      writePrivateFile(resolved, content);
      files.push(resolved);
    }
    return await callback();
  } finally {
    for (const file of files) rmSync(file, { force: true });
  }
}

export function cleanupTempWorkspace(ctx) {
  if (!ctx?.tempDir) return true;
  try {
    rmSync(ctx.tempDir, { recursive: true, force: true });
  } catch {
    return false;
  }
  return !existsSync(ctx.tempDir);
}

async function waitFor(fn, { timeoutMs = 120_000, intervalMs = 2000, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await sleep(intervalMs);
  }
  throw new OnlineError('wait_timeout', `${label} did not complete within ${timeoutMs}ms`, {
    last,
  });
}

function createProjectFromPath(host, pathWithNamespace) {
  return parseGitLabProjectRef(`${host}/${pathWithNamespace}`, { defaultHost: host });
}

async function ensureMember(ctx, projectId, userId, accessLevel) {
  await glabApiAttempt(ctx, ctx.rootToken, `/projects/${projectId}/members`, {
    method: 'POST',
    data: { user_id: userId, access_level: accessLevel },
  });
}

async function createGroup(ctx, body) {
  try {
    return await glabApiAs(ctx, ctx.rootToken, '/groups', { method: 'POST', data: body });
  } catch (error) {
    if (body.parent_id && error.httpStatus === 404) {
      return glabApiAs(ctx, ctx.rootToken, `/groups/${body.parent_id}/subgroups`, {
        method: 'POST',
        data: { name: body.name, path: body.path, visibility: body.visibility },
      });
    }
    throw error;
  }
}

async function ensureProjectLabel(ctx, projectId, name, color) {
  const result = await glabApiAs(ctx, ctx.rootToken, `/projects/${projectId}/labels`, {
    method: 'POST',
    data: { name, color },
  });
  return result;
}

async function createAccessToken(ctx, { scope = 'project', id, name, scopes, accessLevel }) {
  const endpoint =
    scope === 'group' ? `/groups/${id}/access_tokens` : `/projects/${id}/access_tokens`;
  const data = {
    name,
    scopes,
    expires_at: expirationDate(7),
    access_level: accessLevel,
  };
  const response = await glabApiAs(ctx, ctx.rootToken, endpoint, { method: 'POST', data });
  if (!response?.token) {
    throw new OnlineError('token_missing', `access token endpoint returned no token: ${endpoint}`);
  }
  registerSecret(ctx, response.token);
  return {
    token: response.token,
    metadata: {
      id: response.id ?? null,
      name: response.name ?? name,
      scopes: response.scopes ?? scopes,
      access_level: response.access_level ?? accessLevel,
      expires_at: response.expires_at ?? data.expires_at,
      scope,
      scope_id: id,
    },
  };
}

function derivePolicy(
  template,
  { intakeMode = 'assist', consumeMode = 'assist', autoMerge = false, extraForbid = [] } = {},
) {
  let text = template;
  text = text.replace(/^\[intake\][\s\S]*?mode = "[^"]+"/m, `[intake]\nmode = "${intakeMode}"`);
  text = text.replace(/^\[consume\][\s\S]*?mode = "[^"]+"/m, `[consume]\nmode = "${consumeMode}"`);
  text = text.replace(
    /^auto_merge = (?:true|false)$/m,
    `auto_merge = ${autoMerge ? 'true' : 'false'}`,
  );
  text = text.replace(
    /^\[schedule\][\s\S]*$/m,
    '[schedule]\ntick = "*/30 * * * *"\non_outside_window = "pause"\nfallback_profile = "deepseek"\nallow_inflight_finish = true\n',
  );
  if (extraForbid.length > 0) {
    const lines = extraForbid.map((item) => `  ${JSON.stringify(item)},`).join('\n');
    text = text.replace(/(\[consume\][\s\S]*?forbid_paths = \[\n)/, `$1${lines}\n`);
  }
  return text;
}

function findTeaRoot() {
  if (process.env.BMAD_TEA_ROOT) return process.env.BMAD_TEA_ROOT;
  const root = path.join(homedir(), '.codex/plugins/cache/bmad');
  if (!existsSync(root)) return '';
  for (const plugin of ['bmad-tea']) {
    const versionRoot = path.join(root, plugin, '4.10.3', 'skills');
    if (existsSync(path.join(versionRoot, 'bmod-tea', 'bmod.toml'))) return versionRoot;
  }
  return '';
}

function writeFileInWorkdir(workdir, relativePath, content) {
  const target = path.join(workdir, relativePath);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, content);
}

async function prepareWorkdir(ctx) {
  mkdirSync(path.dirname(ctx.workdir), { recursive: true, mode: 0o700 });
  await runGit(ctx, ['clone', `https://${ctx.host}/${ctx.codePath}.git`, ctx.workdir], {
    token: ctx.tokens.code,
    cwd: ctx.tempDir,
  });
  await runGit(ctx, ['config', 'user.name', 'bmad-online'], { token: ctx.tokens.code });
  await runGit(ctx, ['config', 'user.email', 'bmad-online@example.invalid'], {
    token: ctx.tokens.code,
  });
  cpSync(path.join(REPO_ROOT, '_bmad/scripts'), path.join(ctx.workdir, '_bmad/scripts'), {
    recursive: true,
  });
  cpSync(path.join(REPO_ROOT, '_bmad/method'), path.join(ctx.workdir, '_bmad/method'), {
    recursive: true,
  });
  writeFileInWorkdir(
    ctx.workdir,
    '.gitignore',
    [
      '_bmad/scripts/',
      '_bmad/method/',
      '_bmad/custom/config.user.toml',
      '_bmad/custom/glab-intake*.toml',
      '_bmad-output/test-artifacts/',
      '_bmad-output/.bmad-glab/',
      '',
    ].join('\n'),
  );
  writeFileInWorkdir(
    ctx.workdir,
    '_bmad/config.toml',
    '[core]\nproject_name = "bmad-glab-online"\noutput_folder = "{project-root}/_bmad-output"\n\n[modules.tea]\ntest_artifacts = "{project-root}/_bmad-output/test-artifacts"\n\n[modules.bmad-glab]\nworktree_root = "{project-root}/../bmad-glab-online-worktrees"\n',
  );
  writeFileInWorkdir(
    ctx.workdir,
    '_bmad/custom/ticketing-store-config.toml',
    `[tickets]\nstore = "gitlab"\nrepo = "${ctx.issuePath}"\nhost = "${ctx.host}"\n`,
  );
  writeFileInWorkdir(
    ctx.workdir,
    '_bmad/custom/config.user.toml',
    '[core]\nactive_initiative = "initiative-online"\n',
  );
  writeFileInWorkdir(
    ctx.workdir,
    'README.md',
    '# bmad-glab online smoke target\n\nTemporary real GitLab target.\n',
  );
}

function ticketFile(title, description, trackerId, remote, id, extraFrontmatter = '') {
  return `---
tracker_id: ${JSON.stringify(String(trackerId))}
remote: ${JSON.stringify(remote)}
id: ${id}
type: story
title: ${JSON.stringify(title)}
parent: "epic-online"
covers: []
okrs: []
invariants: []
after: []
assignee: "root"
refined: true
hitl: ${extraFrontmatter.includes('hitl: true') ? 'true' : 'false'}
risk: high
origin: "planned_issue"
admitted_at: "2027-01-01T00:00:00Z"
admitted_from_hash: "sha256:${'a'.repeat(64)}"
issue_repo: "${remote.split('/-/')[0].replace(/^https?:\/\/[^/]+\//, '')}"
---

# ${title}

## Description

${description}

## Requirements

- Online smoke acceptance.

## Verification

Verify: online smoke validates the real GitLab path.
`;
}

function writeTeaArtifacts(workdir, { story, sha }) {
  const runKey = `story-${story}`;
  const base = path.join(workdir, '_bmad-output/test-artifacts');
  const trace = path.join(base, 'trace');
  mkdirSync(trace, { recursive: true });
  const summary = {
    schema_version: '0.3.0',
    collection_status: 'COLLECTED',
    gate_status: 'PASS',
    gate_basis: 'priority_thresholds',
    source_sha: sha,
    runKey,
    target: { type: 'story', id: String(story) },
    blockers: [],
    gate_criteria: { p0_status: 'MET', p1_status: 'MET', overall_status: 'MET' },
    coverage: { requirements: 1, verified: 1, online_gitlab_verified: 1, pct: 100 },
  };
  const decision = {
    schema_version: '0.1.0',
    collection_status: 'COLLECTED',
    gate_status: 'PASS',
    gate_basis: 'priority_thresholds',
    source_sha: sha,
    runKey,
    target: { type: 'story', id: String(story) },
    blockers: [],
    p0_status: 'MET',
    p1_status: 'MET',
    overall_status: 'MET',
    gate_policy: { p0_required: 100, p1_target: 90, p1_minimum: 80, overall_minimum: 80 },
    critical_open: 0,
  };
  writeFileSync(
    path.join(trace, `e2e-trace-summary-${runKey}.json`),
    `${JSON.stringify(summary, null, 2)}\n`,
  );
  writeFileSync(
    path.join(trace, `gate-decision-${runKey}.json`),
    `${JSON.stringify(decision, null, 2)}\n`,
  );
  writeFileSync(
    path.join(trace, `traceability-matrix-${runKey}.md`),
    `---\nrunKey: "${runKey}"\ntargetType: story\ntargetId: "${story}"\n---\n\n# Traceability Matrix\n\nSource SHA: ${sha}\nRun: ${runKey}\n\n## Gate Decision: PASS\n`,
  );
  for (const [directory, name] of [
    ['test-design', `test-design-${runKey}.md`],
    ['automate', `automate-${runKey}.md`],
    ['test-review', `test-review-${runKey}.md`],
  ]) {
    const dir = path.join(base, directory);
    mkdirSync(dir, { recursive: true });
    const content =
      directory === 'test-design'
        ? '---\nworkflowStatus: completed\n---\n\n# Test Design\n\n**Status:** Approved\n'
        : directory === 'test-review'
          ? '# Test Review\n\n## Executive Summary\n\n**Recommendation**: Approve\n\n## Decision\n\n**Recommendation**: Approve\n'
          : '# Test Automation\n\nGenerated for online smoke story.\n';
    writeFileSync(path.join(dir, name), content);
  }
}

async function createProductIssue(ctx, { title, description, labels, milestoneId }) {
  const issue = await createIssue(
    ctx.issueProject,
    {
      title,
      description,
      labels: labels.join(','),
      ...(milestoneId ? { milestone_id: milestoneId } : {}),
    },
    { env: ctx.issueEnv },
  );
  return issue;
}

async function setupTokenIsolation(ctx, report) {
  const details = {};
  const issueRead = await glabApiAttempt(
    ctx,
    ctx.tokens.issue,
    `/projects/${ctx.issueProject.encodedPath}/issues/${ctx.issues.primary.iid}`,
  );
  const issueCodeAttempt = await glabApiAttempt(
    ctx,
    ctx.tokens.issue,
    `/projects/${ctx.codeProject.encodedPath}/merge_requests`,
  );
  const codeRead = await glabApiAttempt(
    ctx,
    ctx.tokens.code,
    `/projects/${ctx.codeProject.encodedPath}`,
  );
  const codeIssueAttempt = await glabApiAttempt(
    ctx,
    ctx.tokens.code,
    `/projects/${ctx.issueProject.encodedPath}/issues/${ctx.issues.primary.iid}`,
  );
  const syncApiAttempt = await glabApiAttempt(
    ctx,
    ctx.tokens.sync,
    `/projects/${ctx.issueProject.encodedPath}`,
  );
  details.issue_token_read_issue = issueRead.ok;
  details.issue_token_code_project_status = issueCodeAttempt.status;
  details.issue_token_code_project_denied =
    !issueCodeAttempt.ok && isAuthorizationDenial(issueCodeAttempt.status);
  details.code_token_read_code = codeRead.ok;
  details.code_token_issue_project_status = codeIssueAttempt.status;
  details.code_token_issue_project_denied =
    !codeIssueAttempt.ok && isAuthorizationDenial(codeIssueAttempt.status);
  details.sync_token_api_status = syncApiAttempt.status;
  details.sync_token_api_denied =
    !syncApiAttempt.ok && isAuthorizationDenial(syncApiAttempt.status);
  const syncProbeBranch = `smoke/sync-token-${ctx.suffix}`;
  const syncPush = await runGit(ctx, ['push', 'origin', `HEAD:refs/heads/${syncProbeBranch}`], {
    token: ctx.tokens.sync,
    allowFailure: true,
  });
  const syncBranch = await glabApiAttempt(
    ctx,
    ctx.tokens.code,
    `/projects/${ctx.codeProject.encodedPath}/repository/branches/${encodeURIComponent(syncProbeBranch)}`,
  );
  let syncProbeCleaned = true;
  if (syncPush.status === 0 || syncBranch.ok) {
    const deleted = await glabApiAttempt(
      ctx,
      ctx.tokens.code,
      `/projects/${ctx.codeProject.encodedPath}/repository/branches/${encodeURIComponent(syncProbeBranch)}`,
      { method: 'DELETE' },
    );
    syncProbeCleaned = deleted.ok || deleted.status === 404;
  }
  details.sync_token_push_status = syncPush.status;
  details.sync_token_push_ok = syncPush.status === 0 && syncBranch.ok;
  details.sync_token_probe_cleaned = syncProbeCleaned;
  const ok =
    issueRead.ok &&
    details.issue_token_code_project_denied &&
    codeRead.ok &&
    details.code_token_issue_project_denied &&
    details.sync_token_api_denied &&
    details.sync_token_push_ok &&
    details.sync_token_probe_cleaned;
  recordCheck(report, 'token-isolation', ok ? 'passed' : 'failed', details);
  if (!ok)
    throw new OnlineError(
      'token_isolation_failed',
      'minimal token isolation check failed',
      details,
    );
}

async function createBranchesAndCi(ctx, report) {
  const workdir = ctx.workdir;
  const ci = `stages:\n  - verify\n\nsmoke:success:\n  stage: verify\n  rules:\n    - if: '$CI_PIPELINE_SOURCE == "merge_request_event" && $CI_MERGE_REQUEST_SOURCE_BRANCH_NAME == "story/1.1"'\n    - if: '$CI_PIPELINE_SOURCE == "merge_request_event" && $CI_MERGE_REQUEST_SOURCE_BRANCH_NAME == "story/1.5"'\n    - if: '$CI_PIPELINE_SOURCE == "push" && $CI_COMMIT_BRANCH == "main"'\n    - if: '$CI_PIPELINE_SOURCE == "schedule"'\n    - if: '$CI_PIPELINE_SOURCE == "trigger"'\n    - if: '$CI_PIPELINE_SOURCE == "web"'\n  script:\n    - echo "SMOKE_SUCCESS"\n    - 'echo "PROTECTED_VAR_PRESENT=\${SMOKE_PROTECTED_VAR:+yes}" '\n    - 'echo "PUBLIC_VAR_PRESENT=\${SMOKE_PUBLIC_VAR:+yes}" '\n    - 'echo "PIPELINE_SOURCE=\${CI_PIPELINE_SOURCE}" '\n    - 'echo "EVENT_KIND=\${BMAD_GLAB_EVENT_KIND:-}" '\n    - 'echo "EVENT_ISSUE_IID=\${BMAD_GLAB_EVENT_ISSUE_IID:-}" '\n\nsmoke:unprotected-vars:\n  stage: verify\n  rules:\n    - if: '$CI_PIPELINE_SOURCE == "push" && $CI_COMMIT_BRANCH == "smoke/vars-unprotected"'\n  script:\n    - '${renderPresenceProbe('SMOKE_PROTECTED_VAR', 'UNPROTECTED_BRANCH_PROTECTED_VAR_PRESENT')}'\n    - '${renderPresenceProbe('SMOKE_PUBLIC_VAR', 'UNPROTECTED_BRANCH_PUBLIC_VAR_PRESENT')}'\n\nsmoke:fail:\n  stage: verify\n  rules:\n    - if: '$CI_PIPELINE_SOURCE == "merge_request_event" && $CI_MERGE_REQUEST_SOURCE_BRANCH_NAME == "story/1.6"'\n  script:\n    - echo "SMOKE_INTENTIONAL_FAILURE"\n    - exit 1\n\nsmoke:manual:\n  stage: verify\n  rules:\n    - if: '$CI_PIPELINE_SOURCE == "merge_request_event" && $CI_MERGE_REQUEST_SOURCE_BRANCH_NAME == "smoke/pending-ci"'\n  when: manual\n  allow_failure: false\n  script:\n    - echo "SMOKE_MANUAL"\n\nsmoke:pat-push:\n  stage: verify\n  rules:\n    - if: '$CI_PIPELINE_SOURCE == "push" && $CI_COMMIT_BRANCH == "smoke/pat-push"'\n  script:\n    - |\n      cat > /tmp/bmad-pat-askpass.sh <<'ASKPASS'\n      #!/bin/sh\n      case "$1" in\n        *Username*) printf '%s\\n' "oauth2" ;;\n        *Password*) printf '%s\\n' "$BMAD_GLAB_GIT_PASSWORD" ;;\n      esac\n      ASKPASS\n      chmod 700 /tmp/bmad-pat-askpass.sh\n      for key in $(env | cut -d= -f1 | grep '^GIT_CONFIG_'); do unset "$key"; done\n      echo "GIT_ENV_KEYS=$(env | cut -d= -f1 | grep -E '^GIT|^CI_JOB' | sort | tr '\\n' ',')"\n      node -e "fetch('https://'+process.env.CI_SERVER_HOST+'/api/v4/personal_access_tokens/self',{headers:{'PRIVATE-TOKEN':process.env.SMOKE_PUSH_TOKEN}}).then(async r=>console.log('PAT_SELF='+r.status+' '+((await r.json()).name||''))).catch(e=>console.log('PAT_SELF_ERROR='+e.message))"\n      test -n "$SMOKE_PUSH_TOKEN" || { echo "SMOKE_PUSH_TOKEN_MISSING"; exit 1; }\n      echo "SMOKE_PUSH_TOKEN_LEN=\${#SMOKE_PUSH_TOKEN}"\n      git config user.email bmad-online@example.invalid\n      git config user.name bmad-online\n      git checkout -B ci-pat-push-probe\n      echo pat-push-probe > .pat-push-probe\n      git add .pat-push-probe\n      git commit -m "test: project access token push probe"\n      env -u CI_JOB_TOKEN BMAD_GLAB_GIT_PASSWORD="$SMOKE_PUSH_TOKEN" GIT_ASKPASS=/tmp/bmad-pat-askpass.sh GIT_TERMINAL_PROMPT=0 git -c credential.helper= -c core.askPass=/tmp/bmad-pat-askpass.sh -c http.extraheader= push "https://oauth2@\${CI_SERVER_HOST}/\${CI_PROJECT_PATH}.git" HEAD:refs/heads/ci-pat-push-probe\n\nsmoke:job-token-push:\n  stage: verify\n  rules:\n    - if: '$CI_PIPELINE_SOURCE == "push" && $CI_COMMIT_BRANCH == "smoke/job-token-push"'\n  allow_failure: true\n  script:\n    - |\n      git config user.email bmad-online@example.invalid\n      git config user.name bmad-online\n      git checkout -B ci-job-token-probe\n      echo job-token-probe > .job-token-probe\n      git add .job-token-probe\n      git commit -m "test: ci job token push probe"\n      if git push origin HEAD:refs/heads/ci-job-token-probe; then\n        echo "CI_JOB_TOKEN_PUSH=accepted"\n      else\n        echo "CI_JOB_TOKEN_PUSH=rejected"\n      fi\n`;
  writeFileInWorkdir(workdir, '.gitlab-ci.yml', ci);
  const template = readFileSync(
    path.join(REPO_ROOT, 'skills/bmad-glab-autopilot/assets/glab-intake.toml'),
    'utf8',
  );
  writeFileInWorkdir(
    workdir,
    '_bmad/custom/glab-intake.toml',
    derivePolicy(template, { intakeMode: 'assist', consumeMode: 'assist' }),
  );
  writeFileInWorkdir(
    workdir,
    '_bmad/custom/glab-intake-auto.toml',
    derivePolicy(template, { intakeMode: 'assist', consumeMode: 'assist', autoMerge: true }),
  );
  writeFileInWorkdir(
    workdir,
    '_bmad/custom/glab-intake-auto-forbid.toml',
    derivePolicy(template, {
      intakeMode: 'assist',
      consumeMode: 'assist',
      autoMerge: true,
      extraForbid: ['smoke/primary.txt'],
    }),
  );
  writeFileInWorkdir(
    workdir,
    '_bmad/custom/glab-intake-materialize.toml',
    derivePolicy(template, { intakeMode: 'auto', consumeMode: 'auto', autoMerge: false }),
  );
  writeFileInWorkdir(
    workdir,
    '_bmad/custom/glab-intake-triage.toml',
    derivePolicy(template, { intakeMode: 'assist', consumeMode: 'assist', autoMerge: false }),
  );
  await runGit(
    ctx,
    [
      'add',
      '.gitlab-ci.yml',
      '.gitignore',
      '_bmad/config.toml',
      '_bmad/custom/ticketing-store-config.toml',
      'README.md',
      '_bmad-output/initiative-online',
    ],
    { token: ctx.tokens.code },
  );
  const commit = await runGit(ctx, ['commit', '-m', 'chore: initialize online smoke workspace'], {
    token: ctx.tokens.code,
  });
  const push = await runGit(ctx, ['push', 'origin', 'main'], {
    token: ctx.tokens.code,
    allowFailure: true,
  });
  if (push.status !== 0) {
    await runGit(ctx, ['push', 'origin', 'main'], { token: ctx.rootToken });
  }
  const mainHead = (
    await runGit(ctx, ['rev-parse', 'HEAD'], { token: ctx.tokens.code })
  ).stdout.trim();
  addResource(report, 'code_initial_commit', mainHead);
  return { ci, mainHead, commitDurationMs: commit.duration_ms };
}

async function waitForPipeline(
  ctx,
  project,
  sha,
  { expectedSource = '', timeoutMs = 180_000 } = {},
) {
  return waitFor(
    async () => {
      const pipelines = await listPipelines(project, sha, { env: ctx.codeEnv });
      const pipeline = (pipelines ?? []).find(
        (item) => !expectedSource || item.source === expectedSource,
      );
      if (!pipeline) return null;
      if (
        ['success', 'failed', 'canceled', 'cancelled', 'timed_out', 'skipped', 'manual'].includes(
          pipeline.status,
        )
      ) {
        return pipeline;
      }
      return null;
    },
    { timeoutMs, intervalMs: 2000, label: `pipeline on ${sha.slice(0, 8)}` },
  );
}

async function jobLog(ctx, project, jobId) {
  const logs = await glabApi(`/projects/${project.encodedPath}/jobs/${jobId}/trace`, {
    env: ctx.codeEnv,
    project,
    tokenKind: 'code',
    raw: true,
  });
  return sanitizeLogText(ctx, logs);
}

async function runPipelineStateChecks(ctx, report) {
  const mainPipeline = await waitForPipeline(ctx, ctx.codeProject, ctx.mainHead);
  const mainJobs = await listPipelineJobs(ctx.codeProject, mainPipeline.id, { env: ctx.codeEnv });
  const mainSuccess = mainJobs.find((job) => job.name === 'smoke:success');
  const mainLog = mainSuccess ? await jobLog(ctx, ctx.codeProject, mainSuccess.id) : '';
  const protectedPresent = jobOutputValue(mainLog, 'PROTECTED_VAR_PRESENT') === 'yes';
  const publicPresent = jobOutputValue(mainLog, 'PUBLIC_VAR_PRESENT') === 'yes';
  recordCheck(
    report,
    'pipeline-main-green',
    mainPipeline.status === 'success' && protectedPresent && publicPresent ? 'passed' : 'failed',
    {
      pipeline_id: mainPipeline.id,
      pipeline_status: mainPipeline.status,
      source: mainPipeline.source,
      protected_var_present: protectedPresent,
      public_var_present: publicPresent,
    },
  );

  await runGit(ctx, ['checkout', '-b', 'smoke/vars-unprotected'], {
    token: ctx.tokens.code,
  });
  writeFileInWorkdir(ctx.workdir, 'smoke/vars.txt', 'unprotected variables probe\n');
  await runGit(ctx, ['add', 'smoke/vars.txt'], { token: ctx.tokens.code });
  await runGit(ctx, ['commit', '-m', 'test: unprotected variable probe'], {
    token: ctx.tokens.code,
  });
  await runGit(ctx, ['push', 'origin', 'smoke/vars-unprotected'], { token: ctx.tokens.code });
  const varsSha = (
    await runGit(ctx, ['rev-parse', 'HEAD'], { token: ctx.tokens.code })
  ).stdout.trim();
  const varsPipeline = await waitForPipeline(ctx, ctx.codeProject, varsSha);
  const varsJobs = await listPipelineJobs(ctx.codeProject, varsPipeline.id, { env: ctx.codeEnv });
  const varsJob = varsJobs.find((job) => job.name === 'smoke:unprotected-vars');
  const varsLog = varsJob ? await jobLog(ctx, ctx.codeProject, varsJob.id) : '';
  const unprotectedProtectedValue = jobOutputValue(
    varsLog,
    'UNPROTECTED_BRANCH_PROTECTED_VAR_PRESENT',
  );
  const unprotectedPublicValue = jobOutputValue(varsLog, 'UNPROTECTED_BRANCH_PUBLIC_VAR_PRESENT');
  const unprotectedVarsPassed =
    varsPipeline.status === 'success' &&
    unprotectedProtectedValue === 'no' &&
    unprotectedPublicValue === 'yes';
  recordCheck(report, 'pipeline-protected-variables', unprotectedVarsPassed ? 'passed' : 'failed', {
    pipeline_id: varsPipeline.id,
    pipeline_status: varsPipeline.status,
    protected_var_present: unprotectedProtectedValue === 'yes',
    public_var_present: unprotectedPublicValue === 'yes',
  });
  await runGit(ctx, ['checkout', 'main'], { token: ctx.tokens.code });
  return { mainPipeline, varsPipeline, vars: varsSha };
}

async function createBranchFromMain(ctx, branch, file, content) {
  await runGit(ctx, ['checkout', 'main'], { token: ctx.tokens.code });
  await runGit(ctx, ['checkout', '-b', branch], { token: ctx.tokens.code });
  writeFileInWorkdir(ctx.workdir, file, content);
  await runGit(ctx, ['add', file], { token: ctx.tokens.code });
  await runGit(ctx, ['commit', '-m', `test: seed ${branch}`], { token: ctx.tokens.code });
  return (await runGit(ctx, ['rev-parse', 'HEAD'], { token: ctx.tokens.code })).stdout.trim();
}

async function createMergeRequestRetry(ctx, payload, options = {}, attempts = 5) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await createMergeRequest(ctx.codeProject, payload, options);
    } catch (error) {
      lastError = error;
      if (
        attempt < attempts &&
        /source_branch.*does not exist|does not exist/i.test(String(error.message))
      ) {
        await sleep(2000);
        continue;
      }
      throw error;
    }
  }
  throw lastError;
}

async function waitForGreenMr(ctx, mrIid, timeoutMs = 180_000) {
  return waitFor(
    async () => {
      const mr = await getMergeRequest(ctx.codeProject, mrIid, { env: ctx.codeEnv });
      if (
        mr?.head_pipeline?.status === 'success' &&
        (!mr.detailed_merge_status || mr.detailed_merge_status === 'mergeable')
      ) {
        return mr;
      }
      return null;
    },
    { timeoutMs, intervalMs: 3000, label: `MR !${mrIid} green` },
  );
}

async function runMrAndSyncChecks(ctx, report) {
  // Primary cross-project MR opened through the real product CLI.
  await runGit(ctx, ['checkout', '-b', 'story/1.1'], { token: ctx.tokens.code });
  writeFileInWorkdir(ctx.workdir, 'smoke/primary.txt', 'online primary story\n');
  await runGit(ctx, ['add', 'smoke/primary.txt'], { token: ctx.tokens.code });
  await runGit(ctx, ['commit', '-m', 'feat: primary online smoke story'], {
    token: ctx.tokens.code,
  });
  const primaryHead = (
    await runGit(ctx, ['rev-parse', 'HEAD'], { token: ctx.tokens.code })
  ).stdout.trim();
  writeTeaArtifacts(ctx.workdir, { story: '1.1', sha: primaryHead });
  const openMr = await runProductScript(
    ctx,
    SCRIPT_PATHS.openMr,
    ['--project-root', ctx.workdir, '--ticket', '1.1'],
    {
      env: productEnv(ctx, {
        extra: {
          GITLAB_CI: 'true',
          CI_SERVER_URL: `https://${ctx.host}`,
        },
      }),
      timeoutMs: 180_000,
    },
  );
  const mr = openMr.json.mr;
  addResource(report, 'primary_mr', {
    iid: mr.iid,
    url: mr.web_url,
    sha: mr.sha,
    closing_reference: openMr.json.closing_reference,
  });
  const updated = await updateMergeRequest(
    ctx.codeProject,
    mr.iid,
    {
      title: '[Story 1.1] Online primary MR (updated)',
      description: `${openMr.json.closing_reference}\n\nUpdated by real online smoke.`,
    },
    { env: ctx.codeEnv },
  );
  const observed = await getMergeRequest(ctx.codeProject, mr.iid, { env: ctx.codeEnv });
  recordCheck(
    report,
    'cross-project-mr',
    openMr.json.closing_reference === `Closes ${ctx.issuePath}#${ctx.issues.primary.iid}` &&
      updated.title.includes('updated') &&
      observed.sha === primaryHead
      ? 'passed'
      : 'failed',
    {
      mr_iid: mr.iid,
      head_sha: observed.sha,
      closing_reference: openMr.json.closing_reference,
      updated_title: observed.title,
    },
  );
  await waitForGreenMr(ctx, mr.iid);

  // Leave the story branch so mr-check compares the supplied SHA with the real MR head.
  await runGit(ctx, ['checkout', ctx.defaultBranch], { token: ctx.tokens.code });
  const wrongHead = await runProductScript(
    ctx,
    SCRIPT_PATHS.mrCheck,
    ['--project-root', ctx.workdir, '--mr', String(mr.iid), '--assert-head', '0'.repeat(40)],
    { env: productEnv(ctx), allowFailure: true },
  );
  recordCheck(
    report,
    'mr-head-assertion',
    wrongHead.status !== 0 && wrongHead.json?.error === 'mr_head_mismatch' ? 'passed' : 'failed',
    {
      wrong_head_exit: wrongHead.status,
      error: wrongHead.json?.error ?? null,
    },
  );

  // Merge SHA guard: wrong SHA must be rejected and leave the MR open.
  const wrongMerge = await glabApiAttempt(
    ctx,
    ctx.tokens.code,
    `/projects/${ctx.codeProject.encodedPath}/merge_requests/${mr.iid}/merge`,
    {
      method: 'PUT',
      data: { sha: '0'.repeat(40) },
    },
  );
  const afterWrongMerge = await getMergeRequest(ctx.codeProject, mr.iid, { env: ctx.codeEnv });
  recordCheck(
    report,
    'merge-sha-guard',
    !wrongMerge.ok &&
      isShaMismatchRejection(wrongMerge.status) &&
      afterWrongMerge.state === 'opened'
      ? 'passed'
      : 'failed',
    {
      http_status: wrongMerge.status,
      mr_state_after: afterWrongMerge.state,
      expected_head: primaryHead,
    },
  );

  // Merge guard family: path guard via real MR changes, trusted author, CI and head.
  const realMr = await getMergeRequest(ctx.codeProject, mr.iid, { env: ctx.codeEnv });
  const realCi = await checkMergeRequestCi(ctx.codeProject, mr.iid, { env: ctx.codeEnv });
  const realPaths = await getMergeRequestChanges(ctx.codeProject, mr.iid, { env: ctx.codeEnv });
  const realAuthor = await getAuthorRole(ctx.codeProject, realMr.author?.id ?? 0, {
    tokenKind: 'code',
    env: ctx.codeEnv,
  });
  const autoPolicy = loadPolicy(path.join(ctx.workdir, '_bmad/custom/glab-intake-auto.toml'));
  const greenGuards = await evaluateAutoMergeGuards({
    mr: realMr,
    defaultBranch: ctx.codeProjectInfo.default_branch,
    expectedHead: primaryHead,
    ci: realCi,
    policy: autoPolicy,
    changedPaths: realPaths,
    authorRole: realAuthor.role,
    sameCodeProject: true,
    expectedBranch: 'story/1.1',
  });
  const wrongHeadGuards = await evaluateAutoMergeGuards({
    mr: realMr,
    defaultBranch: ctx.codeProjectInfo.default_branch,
    expectedHead: '0'.repeat(40),
    ci: realCi,
    policy: autoPolicy,
    changedPaths: realPaths,
    authorRole: realAuthor.role,
    sameCodeProject: true,
    expectedBranch: 'story/1.1',
  });
  const forbidPolicy = loadPolicy(
    path.join(ctx.workdir, '_bmad/custom/glab-intake-auto-forbid.toml'),
  );
  const pathGuards = await evaluateAutoMergeGuards({
    mr: realMr,
    defaultBranch: ctx.codeProjectInfo.default_branch,
    expectedHead: primaryHead,
    ci: realCi,
    policy: forbidPolicy,
    changedPaths: realPaths,
    authorRole: realAuthor.role,
    sameCodeProject: true,
    expectedBranch: 'story/1.1',
  });
  recordCheck(
    report,
    'autopilot-guard-matrix',
    greenGuards.ok &&
      wrongHeadGuards.errors.includes('mr_head_changed') &&
      pathGuards.errors.some((item) => item.startsWith('path_guard:'))
      ? 'passed'
      : 'failed',
    {
      green_ok: greenGuards.ok,
      author_role: realAuthor.role,
      changed_paths: realPaths,
      wrong_head_errors: wrongHeadGuards.errors,
      path_errors: pathGuards.errors,
    },
  );

  // Create untrusted developer-authored MR and a failed-CI MR for real guards.
  const devBranch = 'story/1.5';
  const devHead = await createBranchFromMain(
    ctx,
    devBranch,
    'smoke/developer.txt',
    'developer author\n',
  );
  await runGit(ctx, ['push', '-o', 'ci.skip', 'origin', devBranch], { token: ctx.tokens.dev });
  await updateIssue(
    ctx.issueProject,
    ctx.issues.developer.iid,
    { labels: statusLabelMutation(['story', 'backlog', 'risk:high'], 'review').labels.join(',') },
    { env: ctx.issueEnv },
  );
  const devMr = await glabApiAs(
    ctx,
    ctx.tokens.dev,
    `/projects/${ctx.codeProject.encodedPath}/merge_requests`,
    {
      method: 'POST',
      data: {
        source_branch: devBranch,
        target_branch: ctx.defaultBranch,
        title: '[Story 1.5] Developer-authored MR',
        description: `Closes ${ctx.issuePath}#${ctx.issues.developer.iid}`,
      },
    },
  );
  await waitForGreenMr(ctx, devMr.iid);
  const devGuardRun = await runProductScript(
    ctx,
    SCRIPT_PATHS.autopilot,
    [
      'consume',
      '--project-root',
      ctx.workdir,
      '--policy',
      path.join(ctx.workdir, '_bmad/custom/glab-intake-auto.toml'),
      '--issue',
      String(ctx.issues.developer.iid),
    ],
    { env: productEnv(ctx), allowFailure: true, timeoutMs: 180_000 },
  );
  const devMrAfter = await getMergeRequest(ctx.codeProject, devMr.iid, { env: ctx.codeEnv });
  const devReasons = devGuardRun.json?.runs?.[0]?.reasons ?? [];
  recordCheck(
    report,
    'autopilot-trusted-author-guard',
    devGuardRun.json?.runs?.[0]?.status === 'blocked' &&
      devReasons.includes('author_not_trusted') &&
      devMrAfter.state === 'opened'
      ? 'passed'
      : 'failed',
    {
      mr_iid: devMr.iid,
      author_id: devMr.author?.id ?? null,
      reasons: devReasons,
      mr_state: devMrAfter.state,
    },
  );
  addResource(report, 'developer_mr', {
    iid: devMr.iid,
    state: devMrAfter.state,
    branch: devBranch,
    head: devHead,
  });

  const failedBranch = 'story/1.6';
  const failedHead = await createBranchFromMain(
    ctx,
    failedBranch,
    'smoke/failed.txt',
    'failed ci\n',
  );
  await runGit(ctx, ['push', '-o', 'ci.skip', 'origin', failedBranch], { token: ctx.tokens.code });
  await updateIssue(
    ctx.issueProject,
    ctx.issues.failed.iid,
    { labels: statusLabelMutation(['story', 'backlog', 'risk:high'], 'review').labels.join(',') },
    { env: ctx.issueEnv },
  );
  const failedMr = await createMergeRequestRetry(
    ctx,
    {
      source_branch: failedBranch,
      target_branch: ctx.defaultBranch,
      title: '[Story 1.6] Failed CI MR',
      description: `Closes ${ctx.issuePath}#${ctx.issues.failed.iid}`,
    },
    { env: ctx.codeEnv },
  );
  const failedPipeline = await waitFor(
    async () => {
      const item = await getMergeRequest(ctx.codeProject, failedMr.iid, { env: ctx.codeEnv });
      return item?.head_pipeline?.status === 'failed' ? item : null;
    },
    { timeoutMs: 180_000, intervalMs: 3000, label: 'failed MR pipeline' },
  );
  const failedCi = await checkMergeRequestCi(ctx.codeProject, failedMr.iid, { env: ctx.codeEnv });
  const failedGuard = await evaluateAutoMergeGuards({
    mr: failedPipeline,
    defaultBranch: ctx.codeProjectInfo.default_branch,
    expectedHead: failedHead,
    ci: failedCi,
    policy: autoPolicy,
    changedPaths: await getMergeRequestChanges(ctx.codeProject, failedMr.iid, { env: ctx.codeEnv }),
    authorRole: realAuthor.role,
    sameCodeProject: true,
    expectedBranch: 'story/1.6',
  });
  recordCheck(
    report,
    'pipeline-state-failed',
    failedCi.state === 'failed' && failedGuard.errors.includes('ci_not_green:failed')
      ? 'passed'
      : 'failed',
    {
      mr_iid: failedMr.iid,
      pipeline_id: failedPipeline.head_pipeline?.id ?? null,
      state: failedCi.state,
      guard_errors: failedGuard.errors,
    },
  );
  addResource(report, 'failed_mr', {
    iid: failedMr.iid,
    state: failedPipeline.state,
    pipeline_id: failedPipeline.head_pipeline?.id ?? null,
  });

  // Pending and no-pipeline MRs.
  await runGit(ctx, ['checkout', 'main'], { token: ctx.tokens.code });
  await runGit(ctx, ['checkout', '-b', 'smoke/pending-ci'], { token: ctx.tokens.code });
  writeFileInWorkdir(ctx.workdir, 'smoke/pending.txt', 'pending ci\n');
  await runGit(ctx, ['add', 'smoke/pending.txt'], { token: ctx.tokens.code });
  await runGit(ctx, ['commit', '-m', 'test: pending CI probe'], { token: ctx.tokens.code });
  await runGit(ctx, ['push', '-o', 'ci.skip', 'origin', 'smoke/pending-ci'], {
    token: ctx.tokens.code,
  });
  const pendingMr = await createMergeRequestRetry(
    ctx,
    {
      source_branch: 'smoke/pending-ci',
      target_branch: ctx.defaultBranch,
      title: '[Smoke] Pending CI',
      description: 'Manual job keeps this MR pending.',
    },
    { env: ctx.codeEnv },
  );
  const pendingState = await waitFor(
    async () => {
      const item = await getMergeRequest(ctx.codeProject, pendingMr.iid, { env: ctx.codeEnv });
      if (!item?.head_pipeline) return null;
      const reportState = await checkMergeRequestCi(ctx.codeProject, pendingMr.iid, {
        env: ctx.codeEnv,
      });
      return reportState.state === 'pending' ? reportState : null;
    },
    { timeoutMs: 180_000, intervalMs: 3000, label: 'pending MR pipeline' },
  );
  const timedOut = await checkMergeRequestCi(ctx.codeProject, pendingMr.iid, {
    env: ctx.codeEnv,
    waitSeconds: 2,
    pollMs: 1000,
  });
  recordCheck(
    report,
    'pipeline-state-pending-timeout',
    pendingState.state === 'pending' && timedOut.state === 'timeout' ? 'passed' : 'failed',
    {
      mr_iid: pendingMr.iid,
      pipeline_id: pendingState.pipeline_id,
      pending_state: pendingState.state,
      wait_state: timedOut.state,
    },
  );
  addResource(report, 'pending_mr', { iid: pendingMr.iid, pipeline_id: pendingState.pipeline_id });

  await runGit(ctx, ['checkout', 'main'], { token: ctx.tokens.code });
  await runGit(ctx, ['checkout', '-b', 'smoke/no-ci'], { token: ctx.tokens.code });
  await runGit(ctx, ['rm', '.gitlab-ci.yml'], { token: ctx.tokens.code });
  writeFileInWorkdir(ctx.workdir, 'smoke/no-ci.txt', 'no ci\n');
  await runGit(ctx, ['add', 'smoke/no-ci.txt'], { token: ctx.tokens.code });
  await runGit(ctx, ['commit', '-m', 'test: no pipeline probe'], { token: ctx.tokens.code });
  await runGit(ctx, ['push', '-o', 'ci.skip', 'origin', 'smoke/no-ci'], { token: ctx.tokens.code });
  const noCiMr = await createMergeRequestRetry(
    ctx,
    {
      source_branch: 'smoke/no-ci',
      target_branch: ctx.defaultBranch,
      title: '[Smoke] No CI',
      description: 'No pipeline expected.',
    },
    { env: ctx.codeEnv },
  );
  const noChecks = await waitFor(
    async () => {
      const result = await checkMergeRequestCi(ctx.codeProject, noCiMr.iid, { env: ctx.codeEnv });
      return result.state === 'no-checks' ? result : null;
    },
    { timeoutMs: 60_000, intervalMs: 3000, label: 'no-checks MR' },
  );
  recordCheck(
    report,
    'pipeline-state-no-checks',
    noChecks.state === 'no-checks' ? 'passed' : 'failed',
    {
      mr_iid: noCiMr.iid,
      state: noChecks.state,
      reason: noChecks.reason ?? null,
    },
  );
  addResource(report, 'no_checks_mr', { iid: noCiMr.iid, state: noChecks.state });
  await runGit(ctx, ['checkout', 'main'], { token: ctx.tokens.code });

  // CI push probes on real branches.
  await runGit(ctx, ['checkout', '-b', 'smoke/pat-push'], { token: ctx.tokens.code });
  writeFileInWorkdir(ctx.workdir, 'smoke/pat-push.txt', 'pat push probe\n');
  await runGit(ctx, ['add', 'smoke/pat-push.txt'], { token: ctx.tokens.code });
  await runGit(ctx, ['commit', '-m', 'test: pat push probe'], { token: ctx.tokens.code });
  await runGit(ctx, ['push', 'origin', 'smoke/pat-push'], { token: ctx.tokens.code });
  const patHead = (
    await runGit(ctx, ['rev-parse', 'HEAD'], { token: ctx.tokens.code })
  ).stdout.trim();
  const patPipeline = await waitForPipeline(ctx, ctx.codeProject, patHead);
  const patBranch = await glabApiAttempt(
    ctx,
    ctx.tokens.code,
    `/projects/${ctx.codeProject.encodedPath}/repository/branches/ci-pat-push-probe`,
  );
  const patJobs = await listPipelineJobs(ctx.codeProject, patPipeline.id, { env: ctx.codeEnv });
  const patJob = patJobs.find((job) => job.name === 'smoke:pat-push') ?? patJobs[0];
  const patLog = patJob ? await jobLog(ctx, ctx.codeProject, patJob.id) : '';
  const patTokenLength = Number(jobOutputValue(patLog, 'SMOKE_PUSH_TOKEN_LEN') ?? -1);
  recordCheck(
    report,
    'runner-project-access-token-push',
    patPipeline.status === 'success' && patBranch.ok ? 'passed' : 'failed',
    {
      pipeline_id: patPipeline.id,
      pipeline_status: patPipeline.status,
      pushed_branch_present: patBranch.ok,
      token_length_in_job: patTokenLength,
      ...(patPipeline.status === 'success' ? {} : { failure_tail: patLog.slice(-600) }),
    },
  );
  await runGit(ctx, ['checkout', 'main'], { token: ctx.tokens.code });
  await runGit(ctx, ['checkout', '-b', 'smoke/job-token-push'], { token: ctx.tokens.code });
  writeFileInWorkdir(ctx.workdir, 'smoke/job-token-push.txt', 'job token push probe\n');
  await runGit(ctx, ['add', 'smoke/job-token-push.txt'], { token: ctx.tokens.code });
  await runGit(ctx, ['commit', '-m', 'test: job token push probe'], { token: ctx.tokens.code });
  await runGit(ctx, ['push', 'origin', 'smoke/job-token-push'], { token: ctx.tokens.code });
  const jobHead = (
    await runGit(ctx, ['rev-parse', 'HEAD'], { token: ctx.tokens.code })
  ).stdout.trim();
  const jobPipeline = await waitForPipeline(ctx, ctx.codeProject, jobHead);
  const jobBranch = await glabApiAttempt(
    ctx,
    ctx.tokens.code,
    `/projects/${ctx.codeProject.encodedPath}/repository/branches/ci-job-token-probe`,
  );
  const jobJobs = await listPipelineJobs(ctx.codeProject, jobPipeline.id, { env: ctx.codeEnv });
  const jobProbe = jobJobs.find((job) => job.name === 'smoke:job-token-push') ?? jobJobs[0];
  const jobProbeLog = jobProbe ? await jobLog(ctx, ctx.codeProject, jobProbe.id) : '';
  const jobProbeValue = jobOutputValue(jobProbeLog, 'CI_JOB_TOKEN_PUSH');
  const acceptedMarker = jobProbeValue === 'accepted';
  const rejectedMarker = jobProbeValue === 'rejected';
  if (acceptedMarker && jobBranch.ok) {
    recordCheck(report, 'runner-ci-job-token-push', 'passed', {
      pipeline_id: jobPipeline.id,
      pipeline_status: jobPipeline.status,
      pushed_branch_present: true,
    });
  } else if (rejectedMarker && !jobBranch.ok) {
    recordLimitation(
      report,
      'runner-ci-job-token-push',
      'gitlab_policy_rejected_ci_job_token_push',
      {
        pipeline_id: jobPipeline.id,
        pipeline_status: jobPipeline.status,
        pushed_branch_present: false,
      },
    );
  } else {
    recordCheck(report, 'runner-ci-job-token-push', 'failed', {
      reason: 'ci_job_token_probe_ambiguous',
      pipeline_id: jobPipeline.id,
      pipeline_status: jobPipeline.status,
      pushed_branch_present: jobBranch.ok,
      accepted_marker: acceptedMarker,
      rejected_marker: rejectedMarker,
    });
  }
  await runGit(ctx, ['checkout', 'main'], { token: ctx.tokens.code });

  // Auto-merge primary MR: first with a real forbidden path, then with safe policy.
  const forbidRun = await runProductScript(
    ctx,
    SCRIPT_PATHS.autopilot,
    [
      'consume',
      '--project-root',
      ctx.workdir,
      '--policy',
      path.join(ctx.workdir, '_bmad/custom/glab-intake-auto-forbid.toml'),
      '--issue',
      String(ctx.issues.primary.iid),
    ],
    { env: productEnv(ctx), allowFailure: true, timeoutMs: 180_000 },
  );
  const afterForbidMr = await getMergeRequest(ctx.codeProject, mr.iid, { env: ctx.codeEnv });
  const forbidReasons = forbidRun.json?.runs?.[0]?.reasons ?? [];
  const forbidIssue = await getIssue(ctx.issueProject, ctx.issues.primary.iid, {
    env: ctx.issueEnv,
  });
  const forbidNotes = await listIssueNotes(ctx.issueProject, ctx.issues.primary.iid, {
    env: ctx.issueEnv,
  });
  recordCheck(
    report,
    'autopilot-path-guard',
    forbidRun.json?.runs?.[0]?.status === 'blocked' &&
      forbidReasons.some((item) => item.startsWith('path_guard:')) &&
      afterForbidMr.state === 'opened'
      ? 'passed'
      : 'failed',
    {
      exit: forbidRun.status,
      error: forbidRun.json?.error ?? null,
      message: forbidRun.json?.message ?? null,
      run_status: forbidRun.json?.runs?.[0]?.status ?? null,
      runs: forbidRun.json?.runs ?? [],
      issue_labels_after: forbidIssue.labels ?? [],
      note_markers: forbidNotes.map((note) => String(note.body ?? '').slice(0, 180)),
      reasons: forbidReasons,
      mr_state: afterForbidMr.state,
    },
  );
  const autoRun = await runProductScript(
    ctx,
    SCRIPT_PATHS.autopilot,
    [
      'consume',
      '--project-root',
      ctx.workdir,
      '--policy',
      path.join(ctx.workdir, '_bmad/custom/glab-intake-auto.toml'),
      '--issue',
      String(ctx.issues.primary.iid),
    ],
    { env: productEnv(ctx), allowFailure: true, timeoutMs: 180_000 },
  );
  const mergedMr = await getMergeRequest(ctx.codeProject, mr.iid, { env: ctx.codeEnv });
  const closedIssue = await getIssue(ctx.issueProject, ctx.issues.primary.iid, {
    env: ctx.issueEnv,
  });
  const proof = await verifyMergedMrProof({
    codeProject: ctx.codeProject,
    issueProject: ctx.issueProject,
    issueIid: ctx.issues.primary.iid,
    issue: closedIssue,
    env: productEnv(ctx),
  });
  recordCheck(
    report,
    'autopilot-auto-merge-and-proof',
    autoRun.json?.runs?.[0]?.status === 'done' &&
      mergedMr.state === 'merged' &&
      closedIssue.state === 'closed' &&
      proof.verified
      ? 'passed'
      : 'failed',
    {
      consume_status: autoRun.json?.runs?.[0]?.status ?? null,
      mr_state: mergedMr.state,
      merge_commit_sha: mergedMr.merge_commit_sha ?? null,
      issue_state: closedIssue.state,
      proof,
    },
  );
  // Freshness negative: keep the real merged MR but inject an old close time for the guard.
  const staleProof = await verifyMergedMrProof({
    codeProject: ctx.codeProject,
    issueProject: ctx.issueProject,
    issueIid: ctx.issues.primary.iid,
    issue: {
      ...closedIssue,
      closed_at: new Date(Date.parse(mergedMr.merged_at) - 10 * 60_000).toISOString(),
    },
    env: productEnv(ctx),
  });
  recordCheck(
    report,
    'merged-proof-close-freshness',
    staleProof.verified === false ? 'passed' : 'failed',
    {
      stale_proof: staleProof,
      real_merged_at: mergedMr.merged_at ?? null,
    },
  );
  addResource(report, 'primary_mr_merged', {
    iid: mr.iid,
    state: mergedMr.state,
    merged_at: mergedMr.merged_at ?? null,
    merge_commit_sha: mergedMr.merge_commit_sha ?? null,
  });
  addResource(report, 'primary_issue_closed', {
    iid: closedIssue.iid,
    state: closedIssue.state,
    closed_at: closedIssue.closed_at ?? null,
  });
  return { mr, primaryHead, proof };
}

async function runSyncChecks(ctx, report) {
  // Switch the local temp checkout to main and refresh from the merged remote.
  await runGit(ctx, ['checkout', 'main'], { token: ctx.tokens.code });
  await runGit(ctx, ['fetch', 'origin', 'main'], { token: ctx.tokens.code });
  const sync = await runProductScript(
    ctx,
    SCRIPT_PATHS.sync,
    ['--project-root', ctx.workdir, '--container', 'initiative-online', '--dry-run'],
    { env: productEnv(ctx), timeoutMs: 180_000 },
  );
  const mirroredDone = (sync.json?.planned ?? []).some(
    (item) =>
      item.issue === ctx.issues.primary.iid &&
      item.tracker_status === 'done' &&
      item.proof?.verified,
  );
  const needsDecision = (sync.json?.decisions ?? []).some(
    (item) => item.issue === ctx.issues.closedNoMr.iid && item.reason === 'needs_decision',
  );
  recordCheck(
    report,
    'story-sync-proof-and-decision',
    mirroredDone && needsDecision ? 'passed' : 'failed',
    {
      mirrored_done: mirroredDone,
      needs_decision: needsDecision,
      decisions: sync.json?.decisions ?? [],
    },
  );
  // Real mirror with --dry-run off, then verify local ticket leaf contains done.
  const primaryTicketRel =
    '_bmad-output/initiative-online/tickets/epic-online/tickets/story-primary.md';
  const primaryTicketPath = path.join(ctx.workdir, primaryTicketRel);
  const preMirrorTicket = readFileSync(primaryTicketPath, 'utf8');
  writeFileSync(
    primaryTicketPath,
    preMirrorTicket.replace(/^tracker_status:.*$/m, 'tracker_status: in-progress'),
  );
  const mirrored = await runProductScript(
    ctx,
    SCRIPT_PATHS.sync,
    ['--project-root', ctx.workdir, '--container', 'initiative-online', '--no-cleanup'],
    { env: productEnv(ctx), timeoutMs: 180_000 },
  );
  const localTicket = readFileSync(primaryTicketPath, 'utf8');
  recordCheck(
    report,
    'story-sync-mirror',
    mirrored.json?.ok === true &&
      (mirrored.json?.changed_files ?? []).includes(primaryTicketRel) &&
      localTicket.includes('tracker_status: done')
      ? 'passed'
      : 'failed',
    {
      mirror_changed_files: mirrored.json?.changed_files ?? [],
    },
  );

  const stateFile = path.join(ctx.workdir, '_bmad-output/.bmad-glab/content-state.json');
  const body = await runProductScript(
    ctx,
    SCRIPT_PATHS.syncContent,
    ['--project-root', ctx.workdir, '--ticket', '1.3', '--state-file', stateFile],
    { env: productEnv(ctx), allowFailure: true },
  );
  const initialStatus = body.json?.items?.find((item) => item.ref === '1.3')?.status;
  recordCheck(report, 'content-sync-baseline', initialStatus === 'noop' ? 'passed' : 'failed', {
    sync_status: initialStatus,
  });
  // Modify local body then sync to real issue.
  const storyPath = path.join(
    ctx.workdir,
    '_bmad-output/initiative-online/tickets/epic-online/tickets/story-content.md',
  );
  const original = readFileSync(storyPath, 'utf8');
  writeFileSync(storyPath, `${original.trimEnd()}\n\n- content sync local update\n`);
  const update = await runProductScript(
    ctx,
    SCRIPT_PATHS.syncContent,
    ['--project-root', ctx.workdir, '--ticket', '1.3', '--state-file', stateFile],
    { env: productEnv(ctx) },
  );
  const remoteAfter = await getIssue(ctx.issueProject, ctx.issues.content.iid, {
    env: ctx.issueEnv,
  });
  const updateApplied =
    update.json?.items?.some((item) => item.ref === '1.3' && item.status === 'update') &&
    String(remoteAfter.description ?? '').includes('content sync local update');
  recordCheck(report, 'content-sync-update', updateApplied ? 'passed' : 'failed', {
    issue_iid: ctx.issues.content.iid,
    description_updated: updateApplied,
  });
  // Remote edit conflict.
  await updateIssue(
    ctx.issueProject,
    ctx.issues.content.iid,
    { description: `${remoteAfter.description}\n\nremote-only edit\n` },
    { env: ctx.issueEnv },
  );
  const conflict = await runProductScript(
    ctx,
    SCRIPT_PATHS.syncContent,
    ['--project-root', ctx.workdir, '--ticket', '1.3', '--dry-run', '--state-file', stateFile],
    { env: productEnv(ctx), allowFailure: true },
  );
  const conflictReason = conflict.json?.items?.find((item) => item.ref === '1.3')?.reason;
  recordCheck(
    report,
    'content-sync-conflict',
    conflictReason === 'remote_edited' || conflictReason === 'both_changed' ? 'passed' : 'failed',
    { reason: conflictReason },
  );
  writeFileSync(storyPath, original);
}

async function runAutopilotChecks(ctx, report) {
  const assistPolicy = path.join(ctx.workdir, '_bmad/custom/glab-intake.toml');
  const materializePolicy = path.join(ctx.workdir, '_bmad/custom/glab-intake-materialize.toml');
  // Real trusted/untrusted commands and lease markers on the lease issue.
  const leaseId = `online-lease-${Date.now()}`;
  await addIssueNoteAs(
    ctx,
    ctx.rootToken,
    ctx.issueProject,
    ctx.issues.lease.iid,
    `<!-- bmad-glab:lease id=${leaseId} actor=bmad-online expires=${new Date(Date.now() + 600_000).toISOString()} -->`,
  );
  const busyPlan = await runProductScript(
    ctx,
    SCRIPT_PATHS.autopilot,
    [
      'plan',
      '--project-root',
      ctx.workdir,
      '--policy',
      assistPolicy,
      '--issue',
      String(ctx.issues.lease.iid),
    ],
    { env: productEnv(ctx) },
  );
  const busy = (busyPlan.json?.actions ?? []).find(
    (item) => item.issue_iid === ctx.issues.lease.iid,
  );
  await addIssueNoteAs(
    ctx,
    ctx.rootToken,
    ctx.issueProject,
    ctx.issues.lease.iid,
    `<!-- bmad-glab:lease-ended id=${leaseId} outcome=done -->`,
  );
  const releasedPlan = await runProductScript(
    ctx,
    SCRIPT_PATHS.autopilot,
    [
      'plan',
      '--project-root',
      ctx.workdir,
      '--policy',
      assistPolicy,
      '--issue',
      String(ctx.issues.lease.iid),
    ],
    { env: productEnv(ctx) },
  );
  const released = (releasedPlan.json?.actions ?? []).find(
    (item) => item.issue_iid === ctx.issues.lease.iid,
  );
  recordCheck(
    report,
    'autopilot-lease',
    busy?.action === 'busy' && released?.action === 'ready' ? 'passed' : 'failed',
    {
      issue_iid: ctx.issues.lease.iid,
      busy_action: busy?.action ?? null,
      released_action: released?.action ?? null,
    },
  );

  // Assist mode skips without a trusted /bmad run, developer commands do not authorize, root does.
  const noRunConsume = await runProductScript(
    ctx,
    SCRIPT_PATHS.autopilot,
    [
      'consume',
      '--project-root',
      ctx.workdir,
      '--policy',
      assistPolicy,
      '--issue',
      String(ctx.issues.lease.iid),
      '--codex-bin',
      ctx.stubCodex,
    ],
    { env: productEnv(ctx), allowFailure: true },
  );
  await addIssueNoteAs(ctx, ctx.tokens.dev, ctx.issueProject, ctx.issues.lease.iid, '/bmad run');
  const untrustedPlan = await runProductScript(
    ctx,
    SCRIPT_PATHS.autopilot,
    [
      'plan',
      '--project-root',
      ctx.workdir,
      '--policy',
      assistPolicy,
      '--issue',
      String(ctx.issues.lease.iid),
    ],
    { env: productEnv(ctx) },
  );
  const untrustedReady = (untrustedPlan.json?.actions ?? []).find(
    (item) => item.issue_iid === ctx.issues.lease.iid,
  );
  await addIssueNoteAs(ctx, ctx.rootToken, ctx.issueProject, ctx.issues.lease.iid, '/bmad run');
  const trustedPlan = await runProductScript(
    ctx,
    SCRIPT_PATHS.autopilot,
    [
      'plan',
      '--project-root',
      ctx.workdir,
      '--policy',
      assistPolicy,
      '--issue',
      String(ctx.issues.lease.iid),
    ],
    { env: productEnv(ctx) },
  );
  const trustedReady = (trustedPlan.json?.actions ?? []).find(
    (item) => item.issue_iid === ctx.issues.lease.iid,
  );
  await addIssueNoteAs(ctx, ctx.rootToken, ctx.issueProject, ctx.issues.lease.iid, '/bmad pause');
  const pausePlan = await runProductScript(
    ctx,
    SCRIPT_PATHS.autopilot,
    [
      'plan',
      '--project-root',
      ctx.workdir,
      '--policy',
      assistPolicy,
      '--issue',
      String(ctx.issues.lease.iid),
    ],
    { env: productEnv(ctx) },
  );
  const paused = (pausePlan.json?.actions ?? []).find(
    (item) => item.issue_iid === ctx.issues.lease.iid,
  );
  await addIssueNoteAs(ctx, ctx.rootToken, ctx.issueProject, ctx.issues.lease.iid, '/bmad resume');
  const resumePlan = await runProductScript(
    ctx,
    SCRIPT_PATHS.autopilot,
    [
      'plan',
      '--project-root',
      ctx.workdir,
      '--policy',
      assistPolicy,
      '--issue',
      String(ctx.issues.lease.iid),
    ],
    { env: productEnv(ctx) },
  );
  const resumed = (resumePlan.json?.actions ?? []).find(
    (item) => item.issue_iid === ctx.issues.lease.iid,
  );
  const untrustedRunAuthorized = untrustedReady?.reduced?.run_authorized === true;
  const trustedRunAuthorized = trustedReady?.reduced?.run_authorized === true;
  recordCheck(
    report,
    'autopilot-assist-hitl-commands',
    noRunConsume.json?.runs?.[0]?.reason === 'run_command_required' &&
      !untrustedRunAuthorized &&
      trustedRunAuthorized &&
      paused?.action === 'pause' &&
      resumed?.action === 'ready'
      ? 'passed'
      : 'failed',
    {
      no_run_reason: noRunConsume.json?.runs?.[0]?.reason ?? null,
      untrusted_run_authorized: untrustedRunAuthorized,
      trusted_run_authorized: trustedRunAuthorized,
      pause_action: paused?.action ?? null,
      resume_action: resumed?.action ?? null,
    },
  );

  const hitlConsume = await runProductScript(
    ctx,
    SCRIPT_PATHS.autopilot,
    [
      'consume',
      '--project-root',
      ctx.workdir,
      '--policy',
      materializePolicy,
      '--issue',
      String(ctx.issues.hitl.iid),
      '--codex-bin',
      ctx.stubCodex,
    ],
    { env: productEnv(ctx), allowFailure: true },
  );
  recordCheck(
    report,
    'autopilot-hitl-gate',
    hitlConsume.json?.runs?.[0]?.reason === 'run_command_required' ? 'passed' : 'failed',
    {
      issue_iid: ctx.issues.hitl.iid,
      reason: hitlConsume.json?.runs?.[0]?.reason ?? null,
    },
  );

  // Controlled consume with a no-op Codex stub: real materialize + lease + failure recovery.
  const teaRoot = findTeaRoot();
  const materializeRun = await runProductScript(
    ctx,
    SCRIPT_PATHS.autopilot,
    [
      'consume',
      '--project-root',
      ctx.workdir,
      '--policy',
      materializePolicy,
      '--issue',
      String(ctx.issues.materialize.iid),
      '--codex-bin',
      ctx.stubCodex,
      '--timeout-ms',
      '5000',
      ...(teaRoot ? ['--tea-root', teaRoot] : []),
    ],
    { env: productEnv(ctx), allowFailure: true, timeoutMs: 120_000 },
  );
  const materializedPath = path.join(
    ctx.workdir,
    `_bmad-output/backlog/story-issue-${ctx.issues.materialize.iid}.md`,
  );
  const materialized = existsSync(materializedPath);
  const matIssue = await getIssue(ctx.issueProject, ctx.issues.materialize.iid, {
    env: ctx.issueEnv,
  });
  const matNotes = await listIssueNotes(ctx.issueProject, ctx.issues.materialize.iid, {
    env: ctx.issueEnv,
  });
  const matHasMarkers =
    matNotes.some((note) => String(note.body ?? '').includes('bmad-glab:lease')) &&
    matNotes.some((note) => String(note.body ?? '').includes('bmad-glab:failed')) &&
    matNotes.some((note) => String(note.body ?? '').includes('bmad-glab:lease-ended'));
  recordCheck(
    report,
    'autopilot-materialize-and-recovery',
    materialized && matHasMarkers && materializeRun.json?.runs?.[0]?.status === 'failed'
      ? 'passed'
      : 'failed',
    {
      issue_iid: ctx.issues.materialize.iid,
      local_file_exists: materialized,
      markers_present: matHasMarkers,
      run_status: materializeRun.json?.runs?.[0]?.status ?? null,
      failure_kind: materializeRun.json?.runs?.[0]?.failure_kind ?? null,
      labels_after: matIssue.labels ?? [],
      stub_codex: true,
    },
  );
}

async function runTriggerAndScheduleChecks(ctx, report) {
  const triggerToken = await glabApiAs(
    ctx,
    ctx.rootToken,
    `/projects/${ctx.codeProjectInfo.id}/triggers`,
    {
      method: 'POST',
      data: { description: `${ctx.prefix}-trigger` },
    },
  );
  registerSecret(ctx, triggerToken.token);
  ctx.triggerToken = triggerToken.token;
  addResource(report, 'trigger_token', {
    id: triggerToken.id,
    description: triggerToken.description,
    token: '[redacted]',
  });
  // Use form encoding through the trigger endpoint for the real trigger token.
  const triggerBody = new URLSearchParams({
    token: triggerToken.token,
    ref: 'main',
    'variables[BMAD_GLAB_EVENT_KIND]': 'trigger',
    'variables[BMAD_GLAB_EVENT_ISSUE_IID]': String(ctx.issues.primary.iid),
    'variables[BMAD_GLAB_EVENT_ACTION]': 'smoke',
  });
  const triggerResponse = await runCommand(
    'curl',
    [
      '-fsS',
      '-X',
      'POST',
      '--data-binary',
      '@-',
      `https://${ctx.host}/api/v4/projects/${ctx.codeProjectInfo.id}/trigger/pipeline`,
    ],
    { env: safeChildEnv(process.env), input: triggerBody.toString(), timeoutMs: 60_000 },
  );
  if (triggerResponse.status !== 0) {
    throw new OnlineError(
      'trigger_failed',
      sanitizeText(ctx, triggerResponse.stderr || triggerResponse.stdout),
    );
  }
  const trigger = JSON.parse(triggerResponse.stdout);
  const mainBranch = await glabApiAs(
    ctx,
    ctx.rootToken,
    `/projects/${ctx.codeProjectInfo.id}/repository/branches/main`,
  );
  const mainSha = trigger.sha || mainBranch.commit?.id;
  const triggerWait = await waitForPipeline(ctx, ctx.codeProject, mainSha, {
    expectedSource: 'trigger',
  });
  ctx.triggerPipelineId = triggerWait.id;
  recordCheck(
    report,
    'pipeline-trigger',
    triggerWait.source === 'trigger' && triggerWait.status === 'success' ? 'passed' : 'failed',
    {
      pipeline_id: triggerWait.id,
      source: triggerWait.source,
      pipeline_status: triggerWait.status,
    },
  );
  addResource(report, 'trigger_pipeline', {
    id: triggerWait.id,
    source: triggerWait.source,
    status: triggerWait.status,
  });

  const schedule = await glabApiAs(
    ctx,
    ctx.rootToken,
    `/projects/${ctx.codeProjectInfo.id}/pipeline_schedules`,
    {
      method: 'POST',
      data: {
        description: `${ctx.prefix}-schedule`,
        ref: 'main',
        cron: '0 0 1 1 *',
        cron_timezone: 'UTC',
        active: true,
      },
    },
  );
  const played = await glabApiAs(
    ctx,
    ctx.rootToken,
    `/projects/${ctx.codeProjectInfo.id}/pipeline_schedules/${schedule.id}/play`,
    { method: 'POST' },
  );
  const scheduleSha = played?.sha || mainBranch.commit?.id;
  const scheduleWait = await waitForPipeline(ctx, ctx.codeProject, scheduleSha, {
    expectedSource: 'schedule',
  });
  recordCheck(
    report,
    'pipeline-schedule',
    scheduleWait.source === 'schedule' && scheduleWait.status === 'success' ? 'passed' : 'failed',
    {
      schedule_id: schedule.id,
      pipeline_id: scheduleWait.id,
      source: scheduleWait.source,
      pipeline_status: scheduleWait.status,
    },
  );
  addResource(report, 'schedule', {
    id: schedule.id,
    description: schedule.description,
    pipeline_id: scheduleWait.id,
  });
  return { triggerToken, schedule };
}

async function runModelChecks(ctx, report) {
  if (ctx.config.skipModel) {
    recordLimitation(report, 'model-provider', 'skipped_by_env');
    return;
  }
  const deepseekKey = process.env.DEEPSEEK_API_KEY || '';
  if (!deepseekKey) {
    recordLimitation(report, 'model-provider', 'deepseek_api_key_missing');
    return;
  }
  registerSecret(ctx, deepseekKey);
  const triagePolicyPath = path.join(ctx.workdir, '_bmad/custom/glab-intake-triage.toml');
  const plan = await runProductScript(
    ctx,
    SCRIPT_PATHS.autopilot,
    [
      'plan',
      '--project-root',
      ctx.workdir,
      '--policy',
      triagePolicyPath,
      '--issue',
      String(ctx.issues.triage.iid),
    ],
    { env: productEnv(ctx), timeoutMs: 180_000 },
  );
  const planFile = path.join(ctx.tempDir, 'triage-plan.json');
  writeFileSync(planFile, JSON.stringify(plan.json));
  const analyzeEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    LANG: process.env.LANG || 'C.UTF-8',
    TRIAGE_API_KEY: deepseekKey,
  };
  const resultFile = path.join(ctx.tempDir, 'triage-result.json');
  const analyze = await runProductScript(
    ctx,
    SCRIPT_PATHS.triage,
    ['analyze', '--input', planFile, '--output', resultFile],
    { env: analyzeEnv, cwd: ctx.workdir, timeoutMs: 120_000, allowFailure: true },
  );
  const candidate = plan.json?.triage_candidates?.find(
    (item) => item.issue_iid === ctx.issues.triage.iid,
  );
  const proposal = analyze.json?.proposals?.find(
    (item) => item.issue_iid === ctx.issues.triage.iid,
  );
  const proposalSafe = proposal
    ? {
        kind: proposal.proposal?.kind,
        title: proposal.proposal?.title,
        evidence: proposal.proposal_hash ? 'hash-present' : 'missing',
      }
    : null;
  const resultText = existsSync(resultFile) ? readFileSync(resultFile, 'utf8') : '';
  const noTokenLeak = ![
    analyze.stdout,
    analyze.stderr,
    JSON.stringify(analyze.json ?? {}),
    resultText,
  ].some((value) => String(value ?? '').includes(deepseekKey));
  try {
    if (!noTokenLeak) {
      recordCheck(report, 'model-provider', 'failed', {
        provider: 'deepseek',
        reason: 'model_key_leak_detected',
        key_absent: false,
        duration_ms: analyze.duration_ms,
      });
    } else if (proposal && analyze.status === 0) {
      const writeback = await runProductScript(
        ctx,
        SCRIPT_PATHS.triage,
        [
          'writeback',
          '--project-root',
          ctx.workdir,
          '--policy',
          triagePolicyPath,
          '--input',
          resultFile,
        ],
        { env: productEnv(ctx), cwd: ctx.workdir, timeoutMs: 120_000, allowFailure: true },
      );
      recordCheck(report, 'model-provider', writeback.json?.ok === true ? 'passed' : 'failed', {
        provider: 'deepseek',
        model: analyze.json?.proposals?.[0]?.model ?? 'deepseek-flash',
        duration_ms: analyze.duration_ms,
        issue_iid: ctx.issues.triage.iid,
        candidate: Boolean(candidate),
        proposal: proposalSafe,
        writeback_ok: writeback.json?.ok === true,
        key_absent: noTokenLeak,
      });
    } else {
      recordLimitation(report, 'model-provider', 'real_model_call_failed', {
        analyze_exit: analyze.status,
        failures: analyze.json?.failures ?? [],
        key_absent: noTokenLeak,
      });
    }
  } finally {
    rmSync(resultFile, { force: true });
  }
  // Failure isolation and missing-key handling; no extra provider call.
  const isolation = await runCommand(
    process.execPath,
    [
      SCRIPT_PATHS.triage,
      'analyze',
      '--input',
      planFile,
      '--output',
      path.join(ctx.tempDir, 'triage-no-key.json'),
    ],
    {
      cwd: ctx.workdir,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, GITLAB_TOKEN: 'must-not-reach-model' },
      timeoutMs: 30_000,
    },
  );
  recordCheck(
    report,
    'model-isolation-failure',
    sanitizeText(ctx, isolation.stdout).includes('isolation_failed') ||
      sanitizeText(ctx, isolation.stderr).includes('isolation_failed')
      ? 'passed'
      : 'failed',
    {
      exit: isolation.status,
    },
  );
}

async function runOpenCodeChecks(ctx, report) {
  const version = await runCommand('opencode', ['--version'], {
    env: safeChildEnv(process.env),
    timeoutMs: 30_000,
  });
  const versionText = sanitizeText(ctx, `${version.stdout} ${version.stderr}`.trim());
  const pluginList = await runCommand('opencode', ['plugin', 'list'], {
    cwd: REPO_ROOT,
    env: safeChildEnv(process.env),
    timeoutMs: 30_000,
  });
  const listText = sanitizeText(ctx, `${pluginList.stdout} ${pluginList.stderr}`.trim(), 1200);
  if (version.status === 0 && /2\.\d+\.\d+/.test(versionText)) {
    recordCheck(report, 'opencode-v2-cli', 'passed', {
      version: versionText,
      plugin_list_exit: pluginList.status,
      plugin_list: listText,
    });
    const uiRoot = path.join(ctx.tempDir, 'opencode-ui');
    const uiHome = path.join(uiRoot, 'home');
    for (const dir of [uiHome, 'config', 'data', 'state', 'cache']) {
      mkdirSync(path.join(uiRoot, dir), { recursive: true, mode: 0o700 });
    }
    try {
      const ui = await runCommand(
        'timeout',
        [
          '12s',
          'env',
          `HOME=${uiHome}`,
          `XDG_CONFIG_HOME=${path.join(uiRoot, 'config')}`,
          `XDG_DATA_HOME=${path.join(uiRoot, 'data')}`,
          `XDG_STATE_HOME=${path.join(uiRoot, 'state')}`,
          `XDG_CACHE_HOME=${path.join(uiRoot, 'cache')}`,
          'TERM=xterm-256color',
          'opencode',
          '--standalone',
          '--print-logs',
        ],
        { cwd: REPO_ROOT, env: safeChildEnv(process.env), timeoutMs: 25_000 },
      );
      const rawLog = `${ui.stdout}\n${ui.stderr}`.replace(
        new RegExp(`${String.fromCharCode(27)}\\[[0-?]*[ -/]*[@-~]`, 'g'),
        '',
      );
      const loaded = rawLog.includes('.opencode/plugins/bmad-glab.js');
      const reconciled = /plugin reconciliation completed[^\n]*plugins=14/.test(rawLog);
      recordCheck(report, 'opencode-v2-ui-load', loaded && reconciled ? 'passed' : 'failed', {
        timeout_exit: ui.status,
        plugin_file_loaded: loaded,
        plugin_reconciliation_14: reconciled,
        log_excerpt: sanitizeText(ctx, rawLog, 900),
      });
    } finally {
      rmSync(uiRoot, { recursive: true, force: true });
    }
    recordLimitation(report, 'opencode-v2-human-visual-review', 'optional_manual_visual_review', {
      manual_step: 'cd /root/bmad-glab && opencode --standalone /root/bmad-glab',
      note: '自动 TUI 启动与插件加载已验证；人工视觉检查为可选，不影响自动门禁。',
    });
  } else {
    recordCheck(report, 'opencode-v2-cli', 'failed', { version: versionText });
  }
}

async function runWebhookRelayChecks(ctx, report) {
  if (ctx.config.skipWebhook) {
    recordLimitation(report, 'webhook-relay', 'skipped_by_env');
    return;
  }
  if (!ctx.config.colabSession) {
    recordLimitation(report, 'webhook-relay', 'colab_session_not_configured');
    return;
  }
  const secret = randomBytes(24).toString('hex');
  registerSecret(ctx, secret);
  const triggerTokenFile = path.join(ctx.tempDir, 'relay-trigger-token.txt');
  const secretFile = path.join(ctx.tempDir, 'relay-secret.txt');
  const remoteHelper = '/root/bmad-glab-online-helper.sh';
  const remoteRelay = '/root/bmad-glab-webhook-relay.mjs';
  const remoteSecret = '/root/bmad-glab-relay-secret.txt';
  const remoteTrigger = '/root/bmad-glab-relay-trigger.txt';
  let secretUploaded = false;
  let triggerUploaded = false;
  try {
    await withPrivateTempFiles(
      ctx,
      [
        { path: triggerTokenFile, content: ctx.triggerToken },
        { path: secretFile, content: secret },
      ],
      async () => {
        await colabUpload(ctx, SCRIPT_PATHS.colabHelper, remoteHelper);
        await colabUpload(ctx, SCRIPT_PATHS.relay, remoteRelay);
        await colabUpload(ctx, secretFile, remoteSecret);
        secretUploaded = true;
        await colabUpload(ctx, triggerTokenFile, remoteTrigger);
        triggerUploaded = true;
      },
    );
  } catch (error) {
    if (secretUploaded || triggerUploaded) {
      try {
        await colabExec(ctx, `rm -f ${remoteSecret} ${remoteTrigger}`);
      } catch {
        // Best-effort remote cleanup; start-relay also removes the files on exit.
      }
    }
    throw error;
  }
  const relayPort = 9123;
  let runtimeStarted = false;
  try {
    runtimeStarted = true;
    const relay = await colabExec(
      ctx,
      `bash ${remoteHelper} start-relay ${remoteSecret} ${remoteTrigger} ${ctx.codeProjectInfo.id} main http://127.0.0.1:8929/api/v4 ${ctx.issuePath},${ctx.codePath} ${relayPort} ${remoteRelay}`,
    );
    const tunnel = await colabExec(ctx, `bash ${remoteHelper} start-tunnel ${relayPort}`);
    const url = sanitizeText(ctx, `${tunnel.stdout} ${tunnel.stderr}`).match(
      /https:\/\/[a-z0-9-]+\.trycloudflare\.com/,
    )?.[0];
    if (!url) {
      recordCheck(report, 'webhook-relay', 'failed', {
        reason: 'second_tunnel_url_missing',
        relay_exit: relay.status,
        tunnel_exit: tunnel.status,
      });
      return;
    }
    try {
      await colabExec(
        ctx,
        `for i in $(seq 1 60); do code=$(curl --max-time 5 -sS -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{}' ${url} || true); [ "$code" = "401" ] && exit 0; sleep 2; done; exit 1`,
      );
    } catch (error) {
      recordCheck(report, 'webhook-relay', 'failed', {
        reason: 'tunnel_http_not_ready',
        tunnel_url: url,
        message: sanitizeText(ctx, error.message),
      });
      return;
    }
    const hook = await glabApiAs(ctx, ctx.rootToken, `/projects/${ctx.issueProjectInfo.id}/hooks`, {
      method: 'POST',
      data: {
        url,
        token: secret,
        issues_events: true,
        note_events: true,
        push_events: false,
        merge_requests_events: false,
        pipeline_events: false,
        log_successful_deliveries: true,
      },
    });
    const mainBranch = await glabApiAs(
      ctx,
      ctx.rootToken,
      `/projects/${ctx.codeProjectInfo.id}/repository/branches/main`,
    );
    const mainSha = mainBranch.commit?.id ?? ctx.mainHead;
    await sleep(5000);
    let webhookPipeline = null;
    let lastPipeline = null;
    let lastWaitError = null;
    for (let attempt = 1; attempt <= 2 && !webhookPipeline; attempt += 1) {
      await updateIssue(
        ctx.issueProject,
        ctx.issues.webhook.iid,
        { description: `Webhook smoke attempt ${attempt} at ${new Date().toISOString()}` },
        { env: ctx.issueEnv },
      );
      try {
        webhookPipeline = await waitFor(
          async () => {
            const pipelines = await listPipelines(ctx.codeProject, mainSha, { env: ctx.codeEnv });
            const candidate = selectLatestWebhookPipeline(pipelines, ctx.triggerPipelineId);
            if (candidate) lastPipeline = candidate;
            if (
              candidate &&
              ['success', 'failed', 'canceled', 'cancelled', 'timed_out'].includes(candidate.status)
            ) {
              return candidate;
            }
            return null;
          },
          { timeoutMs: 30_000, intervalMs: 2000, label: 'webhook-triggered pipeline' },
        );
      } catch (error) {
        lastWaitError = sanitizeText(ctx, error.message);
      }
    }
    const hookEvents = await glabApiAttempt(
      ctx,
      ctx.rootToken,
      `/projects/${ctx.issueProjectInfo.id}/hooks/${hook.id}/events`,
    );
    const latestHookStatus = Array.isArray(hookEvents.data)
      ? (hookEvents.data.at(-1)?.response_status ?? null)
      : null;
    if (!webhookPipeline) {
      recordCheck(report, 'webhook-relay', 'failed', {
        reason: lastPipeline ? 'webhook_pipeline_not_terminal' : 'webhook_pipeline_not_observed',
        tunnel_url: url,
        hook_id: hook.id,
        pipeline_id: lastPipeline?.id ?? null,
        pipeline_status: lastPipeline?.status ?? null,
        last_wait_error: lastWaitError,
        latest_hook_response_status: latestHookStatus,
      });
      return;
    }
    const webhookJobs = await listPipelineJobs(ctx.codeProject, webhookPipeline.id, {
      env: ctx.codeEnv,
    });
    const webhookJob = webhookJobs.find((job) => job.name === 'smoke:success') ?? webhookJobs[0];
    const webhookLog = webhookJob ? await jobLog(ctx, ctx.codeProject, webhookJob.id) : '';
    const webhookIidValue = jobOutputValue(webhookLog, 'EVENT_ISSUE_IID');
    const webhookMatched =
      webhookPipeline.status === 'success' && webhookIidValue === String(ctx.issues.webhook.iid);
    recordCheck(report, 'webhook-relay', webhookMatched ? 'passed' : 'failed', {
      hook_id: hook.id,
      tunnel_url: url,
      relay_pid: relay.stdout.match(/RELAY_PID=(\d+)/)?.[1] ?? null,
      pipeline_id: webhookPipeline.id,
      pipeline_source: webhookPipeline.source,
      pipeline_status: webhookPipeline.status,
      event_issue_iid_matched: webhookMatched,
      latest_hook_response_status: latestHookStatus,
    });
    addResource(report, 'webhook', { id: hook.id, url, pipeline_id: webhookPipeline.id });
  } finally {
    if (runtimeStarted) {
      try {
        await colabExec(ctx, `rm -f ${remoteSecret} ${remoteTrigger}`);
      } catch {
        // Best-effort removal of uploaded relay credentials if startup failed early.
      }
      try {
        const stopped = await colabExec(
          ctx,
          `bash ${remoteHelper} stop-relay /root/bmad-glab-relay.pid /root/bmad-glab-webhook-tunnel.pid`,
        );
        addResource(report, 'webhook_runtime_cleanup', {
          relay_stopped: /RELAY_STOPPED=true/.test(stopped.stdout),
          tunnel_stopped: /TUNNEL_STOPPED=true/.test(stopped.stdout),
        });
      } catch (error) {
        addResource(report, 'webhook_runtime_cleanup', {
          relay_stopped: false,
          tunnel_stopped: false,
          error: sanitizeText(ctx, error.message),
        });
      }
    }
  }
}

async function colabUpload(ctx, localPath, remotePath) {
  const env = safeChildEnv(process.env, {
    GOOGLE_APPLICATION_CREDENTIALS: ctx.config.googleCredentials,
  });
  delete env.PYTHONPATH;
  const result = await runCommand(
    ctx.config.colabBin,
    ['--auth=adc', 'upload', '--session', ctx.config.colabSession, localPath, remotePath],
    { env, timeoutMs: 120_000 },
  );
  if (result.status !== 0) {
    throw new OnlineError('colab_upload_failed', sanitizeText(ctx, result.stderr || result.stdout));
  }
}

async function colabExec(ctx, shellCommand) {
  const env = safeChildEnv(process.env, {
    GOOGLE_APPLICATION_CREDENTIALS: ctx.config.googleCredentials,
  });
  delete env.PYTHONPATH;
  const code = buildColabExecCode(shellCommand);
  const result = await runCommand(
    ctx.config.colabBin,
    ['--auth=adc', 'exec', '--timeout', '600', '-s', ctx.config.colabSession],
    { env, input: code, timeoutMs: 620_000 },
  );
  if (result.status !== 0) {
    throw new OnlineError('colab_exec_failed', sanitizeText(ctx, result.stderr || result.stdout));
  }
  return result;
}

async function setupRunner(ctx, report) {
  const runnerName = `${ctx.prefix}-${ctx.suffix}-runner`;
  const runner = await glabApiAs(ctx, ctx.rootToken, '/user/runners', {
    method: 'POST',
    data: {
      runner_type: 'project_type',
      project_id: ctx.codeProjectInfo.id,
      description: runnerName,
      tag_list: ['bmad-online'],
      run_untagged: true,
      locked: false,
      access_level: 'not_protected',
    },
  });
  if (!runner?.id || !runner?.token) {
    throw new OnlineError(
      'runner_token_missing',
      'GitLab did not return a runner authentication token',
    );
  }
  registerSecret(ctx, runner.token);
  addResource(report, 'runner', {
    id: runner.id,
    description: runnerName,
    tags: runner.tag_list ?? ['bmad-online'],
  });
  if (!ctx.config.colabSession || !existsSync(ctx.config.colabBin)) {
    recordLimitation(report, 'runner-install', 'colab_session_unavailable', {
      runner_id: runner.id,
    });
    return runner;
  }
  const runnerTokenFile = path.join(ctx.tempDir, 'runner-token.txt');
  const remoteHelper = '/root/bmad-glab-online-helper.sh';
  const remoteToken = `/root/bmad-glab-runner-token-${ctx.suffix}.txt`;
  const runnerWork = `/root/gitlab-runner-work-${ctx.suffix}`;
  let tokenUploaded = false;
  let install;
  try {
    await withPrivateTempFiles(
      ctx,
      [{ path: runnerTokenFile, content: `${runner.token}\n` }],
      async () => {
        await colabUpload(ctx, SCRIPT_PATHS.colabHelper, remoteHelper);
        await colabUpload(ctx, runnerTokenFile, remoteToken);
      },
    );
    tokenUploaded = true;
    install = await colabExec(
      ctx,
      `bash ${remoteHelper} install-runner ${remoteToken} ${runnerName} http://127.0.0.1:8929 ${runnerWork}`,
    );
  } catch (error) {
    if (tokenUploaded) {
      try {
        await colabExec(ctx, `rm -f ${remoteToken}`);
      } catch {
        // Best-effort remote cleanup; the helper also removes the token on exit.
      }
    }
    throw error;
  }
  const status = await waitFor(
    async () => {
      const info = await glabApiAs(ctx, ctx.rootToken, `/runners/${runner.id}`);
      return info?.status === 'online' ? info : null;
    },
    { timeoutMs: 120_000, intervalMs: 2000, label: `runner ${runner.id} online` },
  );
  recordCheck(report, 'runner-online', status.status === 'online' ? 'passed' : 'failed', {
    runner_id: runner.id,
    runner_status: status.status,
    install_ms: install.duration_ms,
    colab_pid: install.stdout.match(/RUNNER_PID=(\d+)/)?.[1] ?? null,
  });
  return runner;
}

async function setupCiVariables(ctx) {
  const variables = [
    {
      key: 'SMOKE_PROTECTED_VAR',
      value: 'protected-smoke-value-123',
      protected: true,
      masked: true,
    },
    { key: 'SMOKE_PUBLIC_VAR', value: 'public-smoke-value-123', protected: false, masked: false },
    { key: 'SMOKE_PUSH_TOKEN', value: ctx.tokens.code, protected: false, masked: true },
  ];
  const recorded = [];
  for (const variable of variables) {
    let existing = false;
    let effectiveMasked = variable.masked;
    let result = await glabApiAttempt(
      ctx,
      ctx.rootToken,
      `/projects/${ctx.codeProjectInfo.id}/variables`,
      { method: 'POST', data: variable },
    );
    if (!result.ok && result.status === 409) {
      existing = true;
      result = await glabApiAttempt(
        ctx,
        ctx.rootToken,
        `/projects/${ctx.codeProjectInfo.id}/variables/${variable.key}`,
        {
          method: 'PUT',
          data: { value: variable.value, protected: variable.protected, masked: variable.masked },
        },
      );
    }
    if (!result.ok && variable.masked && result.status === 400) {
      if (variable.key === 'SMOKE_PUSH_TOKEN') {
        throw new OnlineError(
          'ci_variable_masking_required',
          'SMOKE_PUSH_TOKEN must remain masked; refusing to store a real token unmasked',
        );
      }
      effectiveMasked = false;
      result = existing
        ? await glabApiAttempt(
            ctx,
            ctx.rootToken,
            `/projects/${ctx.codeProjectInfo.id}/variables/${variable.key}`,
            {
              method: 'PUT',
              data: {
                value: variable.value,
                protected: variable.protected,
                masked: false,
              },
            },
          )
        : await glabApiAttempt(
            ctx,
            ctx.rootToken,
            `/projects/${ctx.codeProjectInfo.id}/variables`,
            { method: 'POST', data: { ...variable, masked: false } },
          );
    }
    if (!result.ok) {
      throw new OnlineError('ci_variable_setup_failed', `failed to set ${variable.key}`, {
        status: result.status,
        message: result.message,
      });
    }
    recorded.push({
      key: variable.key,
      protected: variable.protected,
      masked: result.data?.masked ?? effectiveMasked,
    });
  }
  return recorded;
}

async function setupResources(ctx, report) {
  const suffix = ctx.suffix;
  const prefix = ctx.config.prefix || 'bmad-glab-online';
  const groupPath = `${prefix}-${suffix}`;
  const group = await createGroup(ctx, {
    name: groupPath,
    path: groupPath,
    visibility: 'private',
    description: 'bmad-glab temporary real online smoke resources',
  });
  const planning = await createGroup(ctx, {
    name: 'planning',
    path: 'planning',
    parent_id: group.id,
    visibility: 'private',
  });
  const delivery = await createGroup(ctx, {
    name: 'delivery',
    path: 'delivery',
    parent_id: group.id,
    visibility: 'private',
  });
  const issueProjectInfo = await glabApiAs(ctx, ctx.rootToken, '/projects', {
    method: 'POST',
    data: {
      name: 'issues',
      path: 'issues',
      namespace_id: planning.id,
      visibility: 'private',
      initialize_with_readme: true,
      description: 'bmad-glab online issue project',
    },
  });
  const codeProjectInfo = await glabApiAs(ctx, ctx.rootToken, '/projects', {
    method: 'POST',
    data: {
      name: 'code',
      path: 'code',
      namespace_id: delivery.id,
      visibility: 'private',
      initialize_with_readme: true,
      default_branch: 'main',
      description: 'bmad-glab online code project',
    },
  });
  ctx.group = group;
  ctx.planning = planning;
  ctx.delivery = delivery;
  ctx.issueProjectInfo = issueProjectInfo;
  ctx.codeProjectInfo = codeProjectInfo;
  ctx.defaultBranch = resolveDefaultBranch(codeProjectInfo);
  if (ctx.defaultBranch !== 'main') {
    throw new OnlineError(
      'code_project_default_branch_unexpected',
      'code project must use main so the smoke branch, trigger and schedule probes target the same ref',
      { default_branch: ctx.defaultBranch },
    );
  }
  ctx.issuePath = issueProjectInfo.path_with_namespace;
  ctx.codePath = codeProjectInfo.path_with_namespace;
  ctx.issueProject = createProjectFromPath(ctx.host, ctx.issuePath);
  ctx.codeProject = createProjectFromPath(ctx.host, ctx.codePath);
  addResource(report, 'group', {
    id: group.id,
    path: group.full_path ?? groupPath,
    web_url: group.web_url,
  });
  addResource(report, 'subgroups', {
    planning: { id: planning.id, path: planning.full_path ?? `${groupPath}/planning` },
    delivery: { id: delivery.id, path: delivery.full_path ?? `${groupPath}/delivery` },
  });
  addResource(report, 'projects', {
    issue: { id: issueProjectInfo.id, path: ctx.issuePath, url: issueProjectInfo.web_url },
    code: {
      id: codeProjectInfo.id,
      path: ctx.codePath,
      url: codeProjectInfo.web_url,
      default_branch: ctx.defaultBranch,
    },
  });

  for (const [name, color] of [
    ['epic', '#B60205'],
    ['story', '#C2E0C6'],
    ['spike', '#FBCA04'],
    ['bug', '#D73A4A'],
    ['backlog', '#FEF2C0'],
    ['in-progress', '#5319E7'],
    ['review', '#006B75'],
    ['dropped', '#C5DEF5'],
    ['risk:high', '#BFD4F2'],
    ['needs-human', '#006B75'],
  ]) {
    try {
      await ensureProjectLabel(ctx, issueProjectInfo.id, name, color);
    } catch (error) {
      if (error.httpStatus !== 409) throw error;
    }
  }
  await ensureMember(ctx, issueProjectInfo.id, ctx.rootUser.id, 50);
  await ensureMember(ctx, codeProjectInfo.id, ctx.rootUser.id, 50);

  const issueToken = await createAccessToken(ctx, {
    scope: 'project',
    id: issueProjectInfo.id,
    name: `${prefix}-${suffix}-issue`,
    scopes: ['api'],
    accessLevel: 40,
  });
  const codeToken = await createAccessToken(ctx, {
    scope: 'project',
    id: codeProjectInfo.id,
    name: `${prefix}-${suffix}-code`,
    scopes: ['api', 'write_repository'],
    accessLevel: 40,
  });
  let syncToken;
  try {
    syncToken = await createAccessToken(ctx, {
      scope: 'group',
      id: group.id,
      name: `${prefix}-${suffix}-sync`,
      scopes: ['write_repository'],
      accessLevel: 40,
    });
  } catch {
    syncToken = await createAccessToken(ctx, {
      scope: 'project',
      id: codeProjectInfo.id,
      name: `${prefix}-${suffix}-sync`,
      scopes: ['write_repository'],
      accessLevel: 40,
    });
    syncToken.metadata.fallback = 'project_token';
  }
  let devUser = null;
  let devToken = null;
  try {
    const username = `bmad-online-dev-${suffix}`;
    const devPassword = `Aa1!${randomBytes(18).toString('base64url')}`;
    registerSecret(ctx, devPassword);
    devUser = await glabApiAs(ctx, ctx.rootToken, '/users', {
      method: 'POST',
      data: {
        name: 'BMAD Online Developer',
        username,
        email: `${username}@example.invalid`,
        password: devPassword,
        skip_confirmation: true,
        can_create_group: false,
        projects_limit: 0,
      },
    });
    await ensureMember(ctx, codeProjectInfo.id, devUser.id, 30);
    await ensureMember(ctx, issueProjectInfo.id, devUser.id, 20);
    const pat = await glabApiAs(ctx, ctx.rootToken, `/users/${devUser.id}/personal_access_tokens`, {
      method: 'POST',
      data: {
        name: `${prefix}-${suffix}-developer`,
        scopes: ['api', 'write_repository'],
        expires_at: expirationDate(7),
      },
    });
    devToken = pat.token;
    registerSecret(ctx, devToken);
    addResource(report, 'developer_user', {
      id: devUser.id,
      username: devUser.username,
      access_level: 30,
    });
  } catch (error) {
    const message = sanitizeText(ctx, error.message);
    recordCheck(report, 'developer-user', 'failed', { message });
    throw new OnlineError('developer_user_setup_failed', 'developer user setup failed', {
      message,
    });
  }
  ctx.tokens = {
    issue: issueToken.token,
    code: codeToken.token,
    sync: syncToken.token,
    dev: devToken || '',
  };
  addResource(report, 'tokens', {
    issue: issueToken.metadata,
    code: codeToken.metadata,
    sync: syncToken.metadata,
    ...(devUser
      ? {
          developer: {
            kind: 'personal_access_token',
            user_id: devUser.id,
            scopes: ['api', 'write_repository'],
          },
        }
      : {}),
  });
  ctx.issueEnv = productEnv(ctx, { issue: true, code: false });
  ctx.codeEnv = productEnv(ctx, { issue: false, code: true });
  ctx.syncEnv = productEnv(ctx, { issue: false, code: false, sync: true });

  await prepareWorkdir(ctx);
  addResource(report, 'ci_variables', await setupCiVariables(ctx));

  // Milestone through the real product CLI.
  const milestoneResult = await runProductScript(
    ctx,
    SCRIPT_PATHS.gitlabOps,
    [
      'ensure-milestone',
      '--project-root',
      ctx.workdir,
      '--title',
      'Online Smoke M1',
      '--description',
      'bmad-glab online validation milestone',
    ],
    { env: ctx.issueEnv },
  );
  ctx.milestone = milestoneResult.json.milestone;
  addResource(report, 'milestone', {
    id: ctx.milestone.id,
    iid: ctx.milestone.iid,
    title: ctx.milestone.title,
    url: ctx.milestone.web_url,
  });
  return { group, planning, delivery, issueProjectInfo, codeProjectInfo };
}

async function createIssues(ctx, report) {
  const description = (label) =>
    `## Description\n\n${label}\n\n## Requirements\n\n- Real GitLab online smoke.\n\n## Verification\n\nVerify: online smoke.\n`;
  const create = async (title, labels, extraDescription = '') => {
    const issue = await createProductIssue(ctx, {
      title,
      description: `${description(title)}${extraDescription}`,
      labels,
      milestoneId: ctx.milestone.id,
    });
    return issue;
  };
  const epic = await create('[Epic] Online smoke epic', ['epic', 'backlog', 'risk:high']);
  const blocker = await create('[Story 1.0] Online link blocker', [
    'story',
    'backlog',
    'risk:high',
  ]);
  const linkTarget = await create('[Story 1.0b] Online link target', [
    'story',
    'backlog',
    'risk:high',
  ]);
  const primary = await create('[Story 1.1] Online primary MR', ['story', 'backlog', 'risk:high']);
  const closedNoMr = await create('[Story 1.2] Closed without MR', [
    'story',
    'backlog',
    'risk:high',
  ]);
  const content = await create('[Story 1.3] Content sync target', [
    'story',
    'backlog',
    'risk:high',
  ]);
  const materialize = await create('[Story 1.4] Materialize and lease', [
    'story',
    'backlog',
    'risk:high',
  ]);
  const developer = await create('[Story 1.5] Developer author guard', [
    'story',
    'backlog',
    'risk:high',
  ]);
  const failed = await create('[Story 1.6] Failed pipeline guard', [
    'story',
    'backlog',
    'risk:high',
  ]);
  const lease = await create('[Story 1.7] Lease and assist commands', [
    'story',
    'backlog',
    'risk:high',
  ]);
  const hitl = await create('[Story 1.8] HITL gate', ['story', 'backlog', 'risk:high']);
  const triage = await createProductIssue(ctx, {
    title: '[Bug] Unclassified online feedback for real model triage',
    description:
      '## 复现步骤\n\n1. 打开真实 GitLab 项目并创建一个没有类型标签的 issue。\n2. 运行隔离模型分诊。\n\n## 预期行为\n\n应生成合法的 bug 类型 proposal。\n\n## 实际行为\n\n尚无类型标签。\n\n## 环境 / 版本\n\nGitLab CE 19.7.0。\n\n## 日志 / 堆栈\n\n无。\n\n## 严重程度提示\n\n中。\n',
    labels: ['backlog'],
    milestoneId: ctx.milestone.id,
  });
  const webhook = await create('[Story 1.9] Webhook event source', [
    'story',
    'backlog',
    'risk:high',
  ]);
  ctx.issues = {
    epic,
    blocker,
    linkTarget,
    primary,
    closedNoMr,
    content,
    materialize,
    developer,
    failed,
    lease,
    hitl,
    triage,
    webhook,
  };
  addResource(report, 'issues', {
    epic: { iid: epic.iid, url: epic.web_url },
    blocker: { iid: blocker.iid, url: blocker.web_url },
    link_target: { iid: linkTarget.iid, url: linkTarget.web_url },
    primary: { iid: primary.iid, url: primary.web_url },
    closed_no_mr: { iid: closedNoMr.iid, url: closedNoMr.web_url },
    content_sync: { iid: content.iid, url: content.web_url },
    materialize: { iid: materialize.iid, url: materialize.web_url },
    developer_guard: { iid: developer.iid, url: developer.web_url },
    failed_pipeline_guard: { iid: failed.iid, url: failed.web_url },
    lease: { iid: lease.iid, url: lease.web_url },
    hitl: { iid: hitl.iid, url: hitl.web_url },
    triage: { iid: triage.iid, url: triage.web_url },
    webhook: { iid: webhook.iid, url: webhook.web_url },
  });
  return ctx.issues;
}

async function createLocalTicketTree(ctx) {
  const base = path.join(ctx.workdir, '_bmad-output/initiative-online');
  const epicDir = path.join(base, 'tickets/epic-online');
  const ticketDir = path.join(epicDir, 'tickets');
  mkdirSync(ticketDir, { recursive: true });
  writeFileSync(
    path.join(base, 'initiative-online.md'),
    '---\ntracker_id: ""\ntype: initiative\ntitle: "Online smoke initiative"\nparent: ""\ncovers: []\nokrs: []\nsources: []\ncompanions: []\nafter: []\nrisk: high\n---\n\n# Online smoke initiative\n\n## Description\n\nReal GitLab online smoke.\n',
  );
  writeFileSync(
    path.join(base, 'tickets/tickets.toml'),
    '[[epic]]\nid = 1\nslug = "epic-online"\ntitle = "Online smoke epic"\ndescription = "Online smoke epic."\ncovers = []\nokrs = []\n',
  );
  writeFileSync(
    path.join(epicDir, 'epic-online.md'),
    `---\ntracker_id: "${ctx.issues.epic.iid}"\nremote: "${ctx.issues.epic.web_url}"\ntracker_status: "backlog"\ntype: epic\ntitle: "Online smoke epic"\nparent: "initiative-online"\ncovers: []\nokrs: []\ninvariants: []\nsources: []\ncompanions: []\nafter: []\nrefined: true\nrisk: high\norigin: "planned_issue"\nadmitted_at: "2027-01-01T00:00:00Z"\nadmitted_from_hash: "sha256:${'b'.repeat(64)}"\nissue_repo: "${ctx.issuePath}"\n---\n\n# Online smoke epic\n\n## Requirements\n\n- Online smoke.\n`,
  );
  const entries = [
    ['1', 'primary', ctx.issues.primary, 'Online primary MR'],
    ['2', 'closed-no-mr', ctx.issues.closedNoMr, 'Closed without MR'],
    ['3', 'content', ctx.issues.content, 'Content sync target'],
    ['5', 'developer', ctx.issues.developer, 'Developer author guard'],
    ['6', 'failed', ctx.issues.failed, 'Failed pipeline guard'],
    ['7', 'lease', ctx.issues.lease, 'Lease and assist commands'],
    ['8', 'hitl', ctx.issues.hitl, 'HITL gate'],
  ];
  const rows = [];
  for (const [id, fileSlug, issue, title] of entries) {
    rows.push(
      `[[entry]]\nid = ${id}\ntype = "story"\ntitle = ${JSON.stringify(title)}\ndescription = "Online smoke ticket."\nverify = "Verify: online smoke."\ncovers = []\nokrs = []\ninvariants = []\nafter = []\nhitl = ${fileSlug === 'hitl' ? 'true' : 'false'}\nrisk = "high"\nrefine = true\n`,
    );
    const leaf = ticketFile(
      title,
      'Online smoke ticket.',
      issue.iid,
      issue.web_url,
      id,
      fileSlug === 'hitl' ? 'hitl: true' : '',
    );
    writeFileSync(path.join(ticketDir, `story-${fileSlug}.md`), leaf);
  }
  writeFileSync(path.join(ticketDir, 'tickets.toml'), `${rows.join('\n')}\n`);

  // Content sync issue must initially match the local ticket body exactly.
  const localBody = await runTicketsBody(ctx, '1.3');
  await updateIssue(
    ctx.issueProject,
    ctx.issues.content.iid,
    { title: localBody.title, description: localBody.body },
    { env: ctx.issueEnv },
  );
}

async function runTicketsBody(ctx, ref) {
  const result = await runCommand(
    'uv',
    ['run', '_bmad/method/scripts/tickets.py', '--project-root', ctx.workdir, 'body', ref],
    { cwd: ctx.workdir, env: productEnv(ctx), timeoutMs: 60_000 },
  );
  if (result.status !== 0) {
    throw new OnlineError('tickets_body_failed', sanitizeText(ctx, result.stderr || result.stdout));
  }
  return JSON.parse(result.stdout);
}

async function runControlPlaneChecks(ctx, report) {
  const repoResolved = await resolveRepositoryContext({
    projectRoot: ctx.workdir,
    cwd: ctx.workdir,
    env: productEnv(ctx),
  });
  const nestedOk =
    repoResolved.code_project.pathWithNamespace === ctx.codePath &&
    repoResolved.issue_project.pathWithNamespace === ctx.issuePath &&
    repoResolved.same_host &&
    !repoResolved.same_project;
  const closing = buildClosingReference(
    repoResolved.code_project,
    repoResolved.issue_project,
    ctx.issues.primary.iid,
  );
  recordCheck(
    report,
    'nested-namespace-resolution',
    nestedOk && closing === `Closes ${ctx.issuePath}#${ctx.issues.primary.iid}`
      ? 'passed'
      : 'failed',
    {
      issue_project: repoResolved.issue_project.pathWithNamespace,
      code_project: repoResolved.code_project.pathWithNamespace,
      same_host: repoResolved.same_host,
      same_project: repoResolved.same_project,
      closing_reference: closing,
    },
  );

  const find = await runProductScript(
    ctx,
    SCRIPT_PATHS.gitlabOps,
    ['find-issue', '--project-root', ctx.workdir, '--issue', String(ctx.issues.primary.iid)],
    { env: ctx.issueEnv },
  );
  const statusIssue = await createProductIssue(ctx, {
    title: '[Story 1.0d] Status mapping smoke',
    description: '## Description\n\nStatus mapping smoke.\n',
    labels: ['story', 'backlog'],
    milestoneId: ctx.milestone.id,
  });
  const update = await runProductScript(
    ctx,
    SCRIPT_PATHS.gitlabOps,
    [
      'update-status',
      '--project-root',
      ctx.workdir,
      '--issue',
      String(statusIssue.iid),
      '--status',
      'in-progress',
      '--verify',
    ],
    { env: ctx.issueEnv },
  );
  const review = await runProductScript(
    ctx,
    SCRIPT_PATHS.gitlabOps,
    [
      'update-status',
      '--project-root',
      ctx.workdir,
      '--issue',
      String(statusIssue.iid),
      '--status',
      'review',
      '--verify',
    ],
    { env: ctx.issueEnv },
  );
  const done = await runProductScript(
    ctx,
    SCRIPT_PATHS.gitlabOps,
    [
      'update-status',
      '--project-root',
      ctx.workdir,
      '--issue',
      String(statusIssue.iid),
      '--status',
      'done',
      '--verify',
    ],
    { env: ctx.issueEnv },
  );
  const droppedIssue = await createProductIssue(ctx, {
    title: '[Story 1.0c] Dropped status smoke',
    description: '## Description\n\nDropped status smoke.\n',
    labels: ['story', 'backlog'],
    milestoneId: ctx.milestone.id,
  });
  const dropped = await runProductScript(
    ctx,
    SCRIPT_PATHS.gitlabOps,
    [
      'update-status',
      '--project-root',
      ctx.workdir,
      '--issue',
      String(droppedIssue.iid),
      '--status',
      'dropped',
      '--verify',
    ],
    { env: ctx.issueEnv },
  );
  const statusOk =
    update.json?.issue?.labels?.includes('in-progress') &&
    review.json?.issue?.labels?.includes('review') &&
    done.json?.verified?.state === 'closed' &&
    !done.json?.verified?.labels?.some((label) =>
      ['backlog', 'in-progress', 'review', 'dropped'].includes(label),
    ) &&
    dropped.json?.issue?.state === 'closed' &&
    dropped.json?.issue?.labels?.includes('dropped');
  recordCheck(
    report,
    'labels-milestones-status-mapping',
    find.json?.issue?.iid === ctx.issues.primary.iid && statusOk ? 'passed' : 'failed',
    {
      found_issue: find.json?.issue?.iid ?? null,
      in_progress_labels: update.json?.issue?.labels ?? [],
      review_labels: review.json?.issue?.labels ?? [],
      done_verified: done.json?.verified ?? null,
      dropped_labels: dropped.json?.issue?.labels ?? [],
      milestone: ctx.milestone.title,
    },
  );

  // Real issues links: relates_to parent and is_blocked_by blocker.
  const parentLink = await runProductScript(
    ctx,
    SCRIPT_PATHS.gitlabOps,
    [
      'link-issues',
      '--project-root',
      ctx.workdir,
      '--issue',
      String(ctx.issues.linkTarget.iid),
      '--target',
      `${ctx.issuePath}#${ctx.issues.epic.iid}`,
      '--link-type',
      'relates_to',
    ],
    { env: ctx.issueEnv },
  );
  const blockerLink = await runProductScript(
    ctx,
    SCRIPT_PATHS.gitlabOps,
    [
      'link-issues',
      '--project-root',
      ctx.workdir,
      '--issue',
      String(ctx.issues.linkTarget.iid),
      '--target',
      `${ctx.issuePath}#${ctx.issues.blocker.iid}`,
      '--link-type',
      'is_blocked_by',
    ],
    { env: ctx.issueEnv, allowFailure: true },
  );
  const links = await listIssueLinks(ctx.issueProject, ctx.issues.linkTarget.iid, {
    env: ctx.issueEnv,
  });
  const linkTypes = (links ?? []).map((item) => item.link_type);
  recordCheck(
    report,
    'issue-links-parent',
    parentLink.json?.ok === true && linkTypes.includes('relates_to') ? 'passed' : 'failed',
    {
      link_types: linkTypes,
      issue_iid: ctx.issues.linkTarget.iid,
    },
  );
  const blockerPresent = linkTypes.includes('is_blocked_by') || linkTypes.includes('blocks');
  if (blockerLink.status === 0 && blockerLink.json?.ok === true && blockerPresent) {
    recordCheck(report, 'issue-links-blocked-by', 'passed', {
      link_types: linkTypes,
      issue_iid: ctx.issues.linkTarget.iid,
    });
  } else if (
    blockerLink.status !== 0 &&
    blockerLink.json?.error === 'glab_api_failed' &&
    /HTTP (?:400|403)/i.test(String(blockerLink.json?.message ?? '')) &&
    !blockerPresent
  ) {
    const detail = await glabApiDetailedAttempt(
      ctx,
      ctx.tokens.issue,
      `/projects/${ctx.issueProject.encodedPath}/issues/${ctx.issues.linkTarget.iid}/links`,
      {
        method: 'POST',
        data: {
          target_project_id: ctx.issueProjectInfo.id,
          target_issue_iid: ctx.issues.blocker.iid,
          link_type: 'is_blocked_by',
        },
      },
    );
    if (isUnsupportedBlockingLinkResponse(detail)) {
      recordLimitation(report, 'issue-links-blocked-by', 'gitlab_ce_free_rejected_blocking_link', {
        http_error: blockerLink.json?.message ?? null,
        api_status: detail.status,
        api_error: detail.body?.error ?? detail.message,
        note: '产品按契约 fail-closed，没有退化为 relates_to；单元测试覆盖受支持实例上的 link_type 请求。',
      });
      recordCheck(report, 'issue-links-blocked-by-fail-closed', 'passed', {
        error: blockerLink.json?.message ?? null,
        unexpected_link_absent: !blockerPresent,
      });
    } else {
      recordCheck(report, 'issue-links-blocked-by', 'failed', {
        exit: blockerLink.status,
        error: blockerLink.json?.error ?? null,
        message: blockerLink.json?.message ?? null,
        detail_status: detail.status,
        detail_error: detail.body?.error ?? detail.message,
        link_types: linkTypes,
      });
    }
  } else {
    recordCheck(report, 'issue-links-blocked-by', 'failed', {
      exit: blockerLink.status,
      error: blockerLink.json?.error ?? null,
      message: blockerLink.json?.message ?? null,
      link_types: linkTypes,
    });
  }

  // Close one issue manually (no merged MR) and leave another open for sync/content checks.
  await updateIssue(
    ctx.issueProject,
    ctx.issues.closedNoMr.iid,
    { state_event: 'close' },
    { env: ctx.issueEnv },
  );
  const statusAfterClose = await getIssue(ctx.issueProject, ctx.issues.closedNoMr.iid, {
    env: ctx.issueEnv,
  });
  recordCheck(
    report,
    'closed-dropped-mapping',
    issueState(statusAfterClose) === 'done' ? 'passed' : 'failed',
    {
      state: statusAfterClose.state,
      mapped_state: issueState(statusAfterClose),
    },
  );
  // `tickets.py mirror` with real GitLab status (status mapping evidence).
  const mirrorPayload = JSON.stringify([
    {
      ref: '1.8',
      tracker_id: String(ctx.issues.hitl.iid),
      remote: ctx.issues.hitl.web_url,
      tracker_status: issueState(
        await getIssue(ctx.issueProject, ctx.issues.hitl.iid, { env: ctx.issueEnv }),
      ),
      assignee: 'root',
    },
  ]);
  const mirror = await runCommand(
    'uv',
    [
      'run',
      '_bmad/method/scripts/tickets.py',
      '--project-root',
      ctx.workdir,
      'mirror',
      'epic-online',
    ],
    { cwd: ctx.workdir, env: productEnv(ctx), input: mirrorPayload, timeoutMs: 60_000 },
  );
  const mirroredFile = readFileSync(
    path.join(
      ctx.workdir,
      '_bmad-output/initiative-online/tickets/epic-online/tickets/story-hitl.md',
    ),
    'utf8',
  );
  recordCheck(
    report,
    'story-store-mirror',
    mirror.status === 0 && mirroredFile.includes('tracker_status: backlog') ? 'passed' : 'failed',
    {
      mirror_exit: mirror.status,
    },
  );
  // Keep link target open for no other dependency; close it after checks so only the intentionally closed issue remains.
  await updateIssue(
    ctx.issueProject,
    ctx.issues.linkTarget.iid,
    { state_event: 'close' },
    { env: ctx.issueEnv },
  ).catch(() => {});
  await updateIssue(
    ctx.issueProject,
    ctx.issues.blocker.iid,
    { state_event: 'close' },
    { env: ctx.issueEnv },
  ).catch(() => {});
}

function initialReport(config) {
  return {
    schema_version: 1,
    ok: false,
    status: 'failed',
    started_at: new Date().toISOString(),
    finished_at: null,
    gitlab: { host: config.host },
    stages: ONLINE_STAGE_NAMES,
    checks: [],
    limitations: [],
    resources: {},
  };
}

export async function runOnlineSmoke(config) {
  const report = initialReport(config);
  const tempBase = config.workdirBase || path.join(homedir(), '.cache');
  mkdirSync(tempBase, { recursive: true, mode: 0o700 });
  const ctx = {
    config,
    host: config.host,
    prefix: config.prefix || 'bmad-glab-online',
    suffix: `${Date.now().toString(36)}`,
    secrets: new Set(),
    tempDir: mkdtempSync(path.join(tempBase, 'bmad-glab-online-')),
    rootToken: '',
    tokens: {},
    issues: {},
    askpassPath: '',
    workdir: '',
    stubCodex: '',
  };
  ctx.workdir = path.join(ctx.tempDir, 'repo');
  chmodSync(ctx.tempDir, 0o700);
  ctx.stubCodex = path.join(ctx.tempDir, 'codex-stub.sh');
  writeFileSync(ctx.stubCodex, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  chmodSync(ctx.stubCodex, 0o700);
  try {
    ctx.rootToken = readTokenFile(config.tokenFile);
    registerSecret(ctx, ctx.rootToken);
    const version = await glabApiAs(ctx, ctx.rootToken, '/version');
    const user = await glabApiAs(ctx, ctx.rootToken, '/user');
    ctx.rootUser = user;
    report.gitlab.version = version.version;
    report.gitlab.revision = version.revision ?? null;
    report.gitlab.enterprise = Boolean(version.enterprise);
    report.gitlab.plan = version.plan ?? null;
    const preflight = await runCommand('glab', ['--version'], { env: safeChildEnv(process.env) });
    recordCheck(
      report,
      'preflight',
      preflight.status === 0 && user?.username ? 'passed' : 'failed',
      {
        glab: sanitizeText(ctx, preflight.stdout, 120),
        root_user: user?.username ?? null,
        is_admin: Boolean(user?.is_admin),
      },
    );
    if (preflight.status !== 0 || !user?.username)
      throw new OnlineError('preflight_failed', 'glab or root user unavailable');
    await setupResources(ctx, report);
    await createIssues(ctx, report);
    await createLocalTicketTree(ctx);
    await setupTokenIsolation(ctx, report);
    await runControlPlaneChecks(ctx, report);
    const ciSetup = await createBranchesAndCi(ctx, report);
    ctx.mainHead = ciSetup.mainHead;

    const runner = await setupRunner(ctx, report);
    await runPipelineStateChecks(ctx, report);
    await runMrAndSyncChecks(ctx, report);
    await runSyncChecks(ctx, report);
    await runAutopilotChecks(ctx, report);
    await runTriggerAndScheduleChecks(ctx, report);
    await runModelChecks(ctx, report);
    await runOpenCodeChecks(ctx, report);
    await runWebhookRelayChecks(ctx, report);
    // The runner resource was created before CI; record its final status.
    const runnerInfo = await glabApiAttempt(ctx, ctx.rootToken, `/runners/${runner.id}`);
    if (runnerInfo.ok)
      report.resources.runner = { ...report.resources.runner, status: runnerInfo.data.status };

    report.finished_at = new Date().toISOString();
    const summary = summarizeReportStatus(report);
    report.ok = summary.ok;
    report.status = summary.status;
    report.policy_digest_demo = policyDigest(
      loadPolicy(path.join(ctx.workdir, '_bmad/custom/glab-intake.toml')),
    );
    const workspaceRemoved = cleanupTempWorkspace(ctx);
    const webhookCleanup = report.resources.webhook_runtime_cleanup;
    report.temp_workspace_removed = workspaceRemoved;
    report.resources.cleanup = {
      local_temp_workspace: workspaceRemoved ? 'removed' : 'retained',
      gitlab_resources: 'retained_temporary',
      main_cloudflared: 'retained',
      webhook_relay: webhookCleanup
        ? webhookCleanup.relay_stopped
          ? 'stopped'
          : 'retained_or_unknown'
        : 'not_started_or_skipped',
      webhook_tunnel: webhookCleanup
        ? webhookCleanup.tunnel_stopped
          ? 'stopped'
          : 'retained_or_unknown'
        : 'not_started_or_skipped',
    };
    report.workdir = workspaceRemoved ? null : ctx.workdir;
    return redactOnlineReport(report, [...ctx.secrets]);
  } catch (error) {
    const failed =
      error instanceof OnlineError
        ? error
        : new OnlineError('unexpected_error', String(error?.message || error));
    recordCheck(report, failed.code, 'failed', {
      message: sanitizeText(ctx, failed.message),
      ...failed.details,
    });
    report.finished_at = new Date().toISOString();
    report.ok = false;
    report.status = 'failed';
    const workspaceRemoved = cleanupTempWorkspace(ctx);
    report.temp_workspace_removed = workspaceRemoved;
    report.resources.cleanup = {
      local_temp_workspace: workspaceRemoved ? 'removed' : 'retained',
      gitlab_resources: 'retained_temporary',
      main_cloudflared: 'retained',
      webhook_relay: 'see_webhook_runtime_cleanup',
      webhook_tunnel: 'see_webhook_runtime_cleanup',
    };
    report.workdir = workspaceRemoved ? null : ctx.workdir;
    return redactOnlineReport(report, [...ctx.secrets]);
  } finally {
    cleanupTempWorkspace(ctx);
    ctx.secrets.clear();
  }
}

function parseArgs(argv) {
  const options = { help: false, output: '' };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--help' || token === '-h') options.help = true;
    else if (token === '--output') options.output = argv[++index] ?? '';
    else if (token === '--json') options.json = true;
    else throw new OnlineError('argument_invalid', `unknown argument: ${token}`);
  }
  return options;
}

export async function main(argv = process.argv.slice(2)) {
  try {
    const options = parseArgs(argv);
    if (options.help) {
      process.stdout.write(
        `${JSON.stringify({ ok: true, usage: 'BMAD_ONLINE_GITLAB=1 GITLAB_HOST=<host> BMAD_ONLINE_GITLAB_TOKEN_FILE=<0600-file> node scripts/online/gitlab-smoke.mjs [--output <json>]', stages: ONLINE_STAGE_NAMES }, null, 2)}\n`,
      );
      return 0;
    }
    const config = parseOnlineConfig(process.env);
    if (!config.enabled) {
      process.stdout.write(
        `${JSON.stringify({ ok: false, status: 'disabled', message: 'Set BMAD_ONLINE_GITLAB=1 and configure GITLAB_HOST plus BMAD_ONLINE_GITLAB_TOKEN_FILE.' }, null, 2)}\n`,
      );
      return 2;
    }
    if (!config.ok) {
      process.stdout.write(
        `${JSON.stringify({ ok: false, status: 'blocked', error: config.error, missing: config.missing ?? [], token_file: config.tokenFile ?? null }, null, 2)}\n`,
      );
      return 2;
    }
    const report = await runOnlineSmoke(config);
    const serialized = `${JSON.stringify(report, null, 2)}\n`;
    if (options.output) {
      mkdirSync(path.dirname(path.resolve(options.output)), { recursive: true });
      writeFileSync(options.output, serialized);
    }
    process.stdout.write(serialized);
    return report.ok ? 0 : 1;
  } catch (error) {
    process.stdout.write(
      `${JSON.stringify({ ok: false, status: 'failed', error: error.code ?? 'unexpected_error', message: String(error.message || error) }, null, 2)}\n`,
    );
    return 1;
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  process.exitCode = await main();
}
