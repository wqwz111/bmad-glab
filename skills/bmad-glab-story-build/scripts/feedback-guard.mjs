#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  isRoleAllowed,
  loadPolicy,
  trustedRoles,
} from '../../bmad-glab-autopilot/scripts/intake-core.mjs';
import {
  CliError,
  getAuthorRole,
  getIssue,
  listIssueNotes,
  resolveRepositoryContext,
  runCliMain,
} from '../../bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';

const FEEDBACK_LABELS = new Set([
  'feedback:new',
  'feedback:proposed',
  'feedback:needs-clarification',
]);
const ACCEPTED_MARKER = 'bmad-glab-feedback:accepted';

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--project-root') options.projectRoot = argv[++index];
    else if (token === '--issue') options.issue = argv[++index];
    else if (token === '--ticket-file') options.ticketFile = argv[++index];
    else if (token === '--help' || token === '-h') options.help = true;
    else
      throw new CliError(`unknown argument: ${token}`, { code: 'argument_invalid', exitCode: 2 });
  }
  return options;
}

function localAccepted(filePath) {
  if (!filePath || !existsSync(filePath)) return false;
  const text = readFileSync(filePath, 'utf8');
  return /^feedback_accepted:\s*true\s*$/m.test(text) || text.includes(ACCEPTED_MARKER);
}

export async function checkFeedbackGuard({ projectRoot, issueIid, ticketFile }) {
  const iid = Number(issueIid);
  if (!Number.isInteger(iid) || iid <= 0) {
    throw new CliError('--issue must be a positive IID', { code: 'argument_invalid', exitCode: 2 });
  }
  const context = await resolveRepositoryContext({ projectRoot });
  const issue = await getIssue(context.issue_project, iid);
  const labels = (issue.labels ?? []).map((label) => String(label).toLowerCase());
  const feedbackLabels = labels.filter((label) => FEEDBACK_LABELS.has(label));
  const notes = await listIssueNotes(context.issue_project, iid).catch(() => []);
  let allowedAcceptRoles = new Set(['owner', 'maintainer']);
  const policyPath = path.join(context.project_root, '_bmad/custom/glab-intake.toml');
  if (existsSync(policyPath)) {
    allowedAcceptRoles = trustedRoles(loadPolicy(policyPath), 'accept');
  }
  let acceptedByNote = false;
  for (const note of notes) {
    if (
      !String(note.body ?? '')
        .trimStart()
        .startsWith(`<!-- ${ACCEPTED_MARKER}`)
    )
      continue;
    const role = await getAuthorRole(context.issue_project, note.author?.id ?? 0);
    if (isRoleAllowed(role.role, allowedAcceptRoles)) {
      acceptedByNote = true;
      break;
    }
  }
  const accepted = localAccepted(ticketFile) || acceptedByNote;
  if (accepted) {
    return {
      ok: true,
      accepted: true,
      issue_iid: iid,
      reason: 'accepted_feedback_ticket',
    };
  }
  const authorId = issue.author?.id;
  const { role } = authorId
    ? await getAuthorRole(context.issue_project, authorId)
    : { role: 'none' };
  const policy = existsSync(policyPath) ? loadPolicy(policyPath) : {};
  const externalRoles = new Set(
    policy.intake?.external_feedback?.author_roles ?? ['none', 'guest', 'reporter'],
  );
  const templateMarker = /<!--\s*bmad-glab:feedback-template=/.test(
    String(issue.description ?? ''),
  );
  const trustedMaintainer = ['owner', 'maintainer', 'developer'].includes(role);
  const externalCandidate =
    feedbackLabels.length > 0 ||
    (!trustedMaintainer && (templateMarker || externalRoles.has(role)));
  if (externalCandidate) {
    throw new CliError('unaccepted external feedback cannot enter the build queue', {
      code: 'feedback_unaccepted',
      exitCode: 2,
      details: { issue_iid: iid, labels: feedbackLabels, author_role: role },
    });
  }
  if (trustedMaintainer) {
    return { ok: true, accepted: true, issue_iid: iid, author_role: role };
  }
  return { ok: true, accepted: true, issue_iid: iid, reason: 'not_external_feedback' };
}

export async function runFeedbackGuard(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help)
    return { ok: true, usage: 'feedback-guard.mjs --issue <iid> [--project-root <dir>]' };
  return checkFeedbackGuard({
    projectRoot: options.projectRoot,
    issueIid: options.issue,
    ticketFile: options.ticketFile,
  });
}

const invoked = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invoked) process.exitCode = await runCliMain(runFeedbackGuard);
