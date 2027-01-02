#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  CliError,
  getIssue,
  parseIssueRemote,
  readFrontmatterValue,
  resolveRepositoryContext,
  resolveTicketFilePath,
  runCliMain,
  runSubprocess,
  sameProject,
  sanitizeSingleLine,
  statusTickets,
  updateIssue,
} from '../../bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const next = () => {
      const value = argv[++index];
      if (!value)
        throw new CliError(`missing value for ${token}`, { code: 'argument_invalid', exitCode: 2 });
      return value;
    };
    if (token === '--project-root') options.projectRoot = next();
    else if (token === '--container') options.container = next();
    else if (token === '--ticket') options.ticket = next();
    else if (token === '--state-file') options.stateFile = next();
    else if (token === '--dry-run') options.dryRun = true;
    else if (token === '--check') options.check = true;
    else if (token === '--allow-external-update') options.allowExternalUpdate = true;
    else if (token === '--help' || token === '-h') options.help = true;
    else
      throw new CliError(`unknown argument: ${token}`, { code: 'argument_invalid', exitCode: 2 });
  }
  return options;
}

function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

const CONTENT_STATE_VERSION = 2;

function normalizeContentBody(value) {
  // GitLab normalizes line endings and strips trailing whitespace from descriptions.
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .trimEnd();
}

function contentHash(title, body) {
  return sha256(`${title}\n${normalizeContentBody(body)}`);
}

async function ticketsJson(projectRoot, args) {
  const result = await runSubprocess(
    'uv',
    ['run', '_bmad/method/scripts/tickets.py', '--project-root', projectRoot, ...args],
    { cwd: projectRoot, timeoutMs: 60_000 },
  );
  if (result.status !== 0) {
    throw new CliError(result.stderr.trim() || result.stdout.trim() || 'tickets.py failed', {
      code: 'tickets_failed',
      exitCode: 2,
    });
  }
  return JSON.parse(result.stdout);
}

function readState(filePath) {
  if (!existsSync(filePath)) return { version: CONTENT_STATE_VERSION, issues: {} };
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    if (parsed?.version !== CONTENT_STATE_VERSION || !parsed.issues) {
      return { version: CONTENT_STATE_VERSION, issues: {} };
    }
    return parsed;
  } catch {
    throw new CliError('content sync state file is not valid JSON', {
      code: 'state_invalid',
      exitCode: 2,
    });
  }
}

function writeState(filePath, state) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(state, null, 2)}\n`);
}

function externalFeedbackIsolated(row, filePath) {
  if (row.feedback_accepted === true) return true;
  const pathToRead = filePath || row.story_file;
  if (!pathToRead || !existsSync(pathToRead)) return false;
  const text = readFileSync(pathToRead, 'utf8');
  return /^feedback_accepted:\s*true\s*$/m.test(text) || text.includes('bmad-glab-feedback:accept');
}

export async function syncIssueContent(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    return {
      ok: true,
      usage:
        'sync-issue-content.mjs [--project-root <dir>] [--ticket <ref>] [--container <dir>] [--dry-run|--check] [--state-file <path>]',
    };
  }
  const context = await resolveRepositoryContext({ projectRoot: options.projectRoot });
  const statePath = path.resolve(
    options.stateFile ??
      path.join(context.project_root, '_bmad-output/.bmad-glab/issue-content-state.json'),
  );
  const state = readState(statePath);
  const status = await ticketsJson(context.project_root, [
    'status',
    ...(options.container ? [options.container] : []),
  ]);
  const allRows = statusTickets(status);
  const seenTrackers = new Map();
  for (const row of allRows) {
    if (!row.tracker_id) continue;
    const trackerId = String(row.tracker_id);
    if (seenTrackers.has(trackerId)) {
      throw new CliError(`multiple local tickets claim tracker_id ${trackerId}`, {
        code: 'duplicate_tracker_id',
        exitCode: 2,
        details: { tracker_id: trackerId, first: seenTrackers.get(trackerId), duplicate: row.ref },
      });
    }
    seenTrackers.set(trackerId, row.ref);
  }
  const rows = allRows.filter(
    (row) => !options.ticket || String(row.ref) === String(options.ticket),
  );
  if (options.ticket && rows.length === 0) {
    throw new CliError(`ticket not found: ${options.ticket}`, {
      code: 'ticket_not_found',
      exitCode: 2,
    });
  }
  const items = [];
  const prepared = [];
  for (const row of rows) {
    const remoteUrl =
      row.remote ||
      readFrontmatterValue(resolveTicketFilePath(context.output_folder, row), 'remote');
    if (!row.tracker_id || !remoteUrl) {
      items.push({ ref: row.ref, status: 'skipped', reason: 'unadmitted' });
      continue;
    }
    const parsed = parseIssueRemote(remoteUrl);
    if (
      !parsed ||
      !sameProject(parsed, context.issue_project) ||
      String(parsed.issueIid) !== String(row.tracker_id)
    ) {
      items.push({ ref: row.ref, status: 'error', reason: 'remote_mismatch' });
      continue;
    }
    if (
      externalFeedbackIsolated(row, resolveTicketFilePath(context.output_folder, row)) &&
      !options.allowExternalUpdate
    ) {
      items.push({ ref: row.ref, status: 'conflict', reason: 'external_feedback_source_isolated' });
      continue;
    }
    const body = await ticketsJson(context.project_root, [
      'body',
      ...(options.container ? [options.container] : []),
      row.ref,
    ]);
    const issue = await getIssue(context.issue_project, Number(row.tracker_id));
    const local = { title: body.title, body: body.body, hash: contentHash(body.title, body.body) };
    const remote = {
      title: issue.title,
      body: issue.description ?? '',
      hash: contentHash(issue.title, issue.description ?? ''),
    };
    const key = `${context.issue_project.key}#${row.tracker_id}`;
    const previous = state.issues[key];
    if (local.hash === remote.hash) {
      items.push({ ref: row.ref, issue: Number(row.tracker_id), status: 'noop' });
      state.issues[key] = {
        title_sha256:
          local.hash === remote.hash ? sha256(local.title) : (previous?.title_sha256 ?? ''),
        remote_sha256: remote.hash,
        local_sha256: local.hash,
        updated_at: new Date().toISOString(),
      };
      continue;
    }
    if (!previous?.remote_sha256 || !previous.local_sha256) {
      items.push({
        ref: row.ref,
        issue: Number(row.tracker_id),
        status: 'conflict',
        reason: 'baseline_missing',
      });
      continue;
    }
    const remoteChanged = remote.hash !== previous.remote_sha256;
    const localChanged = local.hash !== previous.local_sha256;
    if (remoteChanged && localChanged) {
      items.push({
        ref: row.ref,
        issue: Number(row.tracker_id),
        status: 'conflict',
        reason: 'both_changed',
      });
      continue;
    }
    if (remoteChanged) {
      items.push({
        ref: row.ref,
        issue: Number(row.tracker_id),
        status: 'conflict',
        reason: 'remote_edited',
      });
      continue;
    }
    if (!localChanged) {
      items.push({ ref: row.ref, issue: Number(row.tracker_id), status: 'noop' });
      continue;
    }
    items.push({
      ref: row.ref,
      issue: Number(row.tracker_id),
      status: 'update',
      local_sha256: local.hash,
      remote_sha256: remote.hash,
    });
    prepared.push({ row, issue, local, remote, key });
  }
  const conflicts = items.filter((item) => item.status === 'conflict' || item.status === 'error');
  const updates = items.filter((item) => item.status === 'update');
  if (options.dryRun || options.check) {
    return {
      ok: conflicts.length === 0,
      exitCode: options.check ? (updates.length > 0 || conflicts.length > 0 ? 1 : 0) : 0,
      dry_run: Boolean(options.dryRun),
      check: Boolean(options.check),
      issue_repo: context.issue_project.pathWithNamespace,
      code_repo: context.code_project.pathWithNamespace,
      items,
    };
  }
  if (conflicts.length > 0) {
    return {
      ok: false,
      exitCode: 2,
      dry_run: false,
      issue_repo: context.issue_project.pathWithNamespace,
      code_repo: context.code_project.pathWithNamespace,
      items,
    };
  }
  if (updates.length > 0) {
    const snapshots = new Map();
    for (const item of prepared) {
      const current = await getIssue(context.issue_project, item.issue.iid);
      snapshots.set(item.issue.iid, current);
      const currentHash = contentHash(current.title, current.description ?? '');
      if (currentHash !== item.remote.hash) {
        return {
          ok: false,
          exitCode: 2,
          dry_run: false,
          error: 'remote_changed',
          issue_repo: context.issue_project.pathWithNamespace,
          code_repo: context.code_project.pathWithNamespace,
          items: items.map((entry) =>
            entry.issue === item.issue.iid
              ? { ...entry, status: 'conflict', reason: 'remote_changed' }
              : entry,
          ),
        };
      }
    }
    const completed = [];
    const nextIssues = {};
    try {
      for (const item of prepared) {
        const updated = await updateIssue(context.issue_project, item.issue.iid, {
          title: item.local.title,
          description: item.local.body,
        });
        completed.push(item);
        nextIssues[item.key] = {
          title_sha256: sha256(item.local.title),
          remote_sha256: contentHash(
            updated.title ?? item.local.title,
            updated.description ?? item.local.body,
          ),
          local_sha256: item.local.hash,
          updated_at: new Date().toISOString(),
        };
      }
    } catch (error) {
      const rollbackErrors = [];
      for (const item of [...completed].reverse()) {
        const snapshot = snapshots.get(item.issue.iid);
        try {
          await updateIssue(context.issue_project, item.issue.iid, {
            title: snapshot.title,
            description: snapshot.description ?? '',
          });
        } catch (rollbackError) {
          rollbackErrors.push({
            issue: item.issue.iid,
            message: sanitizeSingleLine(rollbackError.message),
          });
        }
      }
      return {
        ok: false,
        exitCode: 2,
        dry_run: false,
        error: 'write_failed',
        message: sanitizeSingleLine(error.message),
        rolled_back: completed.map((item) => item.issue.iid),
        rollback_errors: rollbackErrors,
        issue_repo: context.issue_project.pathWithNamespace,
        code_repo: context.code_project.pathWithNamespace,
        items: items.map((entry) =>
          entry.status === 'update'
            ? { ...entry, status: 'failed', reason: 'write_failed' }
            : entry,
        ),
      };
    }
    state.issues = { ...state.issues, ...nextIssues };
  }
  writeState(statePath, state);
  return {
    ok: true,
    dry_run: false,
    check: false,
    issue_repo: context.issue_project.pathWithNamespace,
    code_repo: context.code_project.pathWithNamespace,
    items,
  };
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) process.exitCode = await runCliMain(syncIssueContent);
