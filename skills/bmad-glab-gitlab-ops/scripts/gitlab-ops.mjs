#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  addIssueNote,
  CliError,
  checkMergeRequestCi,
  createIssue,
  createIssueLink,
  ensureMilestone,
  getIssue,
  getMergeRequest,
  glabApi,
  issueUrl,
  listIssues,
  parseGitLabProjectRef,
  projectDisplay,
  redactSensitive,
  resolveRepositoryContext,
  runCliMain,
  sameProject,
  statusLabelMutation,
  updateIssue,
} from './gitlab-core.mjs';

function parseArgs(argv) {
  const options = { _: [] };
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (!token.startsWith('--')) {
      options._.push(token);
      continue;
    }
    const key = token.slice(2).replaceAll('-', '_');
    if (['dry-run', 'help', 'verify'].includes(token.slice(2))) {
      options[key] = true;
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new CliError(`missing value for ${token}`, { code: 'argument_invalid', exitCode: 2 });
    }
    options[key] = value;
    index += 1;
  }
  return options;
}

function requireOption(options, key) {
  if (options[key] === undefined || options[key] === '') {
    throw new CliError(`missing required option --${key.replaceAll('_', '-')}`, {
      code: 'argument_invalid',
      exitCode: 2,
    });
  }
  return options[key];
}

function parseIid(value, label) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new CliError(`${label} must be a positive integer`, {
      code: 'argument_invalid',
      exitCode: 2,
    });
  }
  return parsed;
}

function assertProjectFlag(flag, expected) {
  if (!flag) return;
  const requested = parseGitLabProjectRef(flag, { defaultHost: expected.host });
  if (!sameProject(requested, expected)) {
    throw new CliError(
      'repository assertion mismatch: expected ' +
        projectDisplay(expected) +
        ', got ' +
        projectDisplay(requested),
      { code: 'repository_mismatch', exitCode: 2 },
    );
  }
}

function parseIssueTarget(raw, defaultHost) {
  const value = String(raw);
  const hashAt = value.lastIndexOf('#');
  if (hashAt <= 0) {
    throw new CliError('--target must be <group/project#iid>', {
      code: 'argument_invalid',
      exitCode: 2,
    });
  }
  const iid = parseIid(value.slice(hashAt + 1), 'target IID');
  return { project: parseGitLabProjectRef(value.slice(0, hashAt), { defaultHost }), iid };
}

function readBody(options) {
  if (options.body_file) {
    const file = resolve(options.body_file);
    if (!existsSync(file)) {
      throw new CliError(`body file does not exist: ${options.body_file}`, {
        code: 'body_missing',
        exitCode: 2,
      });
    }
    return readFileSync(file, 'utf8');
  }
  if (options.body !== undefined) return options.body;
  return '';
}

function sanitizeCommentBody(raw) {
  const redacted = redactSensitive(raw, process.env);
  const cleaned = Array.from(redacted, (char) => {
    const code = char.codePointAt(0);
    if (code === 9 || code === 10 || code === 13) return char;
    return code <= 31 || (code >= 127 && code <= 159) ? '?' : char;
  })
    .join('')
    .trim();
  const limit = 60_000;
  if (Array.from(cleaned).length <= limit) return cleaned;
  const suffix = '\n\n…（评论已截断）';
  const keep = Math.max(1, limit - Array.from(suffix).length);
  return `${Array.from(cleaned).slice(0, keep).join('').trimEnd()}${suffix}`;
}

function baseReport(context, action) {
  return {
    ok: true,
    action,
    issue_repo: projectDisplay(context.issue_project),
    code_repo: projectDisplay(context.code_project),
    same_repo: context.same_project,
    same_host: context.same_host,
  };
}

async function findIssue(options, context) {
  const iid = parseIid(requireOption(options, 'issue'), 'issue IID');
  const issue = await getIssue(context.issue_project, iid);
  return {
    ...baseReport(context, 'find-issue'),
    issue: {
      iid: issue.iid,
      title: issue.title,
      state: issue.state,
      labels: issue.labels ?? [],
      web_url: issue.web_url ?? issueUrl(context.issue_project, iid),
    },
  };
}

async function ensureIssueRef(options, context) {
  if (options.issue) {
    const iid = parseIid(options.issue, 'issue IID');
    const issue = await getIssue(context.issue_project, iid);
    return { ...baseReport(context, 'ensure-issue-ref'), existing: true, issue };
  }
  const title = requireOption(options, 'title');
  const search = await listIssues(context.issue_project, { state: 'all', search: title });
  const existing = search.find((issue) => issue.title === title);
  if (existing) {
    return {
      ...baseReport(context, 'ensure-issue-ref'),
      existing: true,
      issue: {
        iid: existing.iid,
        title: existing.title,
        state: existing.state,
        web_url: existing.web_url,
      },
    };
  }
  const labels = new Set(
    String(options.labels ?? '')
      .split(',')
      .map((label) => label.trim())
      .filter(Boolean),
  );
  if (options.type) labels.add(options.type);
  if (options.status) labels.add(options.status);
  const description = readBody(options);
  const payload = {
    title,
    description,
    labels: [...labels].join(','),
  };
  if (options.assignee_id) payload.assignee_ids = [parseIid(options.assignee_id, 'assignee ID')];
  const plan = { project: projectDisplay(context.issue_project), payload };
  if (options.dry_run) {
    return { ...baseReport(context, 'ensure-issue-ref'), existing: false, dry_run: true, plan };
  }
  if (options.milestone) {
    const { milestone } = await ensureMilestone(context.issue_project, options.milestone);
    payload.milestone_id = milestone.id;
  }
  const created = await createIssue(context.issue_project, payload);
  return {
    ...baseReport(context, 'ensure-issue-ref'),
    existing: false,
    plan,
    issue: {
      iid: created.iid,
      title: created.title,
      state: created.state,
      web_url: created.web_url ?? issueUrl(context.issue_project, created.iid),
    },
  };
}

async function updateStatusAction(options, context) {
  const iid = parseIid(requireOption(options, 'issue'), 'issue IID');
  const desired = requireOption(options, 'status');
  const issue = await getIssue(context.issue_project, iid);
  const mutation = statusLabelMutation(issue.labels ?? [], desired);
  const payload = { labels: mutation.labels.join(',') };
  if (mutation.state_event) payload.state_event = mutation.state_event;
  if (options.assignee_id) payload.assignee_ids = [parseIid(options.assignee_id, 'assignee ID')];
  const plan = { project: projectDisplay(context.issue_project), issue_iid: iid, desired, payload };
  if (options.dry_run) {
    return { ...baseReport(context, 'update-status'), dry_run: true, plan };
  }
  const updated = await updateIssue(context.issue_project, iid, payload);
  let verified = null;
  if (options.verify) {
    verified = await getIssue(context.issue_project, iid);
  }
  return {
    ...baseReport(context, 'update-status'),
    dry_run: false,
    plan,
    issue: {
      iid: updated.iid ?? iid,
      state: updated.state,
      labels: updated.labels ?? mutation.labels,
      web_url: updated.web_url ?? issueUrl(context.issue_project, iid),
    },
    ...(verified ? { verified: { state: verified.state, labels: verified.labels ?? [] } } : {}),
  };
}

async function linkIssuesAction(options, context) {
  const iid = parseIid(requireOption(options, 'issue'), 'issue IID');
  const target = parseIssueTarget(requireOption(options, 'target'), context.issue_project.host);
  if (target.project.host !== context.issue_project.host) {
    throw new CliError('cross-host issue links are unsupported', {
      code: 'cross_host_unsupported',
      exitCode: 2,
    });
  }
  const linkType = options.link_type ?? 'relates_to';
  if (!['relates_to', 'blocks', 'is_blocked_by'].includes(linkType)) {
    throw new CliError(`unsupported issue link type: ${linkType}`, {
      code: 'link_type_invalid',
      exitCode: 2,
    });
  }
  const plan = {
    project: projectDisplay(context.issue_project),
    issue_iid: iid,
    target_project: projectDisplay(target.project),
    target_iid: target.iid,
    link_type: linkType,
  };
  if (options.dry_run) {
    return { ...baseReport(context, 'link-issues'), dry_run: true, plan };
  }
  const link = await createIssueLink(
    context.issue_project,
    iid,
    target.project,
    target.iid,
    linkType,
  );
  return { ...baseReport(context, 'link-issues'), dry_run: false, plan, link };
}

async function milestoneAction(options, context) {
  const title = requireOption(options, 'title');
  const description = options.description ?? '';
  const plan = { project: projectDisplay(context.issue_project), title, description };
  if (options.dry_run) {
    return { ...baseReport(context, 'ensure-milestone'), dry_run: true, plan };
  }
  const result = await ensureMilestone(context.issue_project, title, description);
  return {
    ...baseReport(context, 'ensure-milestone'),
    created: result.created,
    plan,
    milestone: {
      id: result.milestone.id,
      iid: result.milestone.iid,
      title: result.milestone.title,
      state: result.milestone.state,
      web_url: result.milestone.web_url,
    },
  };
}

async function mrChecksAction(options, context) {
  const mr = parseIid(requireOption(options, 'mr'), 'merge request IID');
  const waitSeconds = options.wait_seconds ? Number(options.wait_seconds) : 0;
  if (!Number.isFinite(waitSeconds) || waitSeconds < 0 || waitSeconds > 60) {
    throw new CliError('--wait-seconds must be between 0 and 60', {
      code: 'argument_invalid',
      exitCode: 2,
    });
  }
  if (options.assert_head) {
    const detail = await getMergeRequest(context.code_project, mr);
    if (detail.sha !== options.assert_head) {
      throw new CliError('MR head SHA does not match --assert-head', {
        code: 'mr_head_mismatch',
        exitCode: 2,
      });
    }
  }
  const report = await checkMergeRequestCi(context.code_project, mr, {
    waitSeconds,
    expectedHead: options.assert_head,
  });
  return {
    ...baseReport(context, 'mr-checks'),
    ...report,
    green: report.state === 'green',
  };
}

async function commentAction(options, context) {
  const body = sanitizeCommentBody(readBody(options));
  if (!body.trim()) {
    throw new CliError('comment body is required', { code: 'argument_invalid', exitCode: 2 });
  }
  if (options.issue && options.mr) {
    throw new CliError('pass either --issue or --mr, not both', {
      code: 'argument_invalid',
      exitCode: 2,
    });
  }
  const target = options.mr ? 'merge_request' : 'issue';
  const iid = parseIid(
    requireOption(options, target === 'issue' ? 'issue' : 'mr'),
    `${target} IID`,
  );
  const project = target === 'issue' ? context.issue_project : context.code_project;
  const expectedHead =
    target === 'merge_request' ? String(requireOption(options, 'expected_head')) : '';
  if (target === 'merge_request') {
    const current = await getMergeRequest(context.code_project, iid);
    if (!current?.sha || current.sha !== expectedHead) {
      throw new CliError('MR head SHA does not match --expected-head', {
        code: 'mr_head_mismatch',
        exitCode: 2,
      });
    }
  }
  const plan = {
    target,
    project: projectDisplay(project),
    iid,
    body_chars: body.length,
    ...(expectedHead ? { expected_head: expectedHead } : {}),
  };
  if (options.dry_run) {
    return { ...baseReport(context, 'comment'), dry_run: true, plan };
  }
  if (target === 'merge_request') {
    const current = await getMergeRequest(context.code_project, iid);
    if (!current?.sha || current.sha !== expectedHead) {
      throw new CliError('MR head SHA changed before comment write', {
        code: 'mr_head_changed',
        exitCode: 2,
      });
    }
  }
  const note =
    target === 'issue'
      ? await addIssueNote(project, iid, body)
      : await glabApi(`/projects/${project.encodedPath}/merge_requests/${iid}/notes`, {
          method: 'POST',
          data: { body },
          project,
          tokenKind: 'code',
        });
  return {
    ...baseReport(context, 'comment'),
    dry_run: false,
    plan,
    note: { id: note.id, created_at: note.created_at },
  };
}

export async function runGitLabOps(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help || options._.length === 0) {
    return {
      ok: true,
      usage:
        'gitlab-ops.mjs <find-issue|ensure-issue-ref|update-status|link-issues|ensure-milestone|mr-checks|comment> [options]',
    };
  }
  const action = options._[0];
  const context = await resolveRepositoryContext({
    projectRoot: options.project_root,
    allowUnconfigured: false,
  });
  const codeAction = action === 'mr-checks' || (action === 'comment' && Boolean(options.mr));
  assertProjectFlag(options.repo, codeAction ? context.code_project : context.issue_project);
  assertProjectFlag(options.project, context.issue_project);
  let result;
  switch (action) {
    case 'find-issue':
      result = await findIssue(options, context);
      break;
    case 'ensure-issue-ref':
      result = await ensureIssueRef(options, context);
      break;
    case 'update-status':
      result = await updateStatusAction(options, context);
      break;
    case 'link-issues':
      result = await linkIssuesAction(options, context);
      break;
    case 'ensure-milestone':
      result = await milestoneAction(options, context);
      break;
    case 'mr-checks':
      result = await mrChecksAction(options, context);
      break;
    case 'comment':
      result = await commentAction(options, context);
      break;
    default:
      throw new CliError(`unknown action: ${action}`, { code: 'action_invalid', exitCode: 2 });
  }
  const output = {
    schema_version: 1,
    dry_run: Boolean(options.dry_run),
    ...result,
  };
  if (output.ok && !output.dry_run) {
    if (action === 'ensure-issue-ref') output.executed = !output.existing;
    else if (action === 'ensure-milestone') output.executed = output.created === true;
    else if (['update-status', 'link-issues', 'comment'].includes(action)) output.executed = true;
  }
  return output;
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  process.exitCode = await runCliMain(runGitLabOps);
}
