#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  buildClosingReference,
  CliError,
  createMergeRequest,
  getIssue,
  getMergeRequest,
  glabApi,
  listMergeRequests,
  parseIssueRemote,
  readFrontmatterValue,
  requireSameHost,
  resolveRepositoryContext,
  runCliMain,
  runGit,
  runSubprocess,
  sameProject,
  statusLabelMutation,
  updateIssue,
  updateMergeRequest,
} from '../../bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';
import { validateTeaGate } from '../../bmad-glab-story-context/scripts/validate-tea-gate.mjs';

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
    else if (token === '--ticket') options.ticket = next();
    else if (token === '--mr') options.mr = next();
    else if (token === '--title') options.title = next();
    else if (token === '--body-file') options.bodyFile = next();
    else if (token === '--tea-root') options.teaRoot = next();
    else if (token === '--run-key') options.runKey = next();
    else if (token === '--dry-run') options.dryRun = true;
    else if (token === '--no-push') options.noPush = true;
    else if (token === '--help' || token === '-h') options.help = true;
    else
      throw new CliError(`unknown argument: ${token}`, { code: 'argument_invalid', exitCode: 2 });
  }
  return options;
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

function branchMatchesTicket(branch, trayId) {
  return branch === `story/${trayId}` || branch.startsWith(`story/${trayId}-`);
}

export async function openMergeRequest(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    return {
      ok: true,
      usage: 'open-mr.mjs --ticket <ref> [--project-root <dir>] [--mr <iid>] [--dry-run]',
    };
  }
  if (!options.ticket)
    throw new CliError('--ticket is required', { code: 'argument_invalid', exitCode: 2 });
  const context = await resolveRepositoryContext({ projectRoot: options.projectRoot });
  const found = await ticketsJson(context.project_root, ['find', options.ticket]);
  const issueIid = Number(found.tracker_id);
  if (!Number.isInteger(issueIid) || issueIid <= 0) {
    throw new CliError('ticket has no live GitLab issue', {
      code: 'admission_missing_tracker',
      exitCode: 2,
    });
  }
  const parsedRemote = parseIssueRemote(
    found.remote || readFrontmatterValue(found.story_file, 'remote'),
  );
  if (!parsedRemote || !sameProject(parsedRemote, context.issue_project)) {
    throw new CliError('ticket remote does not match issueProject', {
      code: 'admission_remote_mismatch',
      exitCode: 2,
    });
  }
  const closingReference = buildClosingReference(
    context.code_project,
    context.issue_project,
    issueIid,
  );
  requireSameHost(context.code_project, context.issue_project);
  const branch = await runGit(['branch', '--show-current'], { cwd: context.project_root });
  if (!branchMatchesTicket(branch, found.ref)) {
    throw new CliError(`current branch does not match ticket ${found.ref}: ${branch}`, {
      code: 'branch_ticket_mismatch',
      exitCode: 2,
    });
  }
  const status = await runGit(['status', '--porcelain'], { cwd: context.project_root });
  if (status !== '') {
    throw new CliError('worktree must be clean before opening or updating an MR', {
      code: 'worktree_dirty',
      exitCode: 2,
    });
  }
  const head = await runGit(['rev-parse', 'HEAD'], { cwd: context.project_root });
  const issue = await getIssue(context.issue_project, issueIid);
  if (issue?.state !== 'opened') {
    throw new CliError('live issue is missing or closed', {
      code: 'admission_issue_closed',
      exitCode: 2,
    });
  }
  const teaArgs = [
    '--project-root',
    context.project_root,
    '--story',
    found.ref,
    '--source-sha',
    head,
    ...(options.teaRoot ? ['--tea-root', options.teaRoot] : []),
  ];
  if (options.runKey) teaArgs.push('--run-key', options.runKey);
  const teaGate = await validateTeaGate(teaArgs);
  if (teaGate.gate_status !== 'PASS') {
    throw new CliError('TEA gate must be PASS before opening an MR', {
      code: 'tea_gate_failed',
      exitCode: 2,
    });
  }
  const bodyFromTicket = await ticketsJson(context.project_root, ['body', found.ref]);
  let description = bodyFromTicket.body;
  if (options.bodyFile) {
    if (!existsSync(options.bodyFile))
      throw new CliError('body file not found', { code: 'body_missing', exitCode: 2 });
    description = readFileSync(options.bodyFile, 'utf8');
  }
  if (!description.includes(closingReference)) {
    description = `${description.trimEnd()}\n\n${closingReference}\n`;
  }
  description += `\n\nTEA gate: PASS (${teaGate.source_sha})\n`;
  const title = options.title || found.title || issue.title;
  const targetBranch = (
    await glabApi(`/projects/${context.code_project.encodedPath}`, {
      project: context.code_project,
      tokenKind: 'code',
    })
  ).default_branch;
  const existingList = await listMergeRequests(context.code_project, {
    sourceBranch: branch,
    state: 'opened',
  });
  let existing = null;
  if (options.mr) {
    existing = await getMergeRequest(context.code_project, Number(options.mr));
    if (existing.state !== 'opened') {
      throw new CliError('MR is not open', { code: 'mr_not_open', exitCode: 2 });
    }
  } else {
    existing = existingList.find((item) => item.state === 'opened') ?? null;
  }
  const payload = {
    title,
    description,
    labels: [
      ...new Set(
        (issue.labels ?? []).filter((label) => label === 'story' || label.startsWith('risk:')),
      ),
    ].join(','),
  };
  const plan = {
    code_project: context.code_project.pathWithNamespace,
    issue_project: context.issue_project.pathWithNamespace,
    action: existing ? 'update' : 'create',
    mr_iid: existing?.iid ?? null,
    source_branch: branch,
    target_branch: existing?.target_branch ?? targetBranch,
    head,
    closing_reference: closingReference,
    payload,
  };
  if (options.dryRun) {
    return { ok: true, dry_run: true, plan, tea_gate: teaGate };
  }
  if (!options.noPush) {
    const push = await runSubprocess('git', ['push', '-u', 'origin', branch], {
      cwd: context.project_root,
      timeoutMs: 120_000,
    });
    if (push.status !== 0) {
      throw new CliError(`git push failed: ${(push.stderr || push.stdout).trim()}`, {
        code: 'push_failed',
      });
    }
  }
  const mr = existing
    ? await updateMergeRequest(context.code_project, existing.iid, payload, {
        cwd: context.project_root,
      })
    : await createMergeRequest(
        context.code_project,
        {
          source_branch: branch,
          target_branch: targetBranch,
          ...payload,
        },
        { cwd: context.project_root },
      );
  if (mr.sha && mr.sha !== head) {
    throw new CliError('MR head SHA does not match the local commit', {
      code: 'mr_head_mismatch',
      exitCode: 2,
      details: { local: head, remote: mr.sha },
    });
  }
  const statusMutation = statusLabelMutation(issue.labels ?? [], 'review');
  const updatedIssue = await updateIssue(context.issue_project, issueIid, {
    labels: statusMutation.labels.join(','),
  });
  return {
    ok: true,
    dry_run: false,
    mr: {
      iid: mr.iid,
      web_url: mr.web_url,
      state: mr.state,
      source_branch: mr.source_branch ?? branch,
      target_branch: mr.target_branch ?? targetBranch,
      sha: mr.sha ?? head,
    },
    issue: {
      iid: issueIid,
      labels: updatedIssue.labels ?? statusMutation.labels,
    },
    closing_reference: closingReference,
    tea_gate: teaGate,
  };
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) process.exitCode = await runCliMain(openMergeRequest);
