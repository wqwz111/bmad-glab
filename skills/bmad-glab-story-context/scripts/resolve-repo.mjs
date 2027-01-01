#!/usr/bin/env node
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  buildClosingReference,
  CliError,
  parseIssueRemote,
  readFrontmatterValue,
  resolveRepositoryContext,
  runCliMain,
  runSubprocess,
  sameProject,
} from '../../bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--allow-unconfigured') options.allowUnconfigured = true;
    else if (token === '--project-root') options.projectRoot = argv[++index];
    else if (token === '--help' || token === '-h') options.help = true;
    else
      throw new CliError(`unknown argument: ${token}`, { code: 'argument_invalid', exitCode: 2 });
  }
  return options;
}

function publicProject(project) {
  return {
    host: project.host,
    path_with_namespace: project.pathWithNamespace,
    encoded_path: project.encodedPath,
    web_url: project.webUrl,
  };
}

export async function resolveRepo(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help)
    return { ok: true, usage: 'resolve-repo.mjs [--project-root <dir>] [--allow-unconfigured]' };
  const context = await resolveRepositoryContext({
    projectRoot: options.projectRoot,
    allowUnconfigured: options.allowUnconfigured,
  });
  let closingReference = null;
  let ticket = null;
  if (context.same_host && context.ticket_key) {
    const ref = context.ticket_key.match(/^\d+\.\d+/)?.[0] ?? context.ticket_key;
    const found = await runSubprocess(
      'uv',
      [
        'run',
        '_bmad/method/scripts/tickets.py',
        '--project-root',
        context.project_root,
        'find',
        ref,
      ],
      { cwd: context.project_root, timeoutMs: 60_000 },
    );
    if (found.status === 0) {
      try {
        const row = JSON.parse(found.stdout);
        const iid = Number(row.tracker_id);
        const remoteText = row.remote || readFrontmatterValue(row.story_file, 'remote');
        const remote = parseIssueRemote(remoteText);
        if (
          Number.isInteger(iid) &&
          iid > 0 &&
          remote &&
          sameProject(remote, context.issue_project) &&
          Number(remote.issueIid) === iid
        ) {
          ticket = { ref: String(row.ref ?? ref), tracker_id: String(iid), remote: remoteText };
          closingReference = {
            issue_iid: String(iid),
            text: buildClosingReference(context.code_project, context.issue_project, iid),
          };
        }
      } catch {
        // Invalid or unadmitted branch context is reported without inventing a closing reference.
      }
    }
  }
  return {
    ok: true,
    project_root: context.project_root,
    output_folder: context.output_folder,
    worktree_root: context.worktree_root,
    tea_artifacts: context.tea_artifacts,
    store: context.store,
    repo_configured: context.repo_configured,
    code_project: publicProject(context.code_project),
    issue_project: publicProject(context.issue_project),
    same_project: context.same_project,
    same_host: context.same_host,
    repo_flag: context.repo_flag,
    branch: context.branch,
    ticket_key: context.ticket_key,
    ticket,
    closing_reference: closingReference,
  };
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  process.exitCode = await runCliMain(resolveRepo);
}
