#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  artifactContainment,
  CliError,
  findProjectRoot,
  parseToml,
  runCliMain,
  runGit,
  sanitizeSingleLine,
} from '../../bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';

const TEA_VERSION = '4.10.3';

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
    else if (token === '--story') options.story = next();
    else if (token === '--run-key') options.runKey = next();
    else if (token === '--source-sha') options.sourceSha = next();
    else if (token === '--artifact-root') options.artifactRoot = next();
    else if (token === '--tea-root') options.teaRoot = next();
    else if (token === '--allow-manual-waiver') options.allowManualWaiver = true;
    else if (token === '--waiver-reason') options.waiverReason = next();
    else if (token === '--waiver-approved-by') options.waiverApprovedBy = next();
    else if (token === '--waiver-date') options.waiverDate = next();
    else if (token === '--waiver-scope') options.waiverScope = next();
    else if (token === '--help' || token === '-h') options.help = true;
    else
      throw new CliError(`unknown argument: ${token}`, { code: 'argument_invalid', exitCode: 2 });
  }
  return options;
}

function findTeaModule(explicitRoot) {
  const candidates = [];
  if (explicitRoot) {
    candidates.push(explicitRoot);
  } else {
    if (process.env.BMAD_TEA_ROOT) candidates.push(process.env.BMAD_TEA_ROOT);
    const cacheRoot = path.join(homedir(), '.codex', 'plugins', 'cache', 'bmad');
    if (existsSync(cacheRoot)) {
      for (const plugin of readdirSync(cacheRoot)) {
        if (!plugin.toLowerCase().includes('tea')) continue;
        const pluginDir = path.join(cacheRoot, plugin);
        if (!statSync(pluginDir).isDirectory()) continue;
        for (const version of readdirSync(pluginDir)) {
          candidates.push(path.join(pluginDir, version, 'skills'));
        }
      }
    }
  }
  for (const root of candidates) {
    const bmodCandidates = [path.join(root, 'bmod-tea', 'bmod.toml'), path.join(root, 'bmod.toml')];
    const bmodPath = bmodCandidates.find((candidate) => existsSync(candidate));
    if (!bmodPath) continue;
    const bmod = parseToml(readFileSync(bmodPath, 'utf8'));
    if (bmod.bmod?.version === TEA_VERSION) {
      return { root, version: bmod.bmod.version, bmodPath };
    }
  }
  throw new CliError('TEA 4.10.3 module was not found', {
    code: 'tea_unavailable',
    exitCode: 2,
  });
}

function loadJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function findOne(dir, regex, preferred = '') {
  if (!existsSync(dir)) return null;
  const entries = readdirSync(dir)
    .filter((name) => regex.test(name))
    .map((name) => path.join(dir, name))
    .filter((file) => statSync(file).isFile());
  if (entries.length === 0) return null;
  if (preferred) {
    const hit = entries.find((file) => file.includes(preferred));
    if (hit) return hit;
  }
  return entries.sort().at(-1);
}

function checkSummary(summary, { expectedSha, story, runKey }) {
  const problems = [];
  if (summary.collection_status !== 'COLLECTED') problems.push('collection_status_not_collected');
  if (summary.gate_status !== 'PASS') problems.push('trace_gate_not_pass');
  if (summary.source_sha !== expectedSha) problems.push('trace_source_sha_mismatch');
  if (story && String(summary.target?.id ?? '') !== String(story))
    problems.push('trace_target_mismatch');
  if (runKey && summary.runKey && summary.runKey !== runKey)
    problems.push('trace_run_key_mismatch');
  if ((summary.blockers ?? []).length > 0) problems.push('trace_blockers_present');
  const criteria = summary.gate_criteria ?? {};
  if (
    criteria.p0_status !== 'MET' ||
    criteria.p1_status !== 'MET' ||
    criteria.overall_status !== 'MET'
  ) {
    problems.push('trace_gate_criteria_not_met');
  }
  return problems;
}

function checkDecision(decision, { expectedSha, story, runKey }) {
  const problems = [];
  if (decision.collection_status !== 'COLLECTED') problems.push('decision_collection_status');
  if (decision.gate_status !== 'PASS') problems.push('decision_gate_not_pass');
  if (decision.source_sha && decision.source_sha !== expectedSha)
    problems.push('decision_source_sha_mismatch');
  if (story && String(decision.target?.id ?? '') !== String(story))
    problems.push('decision_target_mismatch');
  if (runKey && decision.runKey && decision.runKey !== runKey)
    problems.push('decision_run_key_mismatch');
  if ((decision.blockers ?? []).length > 0) problems.push('decision_blockers_present');
  if (decision.critical_open && decision.critical_open > 0) problems.push('critical_open');
  return problems;
}

export async function validateTeaGate(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    return {
      ok: true,
      usage:
        'validate-tea-gate.mjs --story <ref> --run-key <key> [--project-root <dir>] [--tea-root <dir>] [--source-sha <sha>]',
    };
  }
  const root = path.resolve(options.projectRoot || findProjectRoot() || '');
  if (!root || !existsSync(path.join(root, '_bmad/config.toml'))) {
    throw new CliError('BMAD project root not found', { code: 'bmad_missing', exitCode: 2 });
  }
  const config = parseToml(readFileSync(path.join(root, '_bmad/config.toml'), 'utf8'));
  const configuredArtifacts = config.modules?.tea?.test_artifacts;
  if (!configuredArtifacts) {
    throw new CliError('modules.tea.test_artifacts is not configured', {
      code: 'tea_unavailable',
      exitCode: 2,
    });
  }
  const tea = findTeaModule(options.teaRoot);
  for (const skill of [
    'bmad-tea-test-design',
    'bmad-tea-automate',
    'bmad-tea-test-review',
    'bmad-tea-trace',
  ]) {
    if (!existsSync(path.join(tea.root, skill, 'SKILL.md'))) {
      throw new CliError(`required TEA skill is missing: ${skill}`, {
        code: 'tea_unavailable',
        exitCode: 2,
      });
    }
  }
  const artifactRoot = path.resolve(
    root,
    options.artifactRoot ?? configuredArtifacts.replaceAll('{project-root}', root),
  );
  if (!existsSync(artifactRoot)) {
    throw new CliError('TEA artifact root does not exist', {
      code: 'tea_gate_failed',
      exitCode: 2,
    });
  }
  const contained = artifactContainment(root, path.relative(root, artifactRoot) || '.');
  const realRoot = realpathSync(root);
  const realArtifacts = realpathSync(artifactRoot);
  if (!realArtifacts.startsWith(realRoot + path.sep) || realArtifacts !== contained) {
    throw new CliError('TEA artifact root resolves outside the project', {
      code: 'tea_gate_failed',
      exitCode: 2,
    });
  }
  const expectedSha = options.sourceSha || (await runGit(['rev-parse', 'HEAD'], { cwd: root }));
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(expectedSha)) {
    throw new CliError('source SHA must be a full Git object ID', {
      code: 'argument_invalid',
      exitCode: 2,
    });
  }
  const runKey = options.runKey || '';
  const summaryPath = findOne(
    path.join(artifactRoot, 'trace'),
    /^e2e-trace-summary-.+\.json$/,
    runKey,
  );
  const decisionPath = findOne(
    path.join(artifactRoot, 'trace'),
    /^gate-decision-.+\.json$/,
    runKey,
  );
  const matrixPath = findOne(
    path.join(artifactRoot, 'trace'),
    /^traceability-matrix-.+\.md$/,
    runKey,
  );
  if (!summaryPath || !decisionPath) {
    if (
      options.allowManualWaiver &&
      options.waiverReason &&
      options.waiverApprovedBy &&
      options.waiverDate &&
      options.waiverScope
    ) {
      return {
        ok: true,
        gate_status: 'WAIVED',
        waiver: {
          reason: sanitizeSingleLine(options.waiverReason),
          approved_by: sanitizeSingleLine(options.waiverApprovedBy),
          date: sanitizeSingleLine(options.waiverDate),
          scope: sanitizeSingleLine(options.waiverScope),
        },
      };
    }
    throw new CliError('TEA trace summary or gate decision is missing', {
      code: 'tea_gate_failed',
      exitCode: 2,
    });
  }
  const summary = loadJson(summaryPath);
  const decision = loadJson(decisionPath);
  const problems = [
    ...checkSummary(summary, { expectedSha, story: options.story, runKey }),
    ...checkDecision(decision, { expectedSha, story: options.story, runKey }),
  ];
  if (summary.runKey && decision.runKey && summary.runKey !== decision.runKey) {
    problems.push('run_key_mismatch');
  }
  if (summary.target?.id && decision.target?.id && summary.target.id !== decision.target.id) {
    problems.push('target_mismatch');
  }
  if (problems.length > 0) {
    if (
      options.allowManualWaiver &&
      decision.gate_status === 'WAIVED' &&
      options.waiverReason &&
      options.waiverApprovedBy &&
      options.waiverDate &&
      options.waiverScope &&
      problems.every((item) => item.includes('not_pass'))
    ) {
      return {
        ok: true,
        gate_status: 'WAIVED',
        files: {
          summary: path.relative(root, summaryPath),
          decision: path.relative(root, decisionPath),
          matrix: matrixPath ? path.relative(root, matrixPath) : null,
        },
      };
    }
    throw new CliError(`TEA gate failed: ${[...new Set(problems)].join(', ')}`, {
      code: 'tea_gate_failed',
      exitCode: 2,
      details: { problems: [...new Set(problems)] },
    });
  }
  return {
    ok: true,
    gate_status: 'PASS',
    tea_version: tea.version,
    source_sha: expectedSha,
    artifact_root: path.relative(root, artifactRoot),
    files: {
      summary: path.relative(root, summaryPath),
      decision: path.relative(root, decisionPath),
      matrix: matrixPath ? path.relative(root, matrixPath) : null,
    },
    coverage: summary.coverage ?? null,
  };
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  process.exitCode = await runCliMain(validateTeaGate);
}
