#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  CliError,
  getIssue,
  issueState,
  issueUrl,
  parseGitLabProjectRef,
  parseIssueRemote,
  readFrontmatterValue,
  resolveRepositoryContext,
  resolveTicketFilePath,
  runCliMain,
  runGit,
  runSubprocess,
  sameProject,
  sanitizeSingleLine,
  statusTickets,
  verifyMergedMrProof,
} from '../../bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';

function parseArgs(argv) {
  const options = { acceptClosed: new Set(), cleanup: true };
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
    else if (token === '--issue') {
      const iid = Number(next());
      if (!Number.isInteger(iid) || iid <= 0) {
        throw new CliError('--issue must be a positive integer', {
          code: 'argument_invalid',
          exitCode: 2,
        });
      }
      options.issue = iid;
    } else if (token === '--dry-run') options.dryRun = true;
    else if (token === '--no-cleanup') options.cleanup = false;
    else if (token === '--accept-closed')
      for (const item of next().split(',')) options.acceptClosed.add(Number(item.trim()));
    else if (token === '--event-project') options.eventProject = next();
    else if (token === '--event-path') options.eventPath = next();
    else if (token === '--workflow-plan') options.workflowPlan = true;
    else if (token === '--adopt-v2') options.adoptV2 = next();
    else if (token === '--help' || token === '-h') options.help = true;
    else
      throw new CliError(`unknown argument: ${token}`, { code: 'argument_invalid', exitCode: 2 });
  }
  return options;
}

async function ticketsCli(projectRoot, args) {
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

async function mirrorTickets(projectRoot, options, items) {
  const result = await runSubprocess(
    'uv',
    [
      'run',
      '_bmad/method/scripts/tickets.py',
      '--project-root',
      projectRoot,
      'mirror',
      ...containerArgs(options),
    ],
    {
      cwd: projectRoot,
      input: JSON.stringify(items),
      timeoutMs: 60_000,
    },
  );
  if (result.status !== 0) {
    throw new CliError(result.stderr.trim() || result.stdout.trim() || 'tickets.py mirror failed', {
      code: 'tickets_mirror_failed',
      exitCode: 2,
    });
  }
  return JSON.parse(result.stdout);
}

async function mirroredChangedFiles(context, options, mirrorReport) {
  const mirrored = Array.isArray(mirrorReport?.mirrored) ? mirrorReport.mirrored : [];
  if (mirrored.length === 0) return [];
  const status = await ticketsCli(context.project_root, ['status', ...containerArgs(options)]);
  const rows = statusTickets(status);
  const changed = new Set();
  for (const entry of mirrored) {
    const row =
      rows.find((candidate) => String(candidate.ref) === String(entry.ref)) ??
      rows.find((candidate) => path.basename(String(candidate.file ?? '')) === String(entry.file));
    const filePath = resolveTicketFilePath(context.output_folder, row);
    if (filePath) changed.add(path.relative(context.project_root, filePath));
  }
  return [...changed].sort();
}

function containerArgs(options) {
  return options.container ? [options.container] : [];
}

function assigneeUsername(issue) {
  return issue.assignees?.[0]?.username ?? issue.assignee?.username ?? '';
}

function parseWorkflowEvent(options, env) {
  const eventPath = options.eventPath || env.TRIGGER_PAYLOAD || env.CI_JOB_INPUT_PATH || '';
  if (!eventPath || !existsSync(eventPath)) {
    return { kind: env.CI_PIPELINE_SOURCE || 'manual', issue_iid: null, event_project: '' };
  }
  const raw = JSON.parse(readFileSync(eventPath, 'utf8'));
  return {
    kind: raw.object_kind || raw.kind || env.CI_PIPELINE_SOURCE || 'trigger',
    issue_iid: Number(raw.issue?.iid ?? raw.object_attributes?.iid ?? raw.issue_iid ?? 0) || null,
    event_project: raw.project?.path_with_namespace ?? raw.event_project ?? '',
    action: raw.object_attributes?.action ?? raw.action ?? '',
  };
}

function parseLegacyMap(filePath) {
  if (!existsSync(filePath)) {
    throw new CliError(`legacy issue map not found: ${filePath}`, {
      code: 'legacy_map_missing',
      exitCode: 2,
    });
  }
  const raw = JSON.parse(readFileSync(filePath, 'utf8'));
  if (Array.isArray(raw)) {
    return raw.map((item) => ({
      ref: String(item.ref ?? item.ticket ?? item.story ?? ''),
      issue: Number(item.issue ?? item.iid ?? item.number),
    }));
  }
  if (raw && typeof raw === 'object' && raw.stories) {
    return Object.entries(raw.stories).map(([ref, item]) => ({
      ref: String(ref),
      issue: Number(typeof item === 'object' ? (item.issue ?? item.iid) : item),
    }));
  }
  return Object.entries(raw ?? {}).map(([ref, item]) => ({
    ref: String(ref),
    issue: Number(typeof item === 'object' ? (item.issue ?? item.iid) : item),
  }));
}

async function cleanupMergedWorktree(context, branch, report) {
  if (!branch) return;
  const worktreeList = await runGit(['worktree', 'list', '--porcelain'], {
    cwd: context.project_root,
  });
  const blocks = worktreeList.split(/\n\s*\n/);
  const block = blocks.find((item) => item.split('\n').includes(`branch refs/heads/${branch}`));
  if (!block) {
    report.push({ branch, status: 'no_worktree' });
    return;
  }
  const worktreePath = block
    .split('\n')
    .find((line) => line.startsWith('worktree '))
    ?.slice(9);
  if (!worktreePath || path.resolve(worktreePath) === path.resolve(context.project_root)) {
    report.push({ branch, status: 'main_checkout_skipped' });
    return;
  }
  const dirty = await runSubprocess('git', ['status', '--porcelain'], { cwd: worktreePath });
  if (dirty.status !== 0 || dirty.stdout.trim() !== '') {
    report.push({ branch, status: 'dirty_worktree_kept', path: worktreePath });
    return;
  }
  const remove = await runSubprocess('git', ['worktree', 'remove', worktreePath], {
    cwd: context.project_root,
  });
  if (remove.status !== 0) {
    report.push({
      branch,
      status: 'remove_failed',
      error: sanitizeSingleLine(remove.stderr || remove.stdout),
    });
    return;
  }
  const branchDelete = await runSubprocess('git', ['branch', '-d', branch], {
    cwd: context.project_root,
  });
  report.push({
    branch,
    status: branchDelete.status === 0 ? 'removed' : 'worktree_removed_branch_kept',
    path: worktreePath,
  });
}

export async function syncGitLabStatus(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    return {
      ok: true,
      usage:
        'sync-gitlab-status.mjs [--project-root <dir>] [--container <dir>] [--issue <iid>] [--dry-run] [--accept-closed <iids>] [--no-cleanup] [--adopt-v2 <file>]',
    };
  }
  if (options.adoptV2 && Number.isInteger(options.issue)) {
    throw new CliError('--adopt-v2 cannot be combined with --issue', {
      code: 'argument_invalid',
      exitCode: 2,
    });
  }
  const context = await resolveRepositoryContext({ projectRoot: options.projectRoot });
  if (options.eventProject) {
    const event = parseIssueOrProject(options.eventProject, context.issue_project.host);
    if (!sameProject(event, context.issue_project)) {
      return {
        ok: true,
        skipped: true,
        skip_reason: 'event_project_mismatch',
        event_project: options.eventProject,
        issue_project: context.issue_project.pathWithNamespace,
      };
    }
  }
  if (options.workflowPlan) {
    const event = parseWorkflowEvent(options, process.env);
    const project = event.event_project
      ? parseIssueOrProject(event.event_project, context.issue_project.host)
      : context.issue_project;
    return {
      ok: true,
      mode: event.kind,
      event,
      issue_project: context.issue_project.pathWithNamespace,
      skip: Boolean(event.event_project && !sameProject(project, context.issue_project)),
      skip_reason:
        event.event_project && !sameProject(project, context.issue_project)
          ? 'event_project_mismatch'
          : '',
    };
  }
  const status = await ticketsCli(context.project_root, ['status', ...containerArgs(options)]);
  const rows = statusTickets(status);
  if (options.adoptV2) {
    const map = parseLegacyMap(options.adoptV2);
    const byRef = new Map(rows.map((row) => [String(row.ref), row]));
    const items = [];
    const problems = [];
    const seenRefs = new Set();
    const seenIssues = new Map();
    for (const entry of map) {
      if (seenRefs.has(String(entry.ref))) {
        problems.push({ ref: entry.ref, reason: 'duplicate_ref' });
        continue;
      }
      seenRefs.add(String(entry.ref));
      if (Number.isInteger(entry.issue) && seenIssues.has(entry.issue)) {
        problems.push({
          ref: entry.ref,
          issue: entry.issue,
          reason: 'duplicate_issue_mapping',
          first: seenIssues.get(entry.issue),
        });
        continue;
      }
      if (Number.isInteger(entry.issue)) seenIssues.set(entry.issue, String(entry.ref));
      const row = byRef.get(entry.ref);
      if (!row) {
        problems.push({ ref: entry.ref, issue: entry.issue, reason: 'unmatched_ticket' });
        continue;
      }
      if (!Number.isInteger(entry.issue) || entry.issue <= 0) {
        problems.push({ ref: entry.ref, reason: 'invalid_issue_iid' });
        continue;
      }
      const issue = await getIssue(context.issue_project, entry.issue);
      if (!issue) {
        problems.push({ ref: entry.ref, issue: entry.issue, reason: 'live_issue_missing' });
        continue;
      }
      items.push({
        ref: entry.ref,
        tracker_id: String(entry.issue),
        remote: issue.web_url ?? issueUrl(context.issue_project, entry.issue),
        tracker_status: issueState(issue),
        assignee: assigneeUsername(issue),
      });
    }
    if (problems.length > 0) {
      return {
        ok: false,
        exitCode: 2,
        adopted: false,
        dry_run: Boolean(options.dryRun),
        problems,
        items,
      };
    }
    let mirrorReport = null;
    if (!options.dryRun && items.length > 0) {
      mirrorReport = await mirrorTickets(context.project_root, options, items);
      mirrorReport = {
        ...mirrorReport,
        changed_files: await mirroredChangedFiles(context, options, mirrorReport),
      };
    }
    return {
      ok: true,
      adopted: true,
      dry_run: Boolean(options.dryRun),
      items,
      mirror: mirrorReport,
      changed_files: mirrorReport?.changed_files ?? [],
    };
  }
  const selected = rows.filter((row) => !options.issue || Number(row.tracker_id) === options.issue);
  const seen = new Map();
  const planned = [];
  const errors = [];
  const decisions = [];
  for (const row of selected) {
    if (!row.tracker_id) {
      errors.push({ ref: row.ref, reason: 'local_only_ticket', tracker_id: '' });
      continue;
    }
    if (seen.has(String(row.tracker_id))) {
      errors.push({
        ref: row.ref,
        reason: 'duplicate_tracker_id',
        tracker_id: String(row.tracker_id),
      });
      continue;
    }
    seen.set(String(row.tracker_id), row.ref);
    const remote =
      row.remote ||
      readFrontmatterValue(resolveTicketFilePath(context.output_folder, row), 'remote');
    const parsed = parseIssueRemote(remote);
    if (
      !parsed ||
      !sameProject(parsed, context.issue_project) ||
      String(parsed.issueIid) !== String(row.tracker_id)
    ) {
      errors.push({ ref: row.ref, reason: 'remote_mismatch', tracker_id: String(row.tracker_id) });
      continue;
    }
    const issue = await getIssue(context.issue_project, Number(row.tracker_id));
    if (!issue) {
      errors.push({
        ref: row.ref,
        reason: 'live_issue_missing',
        tracker_id: String(row.tracker_id),
      });
      continue;
    }
    const desired = issueState(issue);
    let proof = null;
    if (desired === 'done') {
      proof = await verifyMergedMrProof({
        codeProject: context.code_project,
        issueProject: context.issue_project,
        issueIid: Number(row.tracker_id),
        issue,
      });
      if (!proof.verified && options.acceptClosed.has(Number(row.tracker_id))) {
        proof = { verified: true, manual_acceptance: true };
      }
      if (!proof.verified) {
        decisions.push({
          ref: row.ref,
          issue: Number(row.tracker_id),
          reason: 'needs_decision',
          proof_reason: proof.reason,
          action: 'use --accept-closed only after explicit human approval',
        });
        continue;
      }
    }
    planned.push({
      ref: row.ref,
      issue: Number(row.tracker_id),
      tracker_status: desired,
      assignee: assigneeUsername(issue),
      proof,
    });
  }
  if (errors.length > 0) {
    return {
      ok: false,
      exitCode: 2,
      dry_run: Boolean(options.dryRun),
      issue_repo: context.issue_project.pathWithNamespace,
      code_repo: context.code_project.pathWithNamespace,
      errors,
      planned,
      decisions,
      mirrored: [],
    };
  }
  const mirrorItems = planned
    .filter((item) => item.tracker_status && item.tracker_status !== 'unknown')
    .map((item) => ({
      ref: item.ref,
      tracker_status: item.tracker_status,
      assignee: item.assignee,
    }));
  let mirrorReport = null;
  if (!options.dryRun && mirrorItems.length > 0) {
    mirrorReport = await mirrorTickets(context.project_root, options, mirrorItems);
    mirrorReport = {
      ...mirrorReport,
      changed_files: await mirroredChangedFiles(context, options, mirrorReport),
    };
  }
  const cleanup = [];
  if (!options.dryRun && options.cleanup) {
    for (const item of planned) {
      if (item.tracker_status === 'done' && item.proof?.verified && !item.proof.manual_acceptance) {
        await cleanupMergedWorktree(context, item.proof.source_branch, cleanup);
      }
    }
  }
  return {
    ok: true,
    dry_run: Boolean(options.dryRun),
    issue_repo: context.issue_project.pathWithNamespace,
    code_repo: context.code_project.pathWithNamespace,
    same_repo: context.same_project,
    planned,
    decisions,
    mirror: mirrorReport,
    changed_files: mirrorReport?.changed_files ?? [],
    cleanup,
  };
}

function parseIssueOrProject(raw, defaultHost) {
  if (String(raw).includes('#') || String(raw).includes('/-/issues/')) {
    return parseIssueRemote(String(raw));
  }
  try {
    return parseGitLabProjectRef(String(raw), { defaultHost });
  } catch {
    return null;
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  process.exitCode = await runCliMain(syncGitLabStatus);
}
