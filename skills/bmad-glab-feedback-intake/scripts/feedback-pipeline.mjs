#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  loadPolicy,
  trustedRoles,
  validatePolicy,
} from '../../bmad-glab-autopilot/scripts/intake-core.mjs';
import {
  addIssueNote,
  annotateIssueNotes,
  CliError,
  getIssue,
  listIssueNotes,
  listIssues,
  resolveRepositoryContext,
  runCliMain,
  updateIssue,
} from '../../bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';
import {
  assertIsolatedAnalysisEnv,
  modelKeyEnvNames,
  runModelAnalysis,
} from './feedback-analysis.mjs';
import {
  buildUntrustedEnvelope,
  FEEDBACK_STATUS_LABELS,
  labelsAfterFeedbackStatus,
  proposalHash,
  resolveFeedbackAuthorRole,
  sourceHash,
  validateProposal,
} from './feedback-core.mjs';
import { parseProposalComments, renderProposalComment } from './feedback-proposal.mjs';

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

function defaultPolicyPath(root) {
  return path.join(root, '_bmad/custom/glab-intake.toml');
}

function feedbackLabels(issue) {
  return (issue.labels ?? []).filter((label) => String(label).startsWith('feedback:'));
}

function templateMatches(description, templates) {
  const text = String(description ?? '');
  return (templates ?? [])
    .filter((template) =>
      (template.required_headings ?? []).every((heading) => text.includes(`## ${heading}`)),
    )
    .map((template) => template.id);
}

export async function collectFeedback(options) {
  const context = await resolveRepositoryContext({
    projectRoot: options.project_root,
    allowUnconfigured: false,
  });
  const policyPath = options.policy ?? defaultPolicyPath(context.project_root);
  const policy = loadPolicy(policyPath);
  const checked = validatePolicy(policy, { strict: true });
  if (!checked.ok) {
    throw new CliError(`policy validation failed: ${checked.errors.join(', ')}`, {
      code: 'policy_invalid',
      exitCode: 2,
    });
  }
  const external = policy.intake?.external_feedback ?? {};
  if (!external.enabled) {
    return {
      ok: true,
      skipped: true,
      reason: 'external_feedback_disabled',
      candidates: [],
      excluded: [],
    };
  }
  const allIssues = await listIssues(context.issue_project, { state: 'opened' });
  const feedbackIssues = allIssues.filter(
    (issue) =>
      feedbackLabels(issue).length > 0 ||
      /<!--\s*bmad-glab:feedback-template=/.test(String(issue.description ?? '')) ||
      templateMatches(issue.description, external.templates).length > 0,
  );
  const perAuthor = new Map();
  for (const issue of feedbackIssues) {
    const id = issue.author?.id ?? 'unknown';
    perAuthor.set(id, (perAuthor.get(id) ?? 0) + 1);
  }
  const candidates = [];
  const excluded = [];
  const maxPerRun = Number(external.max_per_run ?? 10);
  const maxPerAuthorOpen = Number(external.max_per_author_open ?? 3);
  const maxBody = Number(external.max_body_chars ?? 12000);
  let collected = 0;
  for (const issue of feedbackIssues) {
    if (options.issue && Number(options.issue) !== Number(issue.iid)) continue;
    if (collected >= maxPerRun) {
      excluded.push({ issue_iid: issue.iid, reason: 'max_per_run' });
      continue;
    }
    if ((perAuthor.get(issue.author?.id ?? 'unknown') ?? 0) > maxPerAuthorOpen) {
      excluded.push({ issue_iid: issue.iid, reason: 'max_per_author_open' });
      continue;
    }
    if (String(issue.description ?? '').length > maxBody) {
      excluded.push({ issue_iid: issue.iid, reason: 'body_too_large' });
      continue;
    }
    const roleResult = await resolveFeedbackAuthorRole(context.issue_project, issue.author?.id);
    const allowedRoles = new Set(external.author_roles ?? ['none', 'guest', 'reporter']);
    if (!allowedRoles.has(roleResult.role)) {
      excluded.push({ issue_iid: issue.iid, reason: 'author_not_external', role: roleResult.role });
      continue;
    }
    const comments = await listIssueNotes(context.issue_project, issue.iid);
    const envelope = buildUntrustedEnvelope(issue, comments, policy);
    const profileName =
      policy.intake?.external_feedback?.analysis?.model_profile ??
      policy.models?.roles?.feedback_analysis ??
      '';
    const profile = policy.models?.profiles?.[profileName] ?? {};
    const templateIds = templateMatches(issue.description, external.templates);
    candidates.push({
      issue_iid: issue.iid,
      issue_url: issue.web_url,
      author_role: roleResult.role,
      template_ids: templateIds,
      envelope,
      model_profile: {
        name: profileName,
        provider: profile.provider ?? '',
        model: profile.model ?? '',
        base_url: profile.base_url ?? '',
        wire_api: profile.wire_api ?? 'responses',
        api_key_env: profile.api_key_env ?? '',
      },
      templates: external.templates ?? [],
    });
    collected += 1;
  }
  const report = {
    ok: true,
    mode: 'collect',
    issue_project: context.issue_project.pathWithNamespace,
    candidates,
    excluded,
  };
  if (options.output) {
    writeFileSync(options.output, `${JSON.stringify(report, null, 2)}\n`);
  }
  return report;
}

export async function analyzeFeedback(options) {
  if (!options.input)
    throw new CliError('--input is required', { code: 'argument_invalid', exitCode: 2 });
  const input = JSON.parse(readFileSync(options.input, 'utf8'));
  const candidates = input.candidates ?? [];
  if (candidates.length === 0) {
    return { ok: true, mode: 'analyze', proposals: [], skipped: true, reason: 'no_candidates' };
  }
  const keyEnvs = new Set(
    candidates.map((item) => item.model_profile?.api_key_env).filter(Boolean),
  );
  if (keyEnvs.size !== 1) {
    throw new CliError('candidates must share one isolated model key environment', {
      code: 'isolation_failed',
      exitCode: 2,
    });
  }
  const [allowedKeyEnv] = keyEnvs;
  assertIsolatedAnalysisEnv(process.env, allowedKeyEnv);
  const proposals = [];
  const failures = [];
  for (const candidate of candidates) {
    const profile = { ...candidate.model_profile, name: candidate.model_profile.name };
    const apiKey = options.mock_response ? '' : (process.env[allowedKeyEnv] ?? '');
    try {
      const result = await runModelAnalysis({
        task: 'feedback',
        envelope: candidate.envelope,
        profile,
        apiKey,
        templates: candidate.templates,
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

export async function writebackFeedback(options) {
  const modelKeyEnvs = modelKeyEnvNames(process.env);
  if (modelKeyEnvs.length > 0) {
    throw new CliError(`writeback must not receive model keys: ${modelKeyEnvs.join(',')}`, {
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
  const policy = existsSync(policyPath) ? loadPolicy(policyPath) : {};
  const allowedRoles = existsSync(policyPath)
    ? trustedRoles(policy, 'command')
    : new Set(['owner', 'maintainer']);
  const items = [];
  for (const item of input.proposals ?? []) {
    if (options.dry_run) {
      items.push({
        issue_iid: item.issue_iid,
        status: 'would_write',
        proposal_hash: item.proposal_hash,
      });
      continue;
    }
    const issue = await getIssue(context.issue_project, Number(item.issue_iid));
    const currentHash = sourceHash(issue.title, issue.description);
    if (currentHash !== item.source_hash) {
      items.push({ issue_iid: item.issue_iid, status: 'conflict', reason: 'source_changed' });
      continue;
    }
    const validation = validateProposal(item.proposal, { source_hash: currentHash });
    if (!validation.ok) {
      items.push({ issue_iid: item.issue_iid, status: 'skipped', reason: 'proposal_invalid' });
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
    const notes = await annotateIssueNotes(
      context.issue_project,
      await listIssueNotes(context.issue_project, issue.iid),
      allowedRoles,
    );
    const existing = parseProposalComments(notes).some(
      (entry) => entry.valid && entry.proposal_hash === item.proposal_hash,
    );
    if (existing) {
      items.push({ issue_iid: issue.iid, status: 'noop', proposal_hash: item.proposal_hash });
      continue;
    }
    const desiredStatus = ['story', 'spike', 'bug'].includes(item.proposal.kind)
      ? FEEDBACK_STATUS_LABELS.proposed
      : FEEDBACK_STATUS_LABELS.needs_clarification;
    const originalLabels = [...(issue.labels ?? [])];
    const nextLabels = labelsAfterFeedbackStatus(originalLabels, desiredStatus);
    const rendered = renderProposalComment(item.proposal, {
      source_hash: currentHash,
      model_profile: item.model_profile,
      model_name: item.model,
    });
    await updateIssue(context.issue_project, issue.iid, { labels: nextLabels.join(',') });
    try {
      const note = await addIssueNote(context.issue_project, issue.iid, rendered.body);
      items.push({
        issue_iid: issue.iid,
        status: 'written',
        proposal_hash: rendered.hash,
        note_id: note.id,
        label: desiredStatus,
      });
    } catch (error) {
      await updateIssue(context.issue_project, issue.iid, { labels: originalLabels.join(',') });
      items.push({
        issue_iid: issue.iid,
        status: 'failed',
        reason: 'writeback_failed',
        message: String(error.message || error),
      });
    }
  }
  return {
    ok: items.every((item) => !['conflict', 'failed', 'skipped'].includes(item.status)),
    mode: 'writeback',
    issue_project: context.issue_project.pathWithNamespace,
    items,
  };
}

export async function runFeedbackPipeline(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help || options._.length === 0) {
    return {
      ok: true,
      usage:
        'feedback-pipeline.mjs <collect|analyze|writeback> [--project-root <dir>] [--policy <file>] [--input <file>] [--output <file>]',
    };
  }
  if (options._[0] === 'collect') return collectFeedback(options);
  if (options._[0] === 'analyze') return analyzeFeedback(options);
  if (options._[0] === 'writeback') return writebackFeedback(options);
  throw new CliError(`unknown feedback pipeline command: ${options._[0]}`, {
    code: 'command_invalid',
    exitCode: 2,
  });
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) process.exitCode = await runCliMain(runFeedbackPipeline);
