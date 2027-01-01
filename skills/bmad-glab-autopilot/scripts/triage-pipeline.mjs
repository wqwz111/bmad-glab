#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  assertIsolatedAnalysisEnv,
  modelKeyEnvNames,
  runModelAnalysis,
} from '../../bmad-glab-feedback-intake/scripts/feedback-analysis.mjs';
import {
  proposalHash,
  sourceHash,
  validateProposal,
} from '../../bmad-glab-feedback-intake/scripts/feedback-core.mjs';
import {
  addIssueNote,
  annotateIssueNotes,
  CliError,
  getIssue,
  listIssueNotes,
  resolveRepositoryContext,
  runCliMain,
} from '../../bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';
import { loadPolicy, trustedRoles, typeMatches } from './intake-core.mjs';

const FENCE = String.fromCharCode(96).repeat(3);

function parseArgs(argv) {
  const options = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) {
      options._.push(token);
      continue;
    }
    const key = token.slice(2).replaceAll('-', '_');
    if (['dry-run', 'help'].includes(token.slice(2))) {
      options[key] = true;
      continue;
    }
    const value = argv[++index];
    if (!value)
      throw new CliError(`missing value for ${token}`, { code: 'argument_invalid', exitCode: 2 });
    options[key] = value;
  }
  return options;
}

export function renderTriageProposalComment(item) {
  const lines = [
    '<!-- bmad-glab:triage-proposal hash=' +
      item.proposal_hash +
      ' source_hash=' +
      item.source_hash +
      ' model_profile=' +
      item.model_profile +
      ' -->',
    '## bmad-glab 类型分诊提案',
    '',
    `- 建议分类：${item.proposal.kind}`,
    `- 标题：${item.proposal.title}`,
    `- 置信度：${item.proposal.confidence}`,
    '',
    item.proposal.summary,
    '',
    '维护者确认后评论 /bmad admit；模型不会修改类型标签、状态或本地工单。',
    '',
    `${FENCE}json`,
    JSON.stringify(item.proposal, null, 2),
    FENCE,
  ];
  return `${lines.join('\n')}\n`;
}

export function parseTriageProposals(notes = []) {
  const results = [];
  for (const note of notes) {
    if (note?.trusted !== true) continue;
    const body = String(note.body ?? '');
    const marker = body.match(
      /^\s*<!--\s*bmad-glab:triage-proposal\s+hash=([a-f0-9]{64})\s+source_hash=([a-f0-9]{64})\s+model_profile=([^\s]+)\s*-->/,
    );
    if (!marker) continue;
    const match = body.match(new RegExp(`${FENCE}json\\s*([\\s\\S]*?)\\s*${FENCE}`));
    if (!match) continue;
    let proposal;
    try {
      proposal = JSON.parse(match[1]);
    } catch {
      continue;
    }
    if (!validateProposal(proposal, { source_hash: marker[2] }).ok) continue;
    const hash = proposalHash(proposal, {
      source_hash: marker[2],
      model_profile: marker[3],
    });
    if (hash !== marker[1]) continue;
    results.push({
      proposal,
      source_hash: marker[2],
      model_profile: marker[3],
      proposal_hash: hash,
      note_id: note.id,
      created_at: note.created_at,
    });
  }
  return results.sort((left, right) =>
    String(right.created_at).localeCompare(String(left.created_at)),
  );
}

export async function analyzeTriage(options) {
  if (!options.input)
    throw new CliError('--input is required', { code: 'argument_invalid', exitCode: 2 });
  const input = JSON.parse(readFileSync(options.input, 'utf8'));
  const candidates = input.triage_candidates ?? [];
  if (candidates.length === 0) {
    return { ok: true, mode: 'analyze', proposals: [], failures: [], skipped: true };
  }
  const keyEnvs = new Set(
    candidates.map((item) => item.model_profile?.api_key_env).filter(Boolean),
  );
  if (keyEnvs.size !== 1) {
    throw new CliError('triage candidates must share one model key environment', {
      code: 'isolation_failed',
      exitCode: 2,
    });
  }
  const [allowedKeyEnv] = keyEnvs;
  assertIsolatedAnalysisEnv(process.env, allowedKeyEnv);
  const proposals = [];
  const failures = [];
  for (const candidate of candidates) {
    try {
      const result = await runModelAnalysis({
        task: 'triage',
        envelope: candidate.envelope,
        profile: candidate.model_profile,
        apiKey: options.mock_response ? '' : (process.env[allowedKeyEnv] ?? ''),
        templates: [],
        mockResponseFile: options.mock_response,
      });
      proposals.push({
        issue_iid: candidate.issue_iid,
        issue_url: candidate.issue_url,
        ...result,
      });
    } catch (error) {
      failures.push({
        issue_iid: candidate.issue_iid,
        failure_kind: error.code ?? 'model_failed',
        message: String(error.message || error),
      });
    }
  }
  if (options.output) {
    writeFileSync(options.output, `${JSON.stringify({ proposals, failures }, null, 2)}\n`);
  }
  return {
    ok: failures.length === 0,
    exitCode: failures.length === 0 ? 0 : 1,
    mode: 'analyze',
    proposals,
    failures,
  };
}

export async function writebackTriage(options) {
  const modelKeys = modelKeyEnvNames(process.env);
  if (modelKeys.length > 0) {
    throw new CliError('triage writeback must not receive model keys', {
      code: 'isolation_failed',
      exitCode: 2,
    });
  }
  if (!options.input)
    throw new CliError('--input is required', { code: 'argument_invalid', exitCode: 2 });
  const input = JSON.parse(readFileSync(options.input, 'utf8'));
  const context = await resolveRepositoryContext({
    projectRoot: options.project_root,
    allowUnconfigured: false,
  });
  const policyPath =
    options.policy ?? path.join(context.project_root, '_bmad/custom/glab-intake.toml');
  const policy = loadPolicy(policyPath);
  const allowedRoles = trustedRoles(policy, 'command');
  const items = [];
  for (const item of input.proposals ?? []) {
    const issue = await getIssue(context.issue_project, Number(item.issue_iid));
    const currentHash = sourceHash(issue.title, issue.description);
    if (currentHash !== item.source_hash) {
      items.push({ issue_iid: issue.iid, status: 'conflict', reason: 'source_changed' });
      continue;
    }
    if (typeMatches(issue.labels ?? [], policy).length > 0) {
      items.push({ issue_iid: issue.iid, status: 'noop', reason: 'type_already_present' });
      continue;
    }
    const validation = validateProposal(item.proposal, { source_hash: currentHash });
    if (!validation.ok) {
      items.push({ issue_iid: issue.iid, status: 'conflict', reason: 'proposal_invalid' });
      continue;
    }
    const expectedHash = proposalHash(item.proposal, {
      source_hash: item.source_hash,
      model_profile: item.model_profile,
    });
    if (!item.proposal_hash || expectedHash !== item.proposal_hash) {
      items.push({
        issue_iid: issue.iid,
        status: 'conflict',
        reason: 'proposal_hash_mismatch',
      });
      continue;
    }
    if (options.dry_run) {
      items.push({
        issue_iid: issue.iid,
        status: 'would_write',
        proposal_hash: item.proposal_hash,
      });
      continue;
    }
    const notes = await annotateIssueNotes(
      context.issue_project,
      await listIssueNotes(context.issue_project, issue.iid),
      allowedRoles,
    );
    if (parseTriageProposals(notes).some((entry) => entry.proposal_hash === item.proposal_hash)) {
      items.push({ issue_iid: issue.iid, status: 'noop', proposal_hash: item.proposal_hash });
      continue;
    }
    const note = await addIssueNote(
      context.issue_project,
      issue.iid,
      renderTriageProposalComment(item),
    );
    items.push({
      issue_iid: issue.iid,
      status: 'written',
      note_id: note.id,
      proposal_hash: item.proposal_hash,
    });
  }
  return {
    ok: items.every((item) => !['conflict', 'failed'].includes(item.status)),
    mode: 'writeback',
    issue_project: context.issue_project.pathWithNamespace,
    items,
  };
}

export async function runTriagePipeline(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help || options._.length === 0) {
    return {
      ok: true,
      usage:
        'triage-pipeline.mjs <analyze|writeback> --input <file> [--output <file>] [--mock-response <file>]',
    };
  }
  if (options._[0] === 'analyze') return analyzeTriage(options);
  if (options._[0] === 'writeback') return writebackTriage(options);
  throw new CliError(`unknown triage command: ${options._[0]}`, {
    code: 'command_invalid',
    exitCode: 2,
  });
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) process.exitCode = await runCliMain(runTriagePipeline);
