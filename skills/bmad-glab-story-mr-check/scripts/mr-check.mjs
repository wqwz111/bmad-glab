#!/usr/bin/env node
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  CliError,
  checkMergeRequestCi,
  getMergeRequest,
  listMergeRequests,
  resolveRepositoryContext,
  runCliMain,
  runGit,
} from '../../bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';

function parseArgs(argv) {
  const options = { waitSeconds: 0 };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--project-root') options.projectRoot = argv[++index];
    else if (token === '--mr') options.mr = argv[++index];
    else if (token === '--wait-seconds') options.waitSeconds = Number(argv[++index]);
    else if (token === '--assert-head') options.assertHead = argv[++index];
    else if (token === '--help' || token === '-h') options.help = true;
    else
      throw new CliError(`unknown argument: ${token}`, { code: 'argument_invalid', exitCode: 2 });
  }
  return options;
}

export async function checkStoryMr(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    return {
      ok: true,
      usage:
        'mr-check.mjs [--mr <iid>] [--project-root <dir>] [--wait-seconds 0..60] [--assert-head <sha>]',
    };
  }
  const context = await resolveRepositoryContext({
    projectRoot: options.projectRoot,
    allowUnconfigured: true,
  });
  let mrIid = options.mr ? Number(options.mr) : null;
  if (!mrIid) {
    const branch = context.branch;
    if (!branch.startsWith('story/')) {
      throw new CliError('not on a story/<ticket_key> branch', {
        code: 'branch_not_story',
        exitCode: 2,
      });
    }
    const list = await listMergeRequests(context.code_project, {
      sourceBranch: branch,
      state: 'opened',
    });
    if (list.length !== 1) {
      throw new CliError('expected exactly one open MR for the story branch', {
        code: 'mr_not_unique',
        exitCode: 2,
      });
    }
    mrIid = list[0].iid;
  }
  if (!Number.isInteger(mrIid) || mrIid <= 0) {
    throw new CliError('--mr must be a positive IID', { code: 'argument_invalid', exitCode: 2 });
  }
  const mr = await getMergeRequest(context.code_project, mrIid);
  const localHead = context.branch.startsWith('story/')
    ? await runGit(['rev-parse', 'HEAD'], { cwd: context.project_root })
    : '';
  if (options.assertHead && localHead && options.assertHead !== localHead) {
    throw new CliError('--assert-head does not match the local worktree HEAD', {
      code: 'local_head_mismatch',
      exitCode: 2,
    });
  }
  const expectedHead = options.assertHead || localHead;
  if (expectedHead) {
    if (!mr?.sha || mr.sha !== expectedHead) {
      throw new CliError('assert-head does not match MR head SHA', {
        code: 'mr_head_mismatch',
        exitCode: 2,
      });
    }
  }
  const report = await checkMergeRequestCi(context.code_project, mrIid, {
    waitSeconds: options.waitSeconds,
    expectedHead,
  });
  return {
    ok: true,
    repo: context.code_project.pathWithNamespace,
    ticket_ref: context.ticket_key || null,
    wait_seconds: options.waitSeconds,
    ...report,
    green: report.state === 'green',
  };
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) process.exitCode = await runCliMain(checkStoryMr);
