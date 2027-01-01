#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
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
} from '../../bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';

const SKILL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE_TEMPLATE = path.join(SKILL_ROOT, 'assets/ticketing-store-config.toml');

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--project-root') options.projectRoot = argv[++index];
    else if (token === '--disabled') options.disabled = true;
    else if (token === '--enable') options.enable = true;
    else if (token === '--dry-run') options.dryRun = true;
    else if (token === '--replace-store') options.replaceStore = true;
    else if (token === '--help' || token === '-h') options.help = true;
    else
      throw new CliError(`unknown argument: ${token}`, { code: 'argument_invalid', exitCode: 2 });
  }
  return options;
}

function frontmatterField(text, key) {
  if (!text.startsWith('---\n')) return '';
  const end = text.indexOf('\n---\n', 4);
  if (end < 0) return '';
  const block = text.slice(4, end);
  const match = block.match(new RegExp(`^${key}:\\s*(.*)$`, 'm'));
  if (!match) return '';
  return match[1].trim().replace(/^["']|["']$/g, '');
}

async function runTickets(projectRoot, args) {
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

function collectEpicFiles(outputFolder) {
  if (!existsSync(outputFolder)) return [];
  const files = [];
  for (const entry of readdirSync(outputFolder, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('initiative-')) continue;
    const ticketsDir = path.join(outputFolder, entry.name, 'tickets');
    if (!existsSync(ticketsDir)) continue;
    for (const epic of readdirSync(ticketsDir, { withFileTypes: true })) {
      if (!epic.isDirectory() || !epic.name.startsWith('epic-')) continue;
      const file = path.join(ticketsDir, epic.name, `${epic.name}.md`);
      if (existsSync(file)) files.push(file);
    }
  }
  return files;
}

async function validateMapping(item, context, seen) {
  const iid = String(item.tracker_id ?? '');
  const remote = String(item.remote ?? '');
  if (!iid || !remote) {
    throw new CliError(`formal ticket is missing tracker_id or remote: ${item.label}`, {
      code: 'mapping_missing',
      exitCode: 2,
      details: { ticket: item.label },
    });
  }
  if (seen.has(iid)) {
    throw new CliError(`duplicate tracker_id ${iid}`, {
      code: 'tracker_duplicate',
      exitCode: 2,
      details: { tracker_id: iid, first: seen.get(iid), duplicate: item.label },
    });
  }
  seen.set(iid, item.label);
  const parsed = parseIssueRemote(remote);
  if (!parsed || !sameProject(parsed, context.issue_project) || String(parsed.issueIid) !== iid) {
    throw new CliError(`ticket remote does not match issueProject/IID: ${item.label}`, {
      code: 'remote_mismatch',
      exitCode: 2,
      details: { ticket: item.label, remote, issue_project: context.issue_project.key },
    });
  }
  const issue = await getIssue(context.issue_project, Number(iid));
  if (!issue || Number(issue.iid) !== Number(iid)) {
    throw new CliError(`live issue is missing for ${item.label}`, {
      code: 'live_issue_missing',
      exitCode: 2,
      details: { ticket: item.label, tracker_id: iid },
    });
  }
  return issue;
}

export async function runStoryInit(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    return {
      ok: true,
      usage:
        'bmad-glab-story-init [--project-root <dir>] [--disabled|--enable] [--dry-run] [--replace-store]',
    };
  }
  let context = await resolveRepositoryContext({
    projectRoot: options.projectRoot,
    allowUnconfigured: true,
  });
  const storePath = path.join(context.project_root, '_bmad/custom/ticketing-store-config.toml');
  let storeAction = 'unchanged';
  if (context.store !== 'gitlab') {
    if (context.store && !options.replaceStore) {
      throw new CliError(
        'another ticket store is configured (' +
          context.store +
          '); pass --replace-store to replace it explicitly',
        { code: 'store_conflict', exitCode: 2 },
      );
    }
    storeAction = options.dryRun ? 'would_create' : 'created';
    if (!options.dryRun) {
      const template = readFileSync(STORE_TEMPLATE, 'utf8');
      writeFileSync(storePath, template);
      context = await resolveRepositoryContext({ projectRoot: context.project_root });
    }
  }
  if (options.dryRun && context.store !== 'gitlab') {
    return {
      ok: true,
      dry_run: true,
      store_action: storeAction,
      store_path: path.relative(context.project_root, storePath),
      autopilot: { action: 'would_install' },
    };
  }
  const status = await runTickets(context.project_root, ['status']);
  const formal = status.tickets ?? [];
  if (formal.length === 0) {
    throw new CliError('ticket tree has no formal tickets', { code: 'tickets_empty', exitCode: 2 });
  }
  const seen = new Map();
  for (const row of formal) {
    await validateMapping(
      {
        tracker_id: row.tracker_id,
        remote:
          row.remote ||
          readFrontmatterValue(resolveTicketFilePath(context.output_folder, row), 'remote'),
        label: row.ref,
      },
      context,
      seen,
    );
  }
  const epicFiles = collectEpicFiles(context.output_folder);
  for (const file of epicFiles) {
    const text = readFileSync(file, 'utf8');
    const trackerId = frontmatterField(text, 'tracker_id');
    const remote = frontmatterField(text, 'remote');
    if (!trackerId && !remote) continue;
    await validateMapping(
      {
        tracker_id: trackerId,
        remote,
        label: path.relative(context.project_root, file),
      },
      context,
      seen,
    );
  }
  let autopilot;
  if (options.dryRun) {
    autopilot = { action: options.disabled ? 'would_disable' : 'would_install' };
  } else {
    const installerPath = path.resolve(
      SKILL_ROOT,
      '../bmad-glab-story-setup-autopilot/scripts/install-autopilot.mjs',
    );
    const installer = await import(pathToFileURL(installerPath).href);
    autopilot = await installer.installAutopilot({
      projectRoot: context.project_root,
      disabled: Boolean(options.disabled),
      enable: Boolean(options.enable),
    });
  }
  return {
    ok: true,
    dry_run: Boolean(options.dryRun),
    store: 'gitlab',
    store_action: storeAction,
    issue_project: context.issue_project.pathWithNamespace,
    code_project: context.code_project.pathWithNamespace,
    same_project: context.same_project,
    tickets_validated: formal.length,
    epics_validated: epicFiles.length,
    autopilot,
  };
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  process.exitCode = await runCliMain(runStoryInit);
}
