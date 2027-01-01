import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const MAX_CAPTURE = 512 * 1024;
const SECRET_KEY_RE = /(?:TOKEN|SECRET|PASSWORD|PASSPHRASE|CREDENTIAL|PAT|_KEY$|^KEY$|API_KEY$)/i;
const ALLOWED_ARTIFACT_ROOTS = new Set([
  '_bmad-output',
  'artifacts',
  'test-artifacts',
  'qa-artifacts',
]);

export class CliError extends Error {
  constructor(message, { code = 'cli_error', exitCode = 1, details = {} } = {}) {
    super(String(message));
    this.name = 'CliError';
    this.code = code;
    this.exitCode = exitCode;
    this.details = details;
  }
}

export function redactSensitive(text, env = process.env) {
  let output = String(text ?? '');
  for (const [key, value] of Object.entries(env ?? {})) {
    if (typeof value !== 'string' || value.length < 4 || !SECRET_KEY_RE.test(key)) continue;
    output = output.split(value).join('[redacted]');
  }
  return output
    .replace(/server password \S+/g, 'server password [redacted]')
    .replace(/\bglpat-[A-Za-z0-9_-]{12,}\b/g, '[redacted-token]')
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '[redacted-token]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[redacted-token]')
    .replace(/\bsk-[A-Za-z0-9]{20,}\b/g, '[redacted-token]')
    .replace(/\bAKIA[A-Z0-9]{16,}\b/g, '[redacted-token]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [redacted]');
}

export function sanitizeSingleLine(text, env = process.env, limit = 500) {
  const clean = Array.from(redactSensitive(text, env), (char) => {
    const code = char.codePointAt(0);
    if (code === 9 || code === 10 || code === 13) return ' ';
    return code <= 31 || (code >= 127 && code <= 159) ? '?' : char;
  })
    .join('')
    .trim()
    .replace(/\s+/g, ' ');
  return clean.length > limit ? `${clean.slice(0, limit)}...` : clean;
}

function stripTomlComment(line) {
  let quote = null;
  let escaped = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (quote) {
      if (quote === '"' && escaped) {
        escaped = false;
        continue;
      }
      if (quote === '"' && char === '\\') {
        escaped = true;
        continue;
      }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === '#') return line.slice(0, index);
  }
  return line;
}

function bracketBalance(value) {
  let square = 0;
  let curly = 0;
  let quote = null;
  let escaped = false;
  for (const char of value) {
    if (quote) {
      if (quote === '"' && escaped) escaped = false;
      else if (quote === '"' && char === '\\') escaped = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === '[') square += 1;
    else if (char === ']') square -= 1;
    else if (char === '{') curly += 1;
    else if (char === '}') curly -= 1;
  }
  return { square, curly, quote };
}

function splitTopLevel(value, delimiter = ',') {
  const parts = [];
  let current = '';
  let square = 0;
  let curly = 0;
  let round = 0;
  let quote = null;
  let escaped = false;
  for (const char of value) {
    if (quote) {
      current += char;
      if (quote === '"' && escaped) escaped = false;
      else if (quote === '"' && char === '\\') escaped = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
    } else if (char === '[') {
      square += 1;
      current += char;
    } else if (char === ']') {
      square -= 1;
      current += char;
    } else if (char === '{') {
      curly += 1;
      current += char;
    } else if (char === '}') {
      curly -= 1;
      current += char;
    } else if (char === '(') {
      round += 1;
      current += char;
    } else if (char === ')') {
      round -= 1;
      current += char;
    } else if (char === delimiter && square === 0 && curly === 0 && round === 0) {
      parts.push(current);
      current = '';
    } else current += char;
  }
  if (current.trim() !== '' || parts.length > 0) parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

function splitKey(key) {
  const parts = [];
  let current = '';
  let quote = null;
  for (const char of key.trim()) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === '.') {
      parts.push(current.trim());
      current = '';
    } else current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function parseTomlValue(raw) {
  const value = raw.trim();
  if (value === '') return '';
  if (value.startsWith('"')) return JSON.parse(value);
  if (value.startsWith("'")) {
    if (!value.endsWith("'"))
      throw new CliError(`invalid TOML string: ${value}`, { code: 'toml_invalid' });
    return value.slice(1, -1);
  }
  if (value.startsWith('[')) {
    if (!value.endsWith(']'))
      throw new CliError(`unterminated TOML array: ${value}`, { code: 'toml_invalid' });
    return splitTopLevel(value.slice(1, -1)).map(parseTomlValue);
  }
  if (value.startsWith('{')) {
    if (!value.endsWith('}'))
      throw new CliError(`unterminated TOML table: ${value}`, { code: 'toml_invalid' });
    const result = {};
    for (const entry of splitTopLevel(value.slice(1, -1))) {
      const equalAt = entry.indexOf('=');
      if (equalAt < 0)
        throw new CliError(`invalid TOML inline table: ${entry}`, { code: 'toml_invalid' });
      const key = splitKey(entry.slice(0, equalAt));
      let cursor = result;
      for (const part of key.slice(0, -1)) {
        cursor[part] ??= {};
        cursor = cursor[part];
      }
      cursor[key.at(-1)] = parseTomlValue(entry.slice(equalAt + 1));
    }
    return result;
  }
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^[+-]?\d+$/.test(value)) return Number.parseInt(value, 10);
  if (/^[+-]?(?:\d+\.\d*|\d*\.\d+)$/.test(value)) return Number.parseFloat(value);
  return value;
}

export function parseToml(source) {
  const root = {};
  let current = root;
  const lines = String(source ?? '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const stripped = stripTomlComment(lines[index]).trim();
    if (!stripped) continue;
    if (stripped.startsWith('[[') && stripped.endsWith(']]')) {
      const keys = splitKey(stripped.slice(2, -2));
      let cursor = root;
      for (const key of keys.slice(0, -1)) {
        if (!cursor[key] || typeof cursor[key] !== 'object' || Array.isArray(cursor[key]))
          cursor[key] = {};
        cursor = cursor[key];
      }
      const leaf = keys.at(-1);
      cursor[leaf] ??= [];
      if (!Array.isArray(cursor[leaf])) {
        throw new CliError(`TOML array table conflicts with key ${keys.join('.')}`, {
          code: 'toml_invalid',
        });
      }
      const entry = {};
      cursor[leaf].push(entry);
      current = entry;
      continue;
    }
    if (stripped.startsWith('[') && stripped.endsWith(']')) {
      let cursor = root;
      for (const key of splitKey(stripped.slice(1, -1))) {
        if (!cursor[key] || typeof cursor[key] !== 'object' || Array.isArray(cursor[key]))
          cursor[key] = {};
        cursor = cursor[key];
      }
      current = cursor;
      continue;
    }
    const equalAt = stripped.indexOf('=');
    if (equalAt < 0) throw new CliError(`invalid TOML line: ${stripped}`, { code: 'toml_invalid' });
    const key = splitKey(stripped.slice(0, equalAt));
    let rawValue = stripped.slice(equalAt + 1).trim();
    let balance = bracketBalance(rawValue);
    while ((balance.square > 0 || balance.curly > 0 || balance.quote) && index + 1 < lines.length) {
      index += 1;
      rawValue += ` ${stripTomlComment(lines[index]).trim()}`;
      balance = bracketBalance(rawValue);
    }
    let cursor = current;
    for (const part of key.slice(0, -1)) {
      cursor[part] ??= {};
      cursor = cursor[part];
    }
    cursor[key.at(-1)] = parseTomlValue(rawValue);
  }
  return root;
}

export function runSubprocess(
  command,
  args,
  { cwd = process.cwd(), env = process.env, input, timeoutMs = 120_000 } = {},
) {
  return new Promise((resolveProcess) => {
    let child;
    try {
      child = spawn(command, args, {
        cwd,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (error) {
      resolveProcess({ status: null, signal: null, stdout: '', stderr: '', error });
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    const finish = (status, signal, error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveProcess({
        status,
        signal,
        stdout,
        stderr,
        error: timedOut
          ? new CliError(`command timed out after ${timeoutMs}ms`, { code: 'timeout' })
          : error,
      });
    };
    child.stdout.on('data', (chunk) => {
      stdout = (stdout + chunk).slice(-MAX_CAPTURE);
    });
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-MAX_CAPTURE);
    });
    child.once('error', (error) => finish(null, null, error));
    child.once('close', (code, signal) => finish(code, signal, null));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

function commandError(result, command, env) {
  const stderr = sanitizeSingleLine(result.stderr, env);
  const stdout = sanitizeSingleLine(result.stdout, env);
  return stderr || stdout || result.error?.message || `${command} exited ${result.status}`;
}

export async function runGit(args, { cwd = process.cwd(), env = process.env } = {}) {
  const result = await runSubprocess('git', args, { cwd, env });
  if (result.status !== 0) {
    throw new CliError(commandError(result, 'git', env), { code: 'git_failed', details: { args } });
  }
  return result.stdout.trim();
}

export function parseGitLabProjectRef(raw, { defaultHost = 'gitlab.com' } = {}) {
  const input = String(raw ?? '').trim();
  if (!input) throw new CliError('empty GitLab project reference', { code: 'project_invalid' });
  let host = String(defaultHost || 'gitlab.com').toLowerCase();
  let projectPath = '';
  let issueIid = null;
  if (input.includes('://')) {
    const url = new URL(input);
    host = url.host.toLowerCase();
    projectPath = decodeURIComponent(url.pathname)
      .replace(/^\/+|\/+$/g, '')
      .replace(/\.git$/, '');
    const suffix = projectPath.match(/\/-\/(?:issues|work_items|merge_requests)\/(\d+)\/?$/);
    if (suffix) {
      issueIid = Number(suffix[1]);
      projectPath = projectPath.slice(0, suffix.index);
    }
  } else if (/^git@[^:]+:.+$/.test(input)) {
    const match = input.match(/^git@([^:]+):(.+)$/);
    host = match[1].toLowerCase();
    projectPath = match[2].replace(/^\/+|\/+$/g, '').replace(/\.git$/, '');
  } else if (input.startsWith('ssh://')) {
    const url = new URL(input);
    host = url.host.toLowerCase();
    projectPath = decodeURIComponent(url.pathname)
      .replace(/^\/+|\/+$/g, '')
      .replace(/\.git$/, '');
  } else {
    const clean = input.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '');
    const parts = clean.split('/');
    if (parts.some((segment) => !segment || segment === '.' || segment === '..')) {
      throw new CliError(`unsafe GitLab project path: ${input}`, { code: 'project_invalid' });
    }
    const firstHasHostShape =
      parts.length >= 3 &&
      (parts[0].includes('.') || parts[0].includes(':') || parts[0] === 'localhost');
    if (firstHasHostShape) host = parts.shift().toLowerCase();
    projectPath = parts.join('/');
  }
  projectPath = projectPath.replace(/^\/+|\/+$/g, '');
  if (projectPath.split('/').some((segment) => segment === '.' || segment === '..' || !segment)) {
    throw new CliError(`unsafe GitLab project path: ${projectPath}`, { code: 'project_invalid' });
  }
  if (!projectPath?.includes('/')) {
    throw new CliError(`invalid GitLab project path: ${input}`, { code: 'project_invalid' });
  }
  if (!/^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:]+\])(?::\d+)?$/i.test(host)) {
    throw new CliError(`unsafe GitLab host: ${host}`, { code: 'project_invalid' });
  }
  if (!/^[A-Za-z0-9_.~-]+(?:\/[A-Za-z0-9_.~-]+)+$/.test(projectPath)) {
    throw new CliError(`unsafe GitLab project path: ${projectPath}`, { code: 'project_invalid' });
  }
  return {
    host,
    pathWithNamespace: projectPath,
    encodedPath: encodeURIComponent(projectPath),
    webUrl: `https://${host}/${projectPath}`,
    key: `${host}/${projectPath}`,
    issueIid,
  };
}

export function sameProject(left, right) {
  return Boolean(
    left &&
      right &&
      left.host?.toLowerCase() === right.host?.toLowerCase() &&
      left.pathWithNamespace?.toLowerCase() === right.pathWithNamespace?.toLowerCase(),
  );
}

export function sameHost(left, right) {
  return Boolean(left?.host && right?.host && left.host.toLowerCase() === right.host.toLowerCase());
}

export function issueUrl(project, iid) {
  return `${project.webUrl}/-/issues/${iid}`;
}

export function mrUrl(project, iid) {
  return `${project.webUrl}/-/merge_requests/${iid}`;
}

export function projectDisplay(project) {
  return `${project.host}/${project.pathWithNamespace}`;
}

export function requireSameHost(codeProject, issueProject) {
  if (!sameHost(codeProject, issueProject)) {
    throw new CliError(
      'cross-host GitLab issue closing is unsupported: ' +
        projectDisplay(codeProject) +
        ' -> ' +
        projectDisplay(issueProject),
      { code: 'cross_host_unsupported', exitCode: 2 },
    );
  }
}

export function buildClosingReference(codeProject, issueProject, iid) {
  requireSameHost(codeProject, issueProject);
  if (!Number.isInteger(Number(iid)) || Number(iid) <= 0) {
    throw new CliError(`invalid issue IID: ${iid}`, { code: 'issue_iid_invalid' });
  }
  return sameProject(codeProject, issueProject)
    ? `Closes #${Number(iid)}`
    : `Closes ${issueProject.pathWithNamespace}#${Number(iid)}`;
}

export function parseClosingReferences(text, codeProject, issueProject) {
  const source = String(text ?? '');
  const refs = new Set();
  const keyword =
    '(?:close[sd]?|closing|fix(?:e[sd]|ing)?|resolv(?:e[sd]?|ing)|implement(?:s|ed|ing)?)';
  const crossRe = new RegExp(`\\b${keyword}\\s+(?:issues?\\s+)?([A-Za-z0-9_.~/-]+)#(\\d+)`, 'gi');
  for (const match of source.matchAll(crossRe)) {
    refs.add(`${match[1].toLowerCase()}#${Number(match[2])}`);
  }
  const localRe = new RegExp(`\\b${keyword}\\s+(?:issues?\\s+)?#(\\d+)`, 'gi');
  for (const match of source.matchAll(localRe)) {
    refs.add(`${codeProject.pathWithNamespace.toLowerCase()}#${Number(match[1])}`);
  }
  const expected = `${issueProject.pathWithNamespace.toLowerCase()}#${Number(issueProject.issueIid)}`;
  return { matchesExpected: refs.has(expected), refs: [...refs], expected };
}

export function parseIssueRemote(remote) {
  if (!remote) return null;
  try {
    return parseGitLabProjectRef(remote);
  } catch {
    return null;
  }
}

function resolvePlaceholders(value, projectRoot) {
  if (typeof value !== 'string') return value;
  return value
    .replaceAll('{project-root}', projectRoot)
    .replaceAll('{directory_name}', path.basename(projectRoot));
}

export function findProjectRoot(start = process.cwd()) {
  let current = path.resolve(start);
  while (true) {
    if (existsSync(path.join(current, '_bmad'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

export function readFrontmatterValue(filePath, key) {
  if (!filePath || !existsSync(filePath)) return '';
  const text = readFileSync(filePath, 'utf8');
  if (!text.startsWith('---\n')) return '';
  const end = text.indexOf('\n---\n', 4);
  if (end < 0) return '';
  const match = text.slice(4, end).match(new RegExp(`^${key}:\\s*(.*)$`, 'm'));
  if (!match) return '';
  const raw = match[1].trim();
  if (raw.startsWith('"')) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw.replace(/^"|"$/g, '');
    }
  }
  if (raw.startsWith("'") && raw.endsWith("'")) return raw.slice(1, -1);
  return raw;
}

export function resolveTicketFilePath(outputFolder, row) {
  if (row?.story_file && existsSync(row.story_file)) return row.story_file;
  if (!row?.file || !outputFolder || !existsSync(outputFolder)) return '';
  const wanted = String(row.file);
  const matches = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const target = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '.archive' || entry.name === '.bmad-glab') continue;
        walk(target);
      } else if (entry.isFile() && entry.name === wanted) {
        matches.push(target);
      }
    }
  };
  walk(outputFolder);
  return (
    matches.find((file) => row.epic && file.includes(path.sep + row.epic + path.sep)) ??
    matches[0] ??
    ''
  );
}

function readTomlIfExists(filePath) {
  return existsSync(filePath) ? parseToml(readFileSync(filePath, 'utf8')) : {};
}

export async function resolveCodeProject({ cwd = process.cwd(), env = process.env } = {}) {
  if (env.CI_PROJECT_PATH && env.CI_SERVER_HOST) {
    return parseGitLabProjectRef(`${env.CI_SERVER_HOST}/${env.CI_PROJECT_PATH}`);
  }
  let remote;
  try {
    remote = await runGit(['config', '--get', 'remote.origin.url'], { cwd, env });
  } catch {
    remote = await runGit(['remote', 'get-url', 'origin'], { cwd, env });
  }
  return parseGitLabProjectRef(remote, { defaultHost: env.GITLAB_HOST || 'gitlab.com' });
}

export async function resolveRepositoryContext({
  projectRoot,
  cwd = projectRoot ?? process.cwd(),
  env = process.env,
  allowUnconfigured = false,
} = {}) {
  const root = path.resolve(projectRoot || findProjectRoot(cwd) || '');
  if (!root || !existsSync(path.join(root, '_bmad'))) {
    throw new CliError('BMAD project root not found', { code: 'bmad_missing', exitCode: 2 });
  }
  const config = readTomlIfExists(path.join(root, '_bmad/config.toml'));
  const customConfig = readTomlIfExists(path.join(root, '_bmad/custom/config.toml'));
  const storeConfigPath = path.join(root, '_bmad/custom/ticketing-store-config.toml');
  const storeConfig = readTomlIfExists(storeConfigPath);
  const store = storeConfig.tickets?.store ?? '';
  const codeProject = await resolveCodeProject({ cwd, env });
  const configuredRepo = storeConfig.tickets?.repo ?? '';
  const projectHost = storeConfig.tickets?.host || codeProject.host;
  const issueProject = configuredRepo
    ? parseGitLabProjectRef(configuredRepo, { defaultHost: projectHost })
    : codeProject;
  if (store !== 'gitlab' && !allowUnconfigured) {
    throw new CliError(
      'GitLab ticket store is not configured (found ' +
        (store || 'none') +
        '); run bmad-glab-story-init',
      { code: 'store_unconfigured', exitCode: 2 },
    );
  }
  if (!allowUnconfigured && !sameHost(codeProject, issueProject)) {
    throw new CliError('GitLab issue and code projects must share one host', {
      code: 'cross_host_unsupported',
      exitCode: 2,
    });
  }
  const outputFolder = resolvePlaceholders(
    config.core?.output_folder ?? customConfig.core?.output_folder ?? '{project-root}/_bmad-output',
    root,
  );
  const worktreeRoot = resolvePlaceholders(
    config.modules?.['bmad-glab']?.worktree_root ??
      customConfig.modules?.['bmad-glab']?.worktree_root ??
      '{project-root}/../{directory_name}-worktrees',
    root,
  );
  const teaArtifacts = resolvePlaceholders(
    config.modules?.tea?.test_artifacts ?? '{project-root}/_bmad-output/test-artifacts',
    root,
  );
  let branch = '';
  try {
    branch = await runGit(['branch', '--show-current'], { cwd, env });
  } catch {
    branch = '';
  }
  return {
    project_root: root,
    output_folder: outputFolder,
    worktree_root: worktreeRoot,
    tea_artifacts: teaArtifacts,
    store,
    repo_configured: Boolean(configuredRepo),
    code_project: codeProject,
    issue_project: issueProject,
    same_project: sameProject(codeProject, issueProject),
    same_host: sameHost(codeProject, issueProject),
    repo_flag: issueProject.pathWithNamespace,
    branch,
    ticket_key: branch.startsWith('story/') ? branch.slice('story/'.length) : '',
    store_config: storeConfig,
    config,
  };
}

function scopedGlabEnv(project, tokenKind, env) {
  const result = { ...env };
  for (const key of [
    'GLAB_TOKEN',
    'CI_JOB_TOKEN',
    'GH_TOKEN',
    'GITHUB_TOKEN',
    'BMAD_GITLAB_ISSUE_TOKEN',
    'BMAD_GITLAB_CODE_TOKEN',
    'BMAD_GITLAB_SYNC_TOKEN',
    'TICKET_ISSUE_TOKEN',
    'DEEPSEEK_API_KEY',
    'TRIAGE_API_KEY',
    'EXTERNAL_FEEDBACK_API_KEY',
    'OPENAI_API_KEY',
    'ANTHROPIC_API_KEY',
    'GEMINI_API_KEY',
  ]) {
    delete result[key];
  }
  let token = '';
  if (tokenKind === 'issue') token = env.BMAD_GITLAB_ISSUE_TOKEN || env.TICKET_ISSUE_TOKEN || '';
  else if (tokenKind === 'sync') token = env.BMAD_GITLAB_SYNC_TOKEN || '';
  else if (tokenKind === 'code') token = env.BMAD_GITLAB_CODE_TOKEN || '';
  if (!token) token = env.GITLAB_TOKEN || env.GLAB_TOKEN || '';
  if (token) result.GITLAB_TOKEN = token;
  if (project?.host) result.GITLAB_HOST = project.host;
  return result;
}

export async function glabApi(
  endpoint,
  {
    method = 'GET',
    data,
    project,
    tokenKind = 'code',
    env = process.env,
    cwd = process.cwd(),
    timeoutMs = 120_000,
    raw = false,
  } = {},
) {
  const normalized = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const args = ['api', '--method', method.toUpperCase(), normalized];
  let input;
  if (data !== undefined) {
    args.push('--header', 'Content-Type: application/json', '--input', '-');
    input = JSON.stringify(data);
  }
  const result = await runSubprocess('glab', args, {
    cwd,
    env: scopedGlabEnv(project, tokenKind, env),
    input,
    timeoutMs,
  });
  if (result.status !== 0) {
    const message = commandError(result, 'glab api', env);
    const exitCode = /403|404|forbidden|not found/i.test(message) ? 2 : 1;
    throw new CliError(message, {
      code: 'glab_api_failed',
      exitCode,
      details: { method: method.toUpperCase(), endpoint: normalized },
    });
  }
  if (raw) return result.stdout;
  if (!result.stdout.trim()) return null;
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new CliError('glab api returned non-JSON output', {
      code: 'glab_invalid_json',
      details: { endpoint: normalized },
    });
  }
}

export async function getIssue(project, iid, options = {}) {
  return glabApi(`/projects/${project.encodedPath}/issues/${iid}`, {
    ...options,
    project,
    tokenKind: 'issue',
  });
}

export async function listIssues(project, query = {}, options = {}) {
  const params = new URLSearchParams({ per_page: '100', state: query.state ?? 'opened' });
  if (query.labels) params.set('labels', query.labels);
  if (query.milestone) params.set('milestone', query.milestone);
  if (query.search) params.set('search', query.search);
  return glabApi(`/projects/${project.encodedPath}/issues?${params}`, {
    ...options,
    project,
    tokenKind: 'issue',
  });
}

export async function createIssue(project, payload, options = {}) {
  return glabApi(`/projects/${project.encodedPath}/issues`, {
    ...options,
    method: 'POST',
    data: payload,
    project,
    tokenKind: 'issue',
  });
}

export async function updateIssue(project, iid, payload, options = {}) {
  return glabApi(`/projects/${project.encodedPath}/issues/${iid}`, {
    ...options,
    method: 'PUT',
    data: payload,
    project,
    tokenKind: 'issue',
  });
}

export async function listIssueNotes(project, iid, options = {}) {
  return glabApi(`/projects/${project.encodedPath}/issues/${iid}/notes?sort=asc&per_page=100`, {
    ...options,
    project,
    tokenKind: 'issue',
  });
}

export async function addIssueNote(project, iid, body, options = {}) {
  return glabApi(`/projects/${project.encodedPath}/issues/${iid}/notes`, {
    ...options,
    method: 'POST',
    data: { body },
    project,
    tokenKind: 'issue',
  });
}

export async function listIssueLinks(project, iid, options = {}) {
  return glabApi(`/projects/${project.encodedPath}/issues/${iid}/links`, {
    ...options,
    project,
    tokenKind: 'issue',
  });
}

export async function createIssueLink(
  project,
  iid,
  targetProject,
  targetIid,
  linkType,
  options = {},
) {
  if (!['relates_to', 'blocks', 'is_blocked_by'].includes(linkType)) {
    throw new CliError(`unsupported issue link type: ${linkType}`, { code: 'link_type_invalid' });
  }
  return glabApi(`/projects/${project.encodedPath}/issues/${iid}/links`, {
    ...options,
    method: 'POST',
    data: {
      target_project_id: targetProject.encodedPath,
      target_issue_iid: Number(targetIid),
      link_type: linkType,
    },
    project,
    tokenKind: 'issue',
  });
}

export async function listMilestones(project, options = {}) {
  return glabApi(`/projects/${project.encodedPath}/milestones?state=all&per_page=100`, {
    ...options,
    project,
    tokenKind: 'issue',
  });
}

export async function ensureMilestone(project, title, description = '', options = {}) {
  const milestones = await listMilestones(project, options);
  const existing = milestones.find((item) => item.title === title);
  if (existing) return { milestone: existing, created: false };
  const milestone = await glabApi(`/projects/${project.encodedPath}/milestones`, {
    ...options,
    method: 'POST',
    data: { title, description },
    project,
    tokenKind: 'issue',
  });
  return { milestone, created: true };
}

export async function listClosedByMergeRequests(project, iid, options = {}) {
  return glabApi(`/projects/${project.encodedPath}/issues/${iid}/closed_by`, {
    ...options,
    project,
    tokenKind: 'issue',
  });
}

export async function getMergeRequest(project, iid, options = {}) {
  return glabApi(`/projects/${project.encodedPath}/merge_requests/${iid}`, {
    ...options,
    project,
    tokenKind: 'code',
  });
}

export async function listMergeRequests(project, query = {}, options = {}) {
  const params = new URLSearchParams({ per_page: '100', scope: 'all' });
  if (query.sourceBranch) params.set('source_branch', query.sourceBranch);
  if (query.state) params.set('state', query.state);
  return glabApi(`/projects/${project.encodedPath}/merge_requests?${params}`, {
    ...options,
    project,
    tokenKind: 'code',
  });
}

export async function createMergeRequest(project, payload, options = {}) {
  return glabApi(`/projects/${project.encodedPath}/merge_requests`, {
    ...options,
    method: 'POST',
    data: payload,
    project,
    tokenKind: 'code',
  });
}

export async function updateMergeRequest(project, iid, payload, options = {}) {
  return glabApi(`/projects/${project.encodedPath}/merge_requests/${iid}`, {
    ...options,
    method: 'PUT',
    data: payload,
    project,
    tokenKind: 'code',
  });
}

export async function mergeMergeRequest(project, iid, sha, options = {}) {
  return glabApi(`/projects/${project.encodedPath}/merge_requests/${iid}/merge`, {
    ...options,
    method: 'PUT',
    data: { sha },
    project,
    tokenKind: 'code',
  });
}

export async function listPipelines(project, sha, options = {}) {
  const params = new URLSearchParams({ sha, per_page: '20', order_by: 'id', sort: 'desc' });
  return glabApi(`/projects/${project.encodedPath}/pipelines?${params}`, {
    ...options,
    project,
    tokenKind: 'code',
  });
}

export async function listPipelineJobs(project, pipelineId, options = {}) {
  return glabApi(
    '/projects/' +
      project.encodedPath +
      '/pipelines/' +
      pipelineId +
      '/jobs?per_page=100&include_retried=true',
    { ...options, project, tokenKind: 'code' },
  );
}

export async function listPipelineBridges(project, pipelineId, options = {}) {
  return glabApi(`/projects/${project.encodedPath}/pipelines/${pipelineId}/bridges?per_page=100`, {
    ...options,
    project,
    tokenKind: 'code',
  });
}

export function mapAccessLevel(accessLevel) {
  if (accessLevel >= 50) return 'owner';
  if (accessLevel >= 40) return 'maintainer';
  if (accessLevel >= 30) return 'developer';
  if (accessLevel >= 20) return 'reporter';
  if (accessLevel >= 10) return 'guest';
  return 'none';
}

export async function getAuthorRole(project, userId, options = {}) {
  let projectMember = null;
  try {
    projectMember = await glabApi(
      `/projects/${project.encodedPath}/members/all/${Number(userId)}`,
      { ...options, project, tokenKind: 'issue' },
    );
  } catch (error) {
    if (!/404|not found/i.test(error.message)) throw error;
  }
  if (projectMember?.access_level) {
    return {
      role: mapAccessLevel(projectMember.access_level),
      access_level: projectMember.access_level,
    };
  }
  const projectInfo = await glabApi(`/projects/${project.encodedPath}`, {
    ...options,
    project,
    tokenKind: 'issue',
  });
  const groupId = projectInfo?.namespace?.id;
  if (groupId) {
    try {
      const groupMember = await glabApi(`/groups/${groupId}/members/all/${Number(userId)}`, {
        ...options,
        project,
        tokenKind: 'issue',
      });
      if (groupMember?.access_level) {
        return {
          role: mapAccessLevel(groupMember.access_level),
          access_level: groupMember.access_level,
        };
      }
    } catch (error) {
      if (!/404|not found/i.test(error.message)) throw error;
    }
  }
  return { role: 'none', access_level: 0 };
}

export const DEFAULT_STATUS_LABELS = Object.freeze({
  backlog: 'backlog',
  'in-progress': 'in-progress',
  review: 'review',
  dropped: 'dropped',
});

export function issueState(issue, statusLabels = DEFAULT_STATUS_LABELS) {
  if (!issue || typeof issue !== 'object') return 'unknown';
  const labels = new Set((issue.labels ?? []).map((label) => String(label).toLowerCase()));
  if (issue.state === 'closed') {
    return labels.has(statusLabels.dropped.toLowerCase()) ? 'dropped' : 'done';
  }
  for (const status of ['review', 'in-progress', 'backlog']) {
    if (labels.has(statusLabels[status].toLowerCase())) return status;
  }
  return 'unknown';
}

export function statusLabelMutation(currentLabels, desired, statusLabels = DEFAULT_STATUS_LABELS) {
  if (!['backlog', 'in-progress', 'review', 'done', 'dropped'].includes(desired)) {
    throw new CliError(`unsupported status: ${desired}`, { code: 'status_invalid' });
  }
  const current = new Set(currentLabels ?? []);
  for (const label of [
    statusLabels.backlog,
    statusLabels['in-progress'],
    statusLabels.review,
    statusLabels.dropped,
  ]) {
    current.delete(label);
  }
  let stateEvent = null;
  if (desired === 'dropped') {
    current.add(statusLabels.dropped);
    stateEvent = 'close';
  } else if (desired === 'done') stateEvent = 'close';
  else {
    current.add(statusLabels[desired]);
    stateEvent = 'reopen';
  }
  return { labels: [...current], state_event: stateEvent };
}

function normalizeJobs(jobs, bridges = []) {
  return [...(Array.isArray(jobs) ? jobs : []), ...(Array.isArray(bridges) ? bridges : [])].map(
    (job) => ({
      id: job.id,
      name: sanitizeSingleLine(job.name ?? 'unnamed job', {}, 120),
      status: String(job.status ?? 'unknown').toLowerCase(),
      web_url: /^https?:\/\//i.test(job.web_url ?? '') ? job.web_url : '',
      allow_failure: Boolean(job.allow_failure),
      downstream_pipeline: job.downstream_pipeline ?? null,
    }),
  );
}

export function evaluateMrPipeline(mr, jobs = [], bridges = [], { timedOut = false } = {}) {
  if (timedOut)
    return { state: 'timeout', pipeline_id: mr?.head_pipeline?.id ?? null, failed_jobs: [] };
  const pipeline = mr?.head_pipeline ?? null;
  const normalized = normalizeJobs(jobs, bridges);
  if (!pipeline || normalized.length === 0) {
    return {
      state: 'no-checks',
      pipeline_id: pipeline?.id ?? null,
      failed_jobs: [],
      reason: pipeline ? 'no_jobs' : 'no_pipeline',
    };
  }
  const failedStatuses = new Set(['failed', 'canceled', 'cancelled', 'timed_out']);
  const pendingStatuses = new Set([
    'created',
    'waiting_for_resource',
    'preparing',
    'pending',
    'running',
    'scheduled',
    'manual',
    'canceling',
    'cancelling',
  ]);
  const failed = normalized.filter((job) => failedStatuses.has(job.status));
  if (failed.length > 0) {
    return {
      state: failed.some((job) => job.status === 'timed_out') ? 'timeout' : 'failed',
      pipeline_id: pipeline.id,
      pipeline_status: pipeline.status,
      failed_jobs: failed.slice(0, 20),
    };
  }
  const pending = normalized.filter((job) => pendingStatuses.has(job.status) && !job.allow_failure);
  if (pending.length > 0) {
    return {
      state: 'pending',
      pipeline_id: pipeline.id,
      pipeline_status: pipeline.status,
      pending_jobs: pending.slice(0, 20),
      failed_jobs: [],
    };
  }
  const success = normalized.filter((job) => job.status === 'success');
  if (success.length > 0 || String(pipeline.status).toLowerCase() === 'success') {
    return {
      state: 'green',
      pipeline_id: pipeline.id,
      pipeline_status: pipeline.status,
      failed_jobs: [],
    };
  }
  return {
    state: 'no-checks',
    pipeline_id: pipeline.id,
    pipeline_status: pipeline.status,
    failed_jobs: [],
    reason: 'no_successful_jobs',
  };
}

export async function checkMergeRequestCi(
  codeProject,
  mrIid,
  { env = process.env, cwd = process.cwd(), waitSeconds = 0, pollMs = 2000 } = {},
) {
  if (!Number.isFinite(waitSeconds) || waitSeconds < 0 || waitSeconds > 60) {
    throw new CliError('waitSeconds must be between 0 and 60', { code: 'argument_invalid' });
  }
  const deadline = Date.now() + waitSeconds * 1000;
  let last = null;
  while (true) {
    const mr = await getMergeRequest(codeProject, mrIid, { env, cwd });
    const pipeline = mr.head_pipeline;
    if (!pipeline) last = evaluateMrPipeline(mr, [], []);
    else {
      const [jobs, bridges] = await Promise.all([
        listPipelineJobs(codeProject, pipeline.id, { env, cwd }),
        listPipelineBridges(codeProject, pipeline.id, { env, cwd }).catch(() => []),
      ]);
      last = evaluateMrPipeline(mr, jobs, bridges);
    }
    if (last.state !== 'pending' || Date.now() >= deadline) break;
    await new Promise((resolveWait) =>
      setTimeout(resolveWait, Math.min(pollMs, deadline - Date.now())),
    );
  }
  if (last.state === 'pending' && waitSeconds > 0 && Date.now() >= deadline) {
    last = { ...last, state: 'timeout' };
  }
  return { mr_iid: Number(mrIid), ...last };
}

export async function verifyMergedMrProof({
  codeProject,
  issueProject,
  issueIid,
  issue,
  env = process.env,
  cwd = process.cwd(),
}) {
  if (issue?.state !== 'closed' || issueState(issue) === 'dropped') {
    return { verified: false, reason: 'issue_not_closed_done' };
  }
  const codeInfo = await glabApi(`/projects/${codeProject.encodedPath}`, {
    env,
    cwd,
    project: codeProject,
    tokenKind: 'code',
  });
  const closedBy = await listClosedByMergeRequests(issueProject, issueIid, { env, cwd });
  for (const candidate of closedBy ?? []) {
    if (candidate.state !== 'merged' || !candidate.merged_at) continue;
    if (
      candidate.source_project_id &&
      candidate.target_project_id &&
      candidate.source_project_id !== candidate.target_project_id
    )
      continue;
    const detail = await getMergeRequest(codeProject, candidate.iid, { env, cwd });
    if (detail.state !== 'merged' || !detail.merged_at) continue;
    if (
      detail.source_project_id &&
      detail.target_project_id &&
      detail.source_project_id !== detail.target_project_id
    )
      continue;
    if (detail.target_branch !== codeInfo.default_branch) continue;
    if (!String(detail.source_branch ?? '').startsWith('story/')) continue;
    const closing = parseClosingReferences(detail.description, codeProject, {
      ...issueProject,
      issueIid,
    });
    if (!closing.matchesExpected) continue;
    return {
      verified: true,
      mr_iid: detail.iid,
      mr_url: detail.web_url || mrUrl(codeProject, detail.iid),
      source_branch: detail.source_branch,
      head_sha: detail.sha || detail.merge_commit_sha || '',
      target_branch: detail.target_branch,
    };
  }
  return { verified: false, reason: 'no_merged_closing_mr' };
}

export function globToRegExp(glob) {
  let source = '';
  const value = String(glob);
  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    if (char === '*') {
      if (value[index + 1] === '*') {
        source += '.*';
        index += 1;
      } else source += '[^/]*';
    } else if ('.+^$(){}|[]\\'.includes(char)) source += `\\${char}`;
    else source += char;
  }
  return new RegExp(`^${source}$`);
}

export function validateChangedPaths(
  paths,
  { maxChangedFiles = 40, allowedPaths = [], forbidPaths = [] },
) {
  const normalized = (paths ?? []).map((item) => String(item).replaceAll('\\', '/'));
  if (normalized.length > maxChangedFiles) {
    return {
      ok: false,
      reason: 'too_many_changed_files',
      files: normalized.length,
      max: maxChangedFiles,
    };
  }
  const allow = allowedPaths.map(globToRegExp);
  const forbid = forbidPaths.map(globToRegExp);
  for (const file of normalized) {
    if (forbid.some((pattern) => pattern.test(file)))
      return { ok: false, reason: 'forbidden_path', path: file };
    if (allow.length > 0 && !allow.some((pattern) => pattern.test(file))) {
      return { ok: false, reason: 'path_not_allowed', path: file };
    }
  }
  return { ok: true, files: normalized };
}

export function artifactContainment(projectRoot, artifactPath) {
  const realRoot = path.resolve(projectRoot);
  const resolved = path.resolve(realRoot, artifactPath.replaceAll('{project-root}', realRoot));
  const relative = path.relative(realRoot, resolved);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new CliError('TEA artifact root escapes the project root', {
      code: 'tea_artifact_outside_project',
      exitCode: 2,
    });
  }
  const top = relative.split(path.sep)[0];
  if (!ALLOWED_ARTIFACT_ROOTS.has(top)) {
    throw new CliError(`TEA artifact root must be an isolated artifact directory, got ${top}`, {
      code: 'tea_artifact_unsafe_root',
      exitCode: 2,
    });
  }
  if (relative.includes('initiative-') || relative.includes('test-artifacts/..')) {
    throw new CliError('TEA artifacts cannot live in a ticket tree or escape through traversal', {
      code: 'tea_artifact_unsafe_root',
      exitCode: 2,
    });
  }
  return resolved;
}

export function writeJson(stream, value) {
  stream.write(`${JSON.stringify(value, null, 2)}\n`);
}

export async function runCliMain(main, argv = process.argv.slice(2)) {
  try {
    const result = await main(argv);
    const exitCode = Number.isInteger(result?.exitCode) ? result.exitCode : 0;
    const output = result && typeof result === 'object' ? { ...result } : result;
    if (output && typeof output === 'object') delete output.exitCode;
    writeJson(process.stdout, output);
    return exitCode;
  } catch (error) {
    const normalized =
      error instanceof CliError
        ? error
        : new CliError(error instanceof Error ? error.message : String(error), {
            code: error?.code || 'unexpected_error',
            exitCode: error?.exitCode || (error?.code === 'isolation_failed' ? 2 : 1),
          });
    writeJson(process.stdout, {
      ok: false,
      error: normalized.code,
      message: sanitizeSingleLine(normalized.message),
      ...(Object.keys(normalized.details ?? {}).length ? { details: normalized.details } : {}),
    });
    return normalized.exitCode;
  }
}
