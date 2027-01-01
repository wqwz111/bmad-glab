#!/usr/bin/env node
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadPolicy, trustedRoles } from '../../bmad-glab-autopilot/scripts/intake-core.mjs';
import {
  addIssueNote,
  annotateIssueNotes,
  CliError,
  getIssue,
  listIssueNotes,
  resolveRepositoryContext,
  runCliMain,
  runSubprocess,
  updateIssue,
} from '../../bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';
import { acquireStoreLock, labelsAfterFeedbackStatus, sourceHash } from './feedback-core.mjs';
import { latestValidProposal } from './feedback-proposal.mjs';

function parseArgs(argv) {
  const options = {};
  const args = argv[0] === 'accept' ? argv.slice(1) : argv;
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    const next = () => {
      const value = args[++index];
      if (!value)
        throw new CliError(`missing value for ${token}`, { code: 'argument_invalid', exitCode: 2 });
      return value;
    };
    if (token === '--project-root') options.projectRoot = next();
    else if (token === '--policy') options.policy = next();
    else if (token === '--issue') options.issue = Number(next());
    else if (token === '--type') options.type = next();
    else if (token === '--epic') options.epic = next();
    else if (token === '--dry-run') options.dryRun = true;
    else if (token === '--help' || token === '-h') options.help = true;
    else
      throw new CliError(`unknown argument: ${token}`, { code: 'argument_invalid', exitCode: 2 });
  }
  return options;
}

function yamlString(value) {
  return JSON.stringify(String(value ?? ''));
}

function acceptanceCommand(note, type) {
  if (note.trusted !== true) return false;
  const firstLine = String(note.body ?? '')
    .trim()
    .split(/\r?\n/, 1)[0]
    .trim();
  return new RegExp(`^/bmad\\s+accept-feedback\\s+${type}\\b`).test(firstLine);
}

function slugFor(issueIid, type) {
  return `${type}-issue-${issueIid}`;
}

function findTrackerFiles(_root, trackerId, outputFolder) {
  const hits = [];
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const target = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '.archive' || entry.name === '.bmad-glab') continue;
        walk(target);
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        const text = readFileSync(target, 'utf8');
        if (new RegExp(`^tracker_id:\\s*["']?${trackerId}["']?\\s*$`, 'm').test(text)) {
          hits.push(target);
        }
      }
    }
  };
  walk(outputFolder);
  return hits;
}

async function ticketsStatus(projectRoot, container) {
  const result = await runSubprocess(
    'uv',
    [
      'run',
      '_bmad/method/scripts/tickets.py',
      '--project-root',
      projectRoot,
      'status',
      ...(container ? [container] : []),
    ],
    { cwd: projectRoot, timeoutMs: 60_000 },
  );
  if (result.status !== 0) {
    throw new CliError(result.stderr.trim() || result.stdout.trim() || 'tickets.py status failed', {
      code: 'tickets_invalid',
      exitCode: 2,
    });
  }
  return JSON.parse(result.stdout);
}

function renderBacklogTicket({ proposal, issue, type, sourceHashValue, proposalHash }) {
  const lines = [
    '---',
    `tracker_id: ${yamlString(issue.iid)}`,
    `remote: ${yamlString(issue.web_url)}`,
    'tracker_status: "backlog"',
    `type: ${yamlString(type)}`,
    `title: ${yamlString(proposal.title)}`,
    `source: ${yamlString(issue.web_url)}`,
    'feedback_accepted: true',
    'origin: "external_feedback"',
    `admitted_at: ${yamlString(new Date().toISOString())}`,
    `admitted_from_hash: ${yamlString(`sha256:${sourceHashValue}`)}`,
    `feedback_source_hash: ${yamlString(sourceHashValue)}`,
    `feedback_proposal_hash: ${yamlString(proposalHash)}`,
    'refined: true',
    'hitl: false',
    'risk: "medium"',
    '---',
    '',
    `# ${proposal.title}`,
    '',
    '## Description',
    '',
    proposal.summary,
    '',
    '## Requirements',
    '',
    ...proposal.acceptance_criteria.map((item) => `- ${item}`),
    '',
    '## Invariants & Boundaries',
    '',
    ...(proposal.non_goals.length
      ? proposal.non_goals.map((item) => `- Non-goal: ${item}`)
      : ['- Non-goal: 不修改原始外部反馈 issue 的来源记录。']),
    '',
    '## Verification',
    '',
    'Verify: 在 GitLab story 分支完成实现并通过 TEA gate、自动化测试与 MR review。',
    '',
    '## References',
    '',
    `- feedback-source — ${issue.web_url}`,
    '',
  ];
  return lines.join('\n');
}

function renderEpicLeaf({ proposal, issue, type, epicSlug, id, sourceHashValue, proposalHash }) {
  const lines = [
    '---',
    `tracker_id: ${yamlString(issue.iid)}`,
    `remote: ${yamlString(issue.web_url)}`,
    'tracker_status: "backlog"',
    `id: ${id}`,
    `type: ${yamlString(type)}`,
    `title: ${yamlString(proposal.title)}`,
    `parent: ${yamlString(epicSlug)}`,
    'covers: []',
    'okrs: []',
    'invariants: []',
    'context: []',
    'after: []',
    'assignee: ""',
    'feedback_accepted: true',
    'origin: "external_feedback"',
    `admitted_at: ${yamlString(new Date().toISOString())}`,
    `admitted_from_hash: ${yamlString(`sha256:${sourceHashValue}`)}`,
    `feedback_source_hash: ${yamlString(sourceHashValue)}`,
    `feedback_proposal_hash: ${yamlString(proposalHash)}`,
    'refined: true',
    'hitl: false',
    'risk: "medium"',
    '---',
    '',
    `# ${proposal.title}`,
    '',
    '## Description',
    '',
    proposal.summary,
    '',
    '## Requirements',
    '',
    ...proposal.acceptance_criteria.map((item) => `- **REQ-${id} — 外部反馈验收：** ${item}`),
    '',
    '## Invariants & Boundaries',
    '',
    '- Non-goal: 原始外部反馈 issue 保持来源记录，后续外部编辑不会静默覆盖本地工单。',
    '',
    '## Verification',
    '',
    'Verify: 在 story 分支通过 TEA gate、自动化测试与 MR review。',
    '',
    '## References',
    '',
    `- feedback-source — ${issue.web_url}`,
    '',
  ];
  return lines.join('\n');
}

function locateEpic(_projectRoot, outputFolder, epicName) {
  for (const entry of readdirSync(outputFolder, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('initiative-')) continue;
    const tickets = path.join(outputFolder, entry.name, 'tickets');
    if (!existsSync(tickets)) continue;
    for (const epic of readdirSync(tickets, { withFileTypes: true })) {
      if (epic.isDirectory() && epic.name === epicName) {
        const epicDir = path.join(tickets, epic.name);
        return {
          initiative: entry.name,
          epicDir,
          epicSlug: epic.name,
          tomlPath: path.join(epicDir, 'tickets', 'tickets.toml'),
        };
      }
    }
  }
  throw new CliError(`epic folder not found: ${epicName}`, { code: 'epic_missing', exitCode: 2 });
}

function nextEntryId(tomlText) {
  const ids = [...tomlText.matchAll(/^id\s*=\s*(\d+)/gm)].map((match) => Number(match[1]));
  return Math.max(0, ...ids) + 1;
}

export async function acceptFeedback({
  projectRoot,
  issueIid,
  type,
  epic = '',
  dryRun = false,
  policyPath = '',
} = {}) {
  if (!Number.isInteger(Number(issueIid)) || Number(issueIid) <= 0) {
    throw new CliError('--issue must be a positive IID', { code: 'argument_invalid', exitCode: 2 });
  }
  if (!['story', 'spike', 'bug'].includes(type)) {
    throw new CliError('--type must be story, spike, or bug', {
      code: 'argument_invalid',
      exitCode: 2,
    });
  }
  const context = await resolveRepositoryContext({ projectRoot });
  const issue = await getIssue(context.issue_project, Number(issueIid));
  if (issue?.state !== 'opened') {
    throw new CliError('live issue is missing or closed', { code: 'issue_not_open', exitCode: 2 });
  }
  const resolvedPolicyPath = path.resolve(
    policyPath || path.join(context.project_root, '_bmad/custom/glab-intake.toml'),
  );
  if (existsSync(resolvedPolicyPath)) {
    const currentPolicy = loadPolicy(resolvedPolicyPath);
    if (!currentPolicy.intake?.external_feedback?.enabled) {
      throw new CliError('external feedback intake is disabled by policy', {
        code: 'external_feedback_disabled',
        exitCode: 2,
      });
    }
  }
  const allowedRoles = existsSync(resolvedPolicyPath)
    ? trustedRoles(loadPolicy(resolvedPolicyPath), 'accept')
    : new Set(['owner', 'maintainer']);
  const notes = await annotateIssueNotes(
    context.issue_project,
    await listIssueNotes(context.issue_project, issue.iid),
    allowedRoles,
  );
  const commandNotes = notes
    .filter((note) => acceptanceCommand(note, type))
    .sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)));
  let trustedCommand = null;
  for (const note of commandNotes) {
    trustedCommand = note;
    break;
  }
  if (!trustedCommand) {
    throw new CliError('maintainer /bmad accept-feedback command is required', {
      code: 'acceptance_untrusted',
      exitCode: 2,
    });
  }
  const currentHash = sourceHash(issue.title, issue.description);
  const proposal = latestValidProposal(notes, currentHash);
  if (!proposal) {
    throw new CliError('no fresh valid feedback proposal exists for the current source', {
      code: 'proposal_missing_or_stale',
      exitCode: 2,
    });
  }
  if (proposal.proposal.kind !== type) {
    throw new CliError(`acceptance type does not match proposal kind: ${proposal.proposal.kind}`, {
      code: 'proposal_kind_mismatch',
      exitCode: 2,
    });
  }
  const existing = findTrackerFiles(context.project_root, String(issue.iid), context.output_folder);
  if (existing.length > 0) {
    throw new CliError('issue is already mapped to a local ticket', {
      code: 'duplicate_tracker_id',
      exitCode: 2,
      details: { files: existing.map((file) => path.relative(context.project_root, file)) },
    });
  }
  const plan = {
    issue_iid: issue.iid,
    issue_project: context.issue_project.pathWithNamespace,
    type,
    target: epic ? `epic:${epic}` : 'backlog',
    proposal_hash: proposal.proposal_hash,
    source_hash: currentHash,
    command_note: trustedCommand.id,
  };
  if (dryRun) return { ok: true, dry_run: true, plan };
  let lock;
  try {
    lock = acquireStoreLock(context.project_root);
  } catch (error) {
    throw new CliError(error.message, { code: 'lock_busy', exitCode: 2 });
  }
  let createdFile = null;
  let tomlBackup = null;
  let tomlPath = null;
  let originalLabels = [];
  let labelsUpdated = false;
  try {
    const currentIssue = await getIssue(context.issue_project, Number(issueIid));
    if (
      currentIssue?.state !== 'opened' ||
      sourceHash(currentIssue.title, currentIssue.description) !== proposal.source_hash
    ) {
      throw new CliError('issue content changed before feedback acceptance', {
        code: 'proposal_missing_or_stale',
        exitCode: 2,
      });
    }
    const currentNotes = await annotateIssueNotes(
      context.issue_project,
      await listIssueNotes(context.issue_project, Number(issueIid)),
      allowedRoles,
    );
    const currentHash = sourceHash(currentIssue.title, currentIssue.description);
    const currentProposal = latestValidProposal(currentNotes, currentHash);
    if (
      !currentProposal ||
      currentProposal.proposal_hash !== proposal.proposal_hash ||
      currentProposal.proposal.kind !== type
    ) {
      throw new CliError('feedback proposal changed before acceptance', {
        code: 'proposal_missing_or_stale',
        exitCode: 2,
      });
    }
    if (!currentNotes.some((note) => acceptanceCommand(note, type))) {
      throw new CliError('trusted acceptance command disappeared before write', {
        code: 'acceptance_untrusted',
        exitCode: 2,
      });
    }
    const currentExisting = findTrackerFiles(
      context.project_root,
      String(issue.iid),
      context.output_folder,
    );
    if (currentExisting.length > 0) {
      throw new CliError('issue is already mapped to a local ticket', {
        code: 'duplicate_tracker_id',
        exitCode: 2,
        details: {
          files: currentExisting.map((file) => path.relative(context.project_root, file)),
        },
      });
    }
    originalLabels = [...(currentIssue.labels ?? [])];
    if (epic) {
      const epicInfo = locateEpic(context.project_root, context.output_folder, epic);
      tomlPath = epicInfo.tomlPath;
      tomlBackup = existsSync(tomlPath) ? readFileSync(tomlPath, 'utf8') : '';
      const id = nextEntryId(tomlBackup);
      const leafPath = path.join(epicInfo.epicDir, 'tickets', `${type}-issue-${issue.iid}.md`);
      mkdirSync(path.dirname(leafPath), { recursive: true });
      writeFileSync(
        leafPath,
        renderEpicLeaf({
          proposal: proposal.proposal,
          issue: currentIssue,
          type,
          epicSlug: epicInfo.epicSlug,
          id,
          sourceHashValue: currentHash,
          proposalHash: proposal.proposal_hash,
        }),
      );
      createdFile = leafPath;
      const entry =
        '\n[[entry]]\nid = ' +
        id +
        '\ntype = ' +
        JSON.stringify(type) +
        '\ntitle = ' +
        JSON.stringify(proposal.proposal.title) +
        '\ndescription = ' +
        JSON.stringify(proposal.proposal.summary) +
        '\nverify = ' +
        JSON.stringify('运行 TEA gate、自动化测试与 MR review。') +
        '\ncovers = []\nokrs = []\ninvariants = []\nafter = []\nhitl = false\nrisk = "medium"\nrefine = true\n';
      writeFileSync(tomlPath, `${tomlBackup.trimEnd()}\n${entry}`);
      await ticketsStatus(context.project_root, epicInfo.epicDir);
    } else {
      const backlog = path.join(context.output_folder, 'backlog');
      mkdirSync(backlog, { recursive: true });
      createdFile = path.join(backlog, `${slugFor(issue.iid, type)}.md`);
      writeFileSync(
        createdFile,
        renderBacklogTicket({
          proposal: proposal.proposal,
          issue: currentIssue,
          type,
          sourceHashValue: currentHash,
          proposalHash: proposal.proposal_hash,
        }),
      );
      await ticketsStatus(context.project_root);
    }
    const nextLabels = [
      ...new Set([...labelsAfterFeedbackStatus(originalLabels, 'backlog'), type]),
    ];
    await updateIssue(context.issue_project, issue.iid, { labels: nextLabels.join(',') });
    labelsUpdated = true;
    await addIssueNote(
      context.issue_project,
      issue.iid,
      '<!-- bmad-glab-feedback:accepted issue=' +
        issue.iid +
        ' type=' +
        type +
        ' proposal=' +
        proposal.proposal_hash +
        ' -->\n已由 ' +
        trustedCommand.author_role +
        ' 接纳为本地 ' +
        type +
        ' 工单：' +
        path.relative(context.project_root, createdFile) +
        '。原始 issue 保留为来源记录，后续外部编辑默认不会覆盖本地工单。',
    );
    return {
      ok: true,
      dry_run: false,
      plan,
      local_file: path.relative(context.project_root, createdFile),
      changed_files: [
        path.relative(context.project_root, createdFile),
        ...(tomlPath ? [path.relative(context.project_root, tomlPath)] : []),
      ],
      labels: nextLabels,
    };
  } catch (error) {
    if (labelsUpdated) {
      await updateIssue(context.issue_project, issue.iid, {
        labels: originalLabels.join(','),
      }).catch(() => {});
    }
    if (createdFile && existsSync(createdFile)) unlinkSync(createdFile);
    if (tomlPath && tomlBackup !== null) writeFileSync(tomlPath, tomlBackup);
    throw error;
  } finally {
    lock?.release();
  }
}

export async function runFeedbackAcceptance(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    return {
      ok: true,
      usage:
        'accept-feedback.mjs accept --issue <iid> --type <story|spike|bug> [--project-root <dir>]',
    };
  }
  return acceptFeedback({
    projectRoot: options.projectRoot,
    issueIid: options.issue,
    type: options.type,
    epic: options.epic,
    dryRun: Boolean(options.dryRun),
    policyPath: options.policy,
  });
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) process.exitCode = await runCliMain(runFeedbackAcceptance);
