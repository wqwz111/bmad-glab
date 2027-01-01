#!/usr/bin/env node
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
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
  runSubprocess,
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

function canonicalPath(target) {
  const absolute = path.resolve(target);
  const missing = [];
  let current = absolute;
  while (!existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) return absolute;
    missing.push(path.basename(current));
    current = parent;
  }
  return path.join(realpathSync(current), ...missing.reverse());
}

function frontmatterValue(text, key) {
  if (!text.startsWith('---\n')) return '';
  const end = text.indexOf('\n---\n', 4);
  if (end < 0) return '';
  const match = text.slice(4, end).match(new RegExp(`^${key}:\\s*(.*)$`, 'm'));
  if (!match) return '';
  return match[1].trim().replace(/^["']|["']$/g, '');
}

function tokenBoundaryMatch(name, token) {
  const escaped = String(token).replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[-_.])${escaped}(?:[-_.]|$)`).test(String(name));
}

function safeArtifactFile(realArtifacts, filePath) {
  const stat = lstatSync(filePath, { throwIfNoEntry: false });
  if (!stat) return { exists: false, file: null, unsafe: false };
  if (stat.isSymbolicLink()) return { exists: true, file: null, unsafe: true };
  const real = realpathSync(filePath);
  if (!real.startsWith(realArtifacts + path.sep) || !stat.isFile()) {
    return { exists: true, file: null, unsafe: true };
  }
  return { exists: true, file: filePath, unsafe: false };
}

function findStageFile(directory, stage, story, runKey, realArtifacts, epic = '') {
  if (!existsSync(directory)) return null;
  const exactNames = [
    ...(stage === 'test-design' && epic ? [`test-design-epic-${epic}.md`] : []),
    `${stage}-${runKey}.md`,
    `${stage}-${story}.md`,
  ];
  for (const exactName of [...new Set(exactNames)]) {
    const exact = safeArtifactFile(realArtifacts, path.join(directory, exactName));
    if (exact.unsafe) {
      throw new CliError('TEA stage artifact is a symlink or escapes the artifact root', {
        code: 'tea_gate_failed',
        exitCode: 2,
      });
    }
    if (exact.file && statSync(exact.file).size > 0) return exact.file;
  }
  for (const name of readdirSync(directory).sort()) {
    if (/progress/i.test(name)) continue;
    const matching = tokenBoundaryMatch(name, runKey) || tokenBoundaryMatch(name, story);
    if (!matching) continue;
    const checked = safeArtifactFile(realArtifacts, path.join(directory, name));
    if (checked.unsafe) {
      throw new CliError('TEA stage artifact is a symlink or escapes the artifact root', {
        code: 'tea_gate_failed',
        exitCode: 2,
      });
    }
    if (checked.file && statSync(checked.file).size > 0) return checked.file;
  }
  return null;
}

function checkSummary(summary, { expectedSha, story, runKey }) {
  const problems = [];
  if (summary.schema_version !== '0.3.0') problems.push('trace_schema_version_invalid');
  if (summary.collection_status !== 'COLLECTED') problems.push('collection_status_not_collected');
  if (summary.gate_status !== 'PASS') problems.push('trace_gate_not_pass');
  if (summary.gate_basis !== 'priority_thresholds') problems.push('trace_gate_basis_invalid');
  if (String(summary.source_sha ?? '').toLowerCase() !== expectedSha) {
    problems.push('trace_source_sha_mismatch');
  }
  if (summary.target?.type !== 'story') problems.push('trace_target_type_invalid');
  if (story && String(summary.target?.id ?? '') !== String(story))
    problems.push('trace_target_mismatch');
  if (summary.runKey !== runKey) problems.push('trace_run_key_mismatch');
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
  if (decision.schema_version !== '0.1.0') problems.push('decision_schema_version_invalid');
  if (decision.collection_status !== 'COLLECTED') problems.push('decision_collection_status');
  if (decision.gate_status !== 'PASS') problems.push('decision_gate_not_pass');
  if (decision.gate_basis !== 'priority_thresholds') problems.push('decision_gate_basis_invalid');
  if (String(decision.source_sha ?? '').toLowerCase() !== expectedSha) {
    problems.push('decision_source_sha_mismatch');
  }
  if (decision.target?.type !== 'story') problems.push('decision_target_type_invalid');
  if (
    decision.p0_status !== 'MET' ||
    decision.p1_status !== 'MET' ||
    decision.overall_status !== 'MET'
  ) {
    problems.push('decision_gate_criteria_not_met');
  }
  if (story && String(decision.target?.id ?? '') !== String(story))
    problems.push('decision_target_mismatch');
  if (decision.runKey !== runKey) problems.push('decision_run_key_mismatch');
  if ((decision.blockers ?? []).length > 0) problems.push('decision_blockers_present');
  if (decision.critical_open && decision.critical_open > 0) problems.push('critical_open');
  if (!decision.gate_policy || typeof decision.gate_policy !== 'object') {
    problems.push('decision_gate_policy_missing');
  }
  return problems;
}

function checkStageContents(stageArtifacts) {
  const problems = [];
  const read = (file) => (file ? readFileSync(file, 'utf8') : '');
  const design = read(stageArtifacts.test_design);
  if (
    design &&
    !/(?:workflowStatus\s*[:=]\s*['"]?(?:completed|approved)|^status\s*:\s*['"]?approved|\*\*Status:\*\*\s*Approved)/im.test(
      design,
    )
  ) {
    problems.push('test_design_stage_not_final');
  }
  const review = read(stageArtifacts.test_review);
  if (review) {
    const heading = /^##[ \t]+Decision[ \t]*$/m.exec(review);
    const before = heading ? review.slice(0, heading.index) : '';
    const after = heading ? review.slice(heading.index) : '';
    const parse = (text) =>
      [...text.matchAll(/(?:^|\n)(?:\*\*Recommendation\*\*|Recommendation)\s*:\s*([^\n]+)/gi)].map(
        (match) => match[1].replaceAll('*', '').trim().toLowerCase(),
      );
    const executive = parse(before);
    const decision = parse(after);
    const allowed = new Set(['approve', 'approve with comments']);
    if (!heading || executive.length !== 1 || decision.length !== 1) {
      problems.push('test_review_recommendation_copies_invalid');
    } else if (executive[0] !== decision[0] || !allowed.has(executive[0])) {
      problems.push('test_review_recommendation_not_approved');
    }
  }
  return problems;
}

export async function preflightTea({ projectRoot, teaRoot = '', artifactRoot = '' } = {}) {
  const root = path.resolve(projectRoot || findProjectRoot() || '');
  if (!root || !existsSync(path.join(root, '_bmad/config.toml'))) {
    throw new CliError('BMAD project root not found', { code: 'bmad_missing', exitCode: 2 });
  }
  const baseConfig = parseToml(readFileSync(path.join(root, '_bmad/config.toml'), 'utf8'));
  const customConfigPath = path.join(root, '_bmad/custom/config.toml');
  const userConfigPath = path.join(root, '_bmad/custom/config.user.toml');
  const customConfig = existsSync(customConfigPath)
    ? parseToml(readFileSync(customConfigPath, 'utf8'))
    : {};
  const userConfig = existsSync(userConfigPath)
    ? parseToml(readFileSync(userConfigPath, 'utf8'))
    : {};
  const teaConfig = {
    ...(baseConfig.modules?.tea ?? {}),
    ...(customConfig.modules?.tea ?? {}),
    ...(userConfig.modules?.tea ?? {}),
  };
  const configuredArtifacts = teaConfig.test_artifacts;
  if (!configuredArtifacts) {
    throw new CliError('modules.tea.test_artifacts is not configured', {
      code: 'tea_unavailable',
      exitCode: 2,
    });
  }
  const tea = findTeaModule(teaRoot);
  for (const skill of [
    'bmod-tea',
    'bmad-tea-test-design',
    'bmad-tea-automate',
    'bmad-tea-test-review',
    'bmad-tea-trace',
  ]) {
    const skillFile = path.join(tea.root, skill, 'SKILL.md');
    if (!existsSync(skillFile)) {
      throw new CliError(`required TEA skill is missing: ${skill}`, {
        code: 'tea_unavailable',
        exitCode: 2,
      });
    }
  }
  const resolvedArtifacts = path.resolve(
    root,
    artifactRoot || configuredArtifacts.replaceAll('{project-root}', root),
  );
  const contained = artifactContainment(root, path.relative(root, resolvedArtifacts) || '.');
  const realRoot = realpathSync(root);
  const realArtifacts = canonicalPath(resolvedArtifacts);
  if (
    !realArtifacts.startsWith(realRoot + path.sep) ||
    realArtifacts !== canonicalPath(contained)
  ) {
    throw new CliError('TEA artifact root resolves outside the project', {
      code: 'tea_gate_failed',
      exitCode: 2,
    });
  }
  return {
    tea_version: tea.version,
    tea_root: tea.root,
    artifact_root: path.relative(root, resolvedArtifacts),
    real_root: realRoot,
    real_artifacts: realArtifacts,
  };
}

function secretProblems(filePaths) {
  const secrets = Object.entries(process.env)
    .filter(
      ([key, value]) =>
        /(?:API_KEY|TOKEN|SECRET|PASSWORD)$/i.test(key) &&
        typeof value === 'string' &&
        value.length >= 6,
    )
    .map(([, value]) => value);
  const patterns = [
    /\bglpat-[A-Za-z0-9_-]{12,}\b/,
    /\bsk-[A-Za-z0-9]{20,}\b/,
    /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  ];
  for (const file of filePaths.filter(Boolean)) {
    const content = readFileSync(file, 'utf8');
    if (secrets.some((secret) => content.includes(secret)))
      return ['secret_detected_in_tea_artifacts'];
    if (patterns.some((pattern) => pattern.test(content))) {
      return ['secret_detected_in_tea_artifacts'];
    }
  }
  return [];
}

async function checkSourceCommit(root, expectedSha, head) {
  const commit = await runSubprocess('git', ['cat-file', '-e', `${expectedSha}^{commit}`], {
    cwd: root,
  });
  if (commit.status !== 0) return ['trace_source_not_commit'];
  const problems = [];
  if (expectedSha !== head) {
    const ancestor = await runSubprocess(
      'git',
      ['merge-base', '--is-ancestor', expectedSha, head],
      { cwd: root },
    );
    if (ancestor.status !== 0) {
      problems.push('trace_source_not_ancestor');
    } else {
      const diff = await runSubprocess('git', ['diff', '--name-only', expectedSha, head], {
        cwd: root,
      });
      const changed = diff.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      if (diff.status !== 0 || changed.some((file) => !file.startsWith('_bmad-output/'))) {
        problems.push('trace_source_has_code_changes');
      }
    }
  }
  const dirty = await runSubprocess('git', ['status', '--porcelain', '--untracked-files=all'], {
    cwd: root,
  });
  const dirtyPaths = dirty.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.slice(3).trim());
  if (dirty.status !== 0 || dirtyPaths.some((file) => !file.startsWith('_bmad-output/'))) {
    problems.push('worktree_has_uncommitted_code_changes');
  }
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
  const baseConfig = parseToml(readFileSync(path.join(root, '_bmad/config.toml'), 'utf8'));
  const customConfigPath = path.join(root, '_bmad/custom/config.toml');
  const userConfigPath = path.join(root, '_bmad/custom/config.user.toml');
  const customConfig = existsSync(customConfigPath)
    ? parseToml(readFileSync(customConfigPath, 'utf8'))
    : {};
  const userConfig = existsSync(userConfigPath)
    ? parseToml(readFileSync(userConfigPath, 'utf8'))
    : {};
  const teaConfig = {
    ...(baseConfig.modules?.tea ?? {}),
    ...(customConfig.modules?.tea ?? {}),
    ...(userConfig.modules?.tea ?? {}),
  };
  const configuredArtifacts = teaConfig.test_artifacts;
  if (!configuredArtifacts) {
    throw new CliError('modules.tea.test_artifacts is not configured', {
      code: 'tea_unavailable',
      exitCode: 2,
    });
  }
  const tea = findTeaModule(options.teaRoot);
  for (const skill of [
    'bmod-tea',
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
  if (options.sourceSha && !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(String(options.sourceSha))) {
    throw new CliError('source SHA must be a full Git object ID', {
      code: 'argument_invalid',
      exitCode: 2,
    });
  }
  if (!options.story) {
    throw new CliError('--story is required for the TEA gate', {
      code: 'argument_invalid',
      exitCode: 2,
    });
  }
  const runKey = options.runKey || `story-${options.story}`;
  const traceDir = path.join(artifactRoot, 'trace');
  const summaryCheck = safeArtifactFile(
    realArtifacts,
    path.join(traceDir, `e2e-trace-summary-${runKey}.json`),
  );
  const decisionCheck = safeArtifactFile(
    realArtifacts,
    path.join(traceDir, `gate-decision-${runKey}.json`),
  );
  const matrixCheck = safeArtifactFile(
    realArtifacts,
    path.join(traceDir, `traceability-matrix-${runKey}.md`),
  );
  if (summaryCheck.unsafe || decisionCheck.unsafe || matrixCheck.unsafe) {
    throw new CliError('TEA trace artifact is a symlink or escapes the artifact root', {
      code: 'tea_gate_failed',
      exitCode: 2,
    });
  }
  const summaryPath = summaryCheck.file;
  const decisionPath = decisionCheck.file;
  const matrixPath = matrixCheck.file;
  if (!summaryPath || !decisionPath || !matrixPath) {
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
    throw new CliError('TEA trace summary, gate decision, or traceability matrix is missing', {
      code: 'tea_gate_failed',
      exitCode: 2,
    });
  }
  const summary = loadJson(summaryPath);
  const decision = loadJson(decisionPath);
  const matrixText = readFileSync(matrixPath, 'utf8');
  const head = await runGit(['rev-parse', 'HEAD'], { cwd: root });
  const summarySource = String(summary.source_sha ?? '').toLowerCase();
  const decisionSource = String(decision.source_sha ?? '').toLowerCase();
  const expectedSha = summarySource;
  const sourceProblems = [];
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(expectedSha)) {
    sourceProblems.push('trace_source_sha_missing');
  } else {
    sourceProblems.push(...(await checkSourceCommit(root, expectedSha, head)));
  }
  if (summarySource !== decisionSource) {
    sourceProblems.push('source_sha_mismatch');
  }
  if (options.sourceSha && String(options.sourceSha).toLowerCase() !== expectedSha) {
    sourceProblems.push('trace_source_option_mismatch');
  }
  const epic = options.story.match(/^(\d+)\./)?.[1] ?? '';
  const stageArtifacts = {
    test_design: findStageFile(
      path.join(artifactRoot, 'test-design'),
      'test-design',
      options.story,
      runKey,
      realArtifacts,
      epic,
    ),
    automate: findStageFile(
      path.join(artifactRoot, 'automate'),
      'automate',
      options.story,
      runKey,
      realArtifacts,
    ),
    test_review: findStageFile(
      path.join(artifactRoot, 'test-review'),
      'test-review',
      options.story,
      runKey,
      realArtifacts,
    ),
  };
  const problems = [
    ...checkSummary(summary, { expectedSha, story: options.story, runKey }),
    ...checkDecision(decision, { expectedSha, story: options.story, runKey }),
    ...sourceProblems,
    ...secretProblems([
      summaryPath,
      decisionPath,
      matrixPath,
      ...Object.values(stageArtifacts).filter(Boolean),
    ]),
    ...checkStageContents(stageArtifacts),
  ];
  if (!matrixText.includes(expectedSha) || !matrixText.includes(runKey)) {
    problems.push('traceability_matrix_stale');
  }
  if (frontmatterValue(matrixText, 'runKey') !== runKey) {
    problems.push('traceability_matrix_run_key_mismatch');
  }
  if (frontmatterValue(matrixText, 'targetId') !== String(options.story)) {
    problems.push('traceability_matrix_target_mismatch');
  }
  if (!/^#{2,3}\s+Gate Decision:\s*PASS\s*$/m.test(matrixText)) {
    problems.push('traceability_matrix_gate_not_pass');
  }
  for (const [name, file] of Object.entries(stageArtifacts)) {
    if (!file) problems.push(`missing_stage_artifact:${name}`);
  }
  if (summary.runKey !== decision.runKey) {
    problems.push('run_key_mismatch');
  }
  if (String(summary.target?.id ?? '') !== String(decision.target?.id ?? '')) {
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
          stage_artifacts: Object.fromEntries(
            Object.entries(stageArtifacts).map(([name, file]) => [
              name,
              file ? path.relative(root, file) : null,
            ]),
          ),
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
      stage_artifacts: Object.fromEntries(
        Object.entries(stageArtifacts).map(([name, file]) => [
          name,
          file ? path.relative(root, file) : null,
        ]),
      ),
    },
    coverage: summary.coverage ?? null,
  };
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  process.exitCode = await runCliMain(validateTeaGate);
}
