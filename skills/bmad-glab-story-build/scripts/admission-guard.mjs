#!/usr/bin/env node
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadPolicy, typeMatches } from '../../bmad-glab-autopilot/scripts/intake-core.mjs';
import {
  CliError,
  getIssue,
  parseIssueRemote,
  readFrontmatterValue,
  resolveRepositoryContext,
  runCliMain,
  runSubprocess,
  sameProject,
  statusTickets,
} from '../../bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--project-root') options.projectRoot = argv[++index];
    else if (token === '--ticket') options.ticket = argv[++index];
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

export async function checkAdmission({ projectRoot, ticketRef }) {
  if (!ticketRef)
    throw new CliError('--ticket is required', { code: 'argument_invalid', exitCode: 2 });
  const context = await resolveRepositoryContext({ projectRoot });
  const found = await ticketsCli(context.project_root, ['find', ticketRef]);
  const trackerId = String(found.tracker_id ?? '');
  const remote = String(found.remote ?? readFrontmatterValue(found.story_file, 'remote'));
  if (!trackerId) {
    throw new CliError('ticket is local-only and has no live GitLab issue', {
      code: 'admission_missing_tracker',
      exitCode: 2,
      details: { ref: ticketRef },
    });
  }
  const parsedRemote = parseIssueRemote(remote);
  if (!parsedRemote) {
    throw new CliError('ticket remote is missing or is not a GitLab issue URL', {
      code: 'admission_remote_invalid',
      exitCode: 2,
      details: { ref: ticketRef },
    });
  }
  if (
    !sameProject(parsedRemote, context.issue_project) ||
    String(parsedRemote.issueIid) !== trackerId
  ) {
    throw new CliError('ticket remote does not match the configured issue project and IID', {
      code: 'admission_remote_mismatch',
      exitCode: 2,
      details: { ref: ticketRef, remote },
    });
  }
  const status = await ticketsCli(context.project_root, ['status']);
  const duplicates = statusTickets(status).filter(
    (row) => String(row.tracker_id ?? '') === trackerId,
  );
  if (duplicates.length > 1) {
    throw new CliError('multiple local tickets claim the same GitLab issue', {
      code: 'admission_duplicate_tracker',
      exitCode: 2,
      details: { tracker_id: trackerId },
    });
  }
  const issue = await getIssue(context.issue_project, Number(trackerId));
  if (!issue || Number(issue.iid) !== Number(trackerId)) {
    throw new CliError('live GitLab issue was not found in the issue project', {
      code: 'admission_live_issue_missing',
      exitCode: 2,
      details: { tracker_id: trackerId },
    });
  }
  if (issue.state !== 'opened') {
    throw new CliError('live GitLab issue is not open', {
      code: 'admission_issue_closed',
      exitCode: 2,
      details: { tracker_id: trackerId, state: issue.state },
    });
  }
  const policyPath = path.join(context.project_root, '_bmad/custom/glab-intake.toml');
  const policy = existsSync(policyPath) ? loadPolicy(policyPath) : {};
  const matchedTypes = typeMatches(issue.labels ?? [], policy);
  if (matchedTypes.length !== 1) {
    throw new CliError('live GitLab issue must have exactly one BMAD type label', {
      code: 'admission_type_invalid',
      exitCode: 2,
      details: { tracker_id: trackerId, types: matchedTypes, labels: issue.labels ?? [] },
    });
  }
  if (String(found.type ?? '').toLowerCase() !== matchedTypes[0]) {
    throw new CliError('live GitLab issue type does not match the local ticket type', {
      code: 'admission_type_mismatch',
      exitCode: 2,
      details: { tracker_id: trackerId, local_type: found.type ?? '', issue_type: matchedTypes[0] },
    });
  }
  return {
    ok: true,
    ticket: { ref: found.ref, tracker_id: trackerId, remote, type: found.type },
    issue: {
      iid: issue.iid,
      state: issue.state,
      labels: issue.labels ?? [],
      web_url: issue.web_url,
    },
    issue_repo: context.issue_project.pathWithNamespace,
    code_repo: context.code_project.pathWithNamespace,
  };
}

export async function runAdmissionGuard(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help)
    return { ok: true, usage: 'admission-guard.mjs --ticket <ref> [--project-root <dir>]' };
  return checkAdmission({ projectRoot: options.projectRoot, ticketRef: options.ticket });
}

const invoked = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invoked) process.exitCode = await runCliMain(runAdmissionGuard);
