#!/usr/bin/env node
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  CliError,
  findProjectRoot,
  parseToml,
  runCliMain,
} from '../../bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const SKILL_ROOT = path.resolve(SCRIPT_DIR, '..');
const SKILLS_ROOT = path.resolve(SCRIPT_DIR, '../..');
const POLICY_SOURCE = path.resolve(SKILLS_ROOT, 'bmad-glab-autopilot/assets/glab-intake.toml');
const CI_SOURCE = path.resolve(SKILL_ROOT, 'assets/bmad-glab.gitlab-ci.yml');
const RELAY_SOURCE = path.resolve(SKILLS_ROOT, 'bmad-glab-story-setup-ci/assets/webhook-relay.mjs');
const ROOT_INCLUDE = '  - local: .gitlab/bmad-glab/ci/bmad-glab.yml';

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--project-root') options.projectRoot = argv[++index];
    else if (token === '--check') options.check = true;
    else if (token === '--dry-run') options.dryRun = true;
    else if (token === '--force') options.force = true;
    else if (token === '--disabled') options.disabled = true;
    else if (token === '--enable') options.enable = true;
    else if (token === '--help' || token === '-h') options.help = true;
    else
      throw new CliError(`unknown argument: ${token}`, { code: 'argument_invalid', exitCode: 2 });
  }
  if (options.disabled && options.enable) {
    throw new CliError('--disabled and --enable cannot be used together', {
      code: 'argument_invalid',
      exitCode: 2,
    });
  }
  return options;
}

function assertSafeTarget(root, relativePath) {
  const rootReal = realpathSync(root);
  const parts = relativePath.split(/[\\/]/).filter(Boolean);
  let cursor = rootReal;
  for (let index = 0; index < parts.length; index += 1) {
    cursor = path.join(cursor, parts[index]);
    if (!existsSync(cursor)) break;
    const stat = lstatSync(cursor);
    if (stat.isSymbolicLink()) {
      throw new CliError(`refusing symlink target: ${relativePath}`, {
        code: 'unsafe_path',
        exitCode: 2,
      });
    }
    const real = realpathSync(cursor);
    if (real !== rootReal && !real.startsWith(rootReal + path.sep)) {
      throw new CliError(`target escapes project root: ${relativePath}`, {
        code: 'unsafe_path',
        exitCode: 2,
      });
    }
    if (index < parts.length - 1 && !stat.isDirectory()) {
      throw new CliError(`parent path is not a directory: ${relativePath}`, {
        code: 'unsafe_path',
        exitCode: 2,
      });
    }
  }
  return path.join(root, relativePath);
}

function listFiles(root) {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const target = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        throw new CliError(`source tree contains a symlink: ${target}`, {
          code: 'unsafe_path',
          exitCode: 2,
        });
      }
      if (entry.isDirectory()) walk(target);
      else if (entry.isFile()) files.push(target);
    }
  };
  if (existsSync(root)) walk(root);
  return files.sort();
}

function disabledPolicy() {
  return setPolicyEnabled(readFileSync(POLICY_SOURCE, 'utf8'), false);
}

function setPolicyEnabled(content, enabled) {
  const tableAt = content.search(/^\[/m);
  const head = tableAt >= 0 ? content.slice(0, tableAt) : content;
  const tail = tableAt >= 0 ? content.slice(tableAt) : '';
  if (/^enabled\s*=\s*(?:true|false)\s*$/m.test(head)) {
    return head.replace(/^enabled\s*=\s*(?:true|false)\s*$/m, `enabled = ${enabled}`) + tail;
  }
  return `${content.trimEnd()}\nenabled = ${enabled}\n`;
}

function policyEnabled(content) {
  if (content === null) return null;
  try {
    return parseToml(content).enabled ?? null;
  } catch {
    return null;
  }
}

async function updateFile(root, relativePath, desired, { force, dryRun, conflicts, files }) {
  const target = assertSafeTarget(root, relativePath);
  const current = existsSync(target) ? readFileSync(target, 'utf8') : null;
  if (current === desired) {
    files.push({ path: relativePath, action: 'unchanged' });
    return 'unchanged';
  }
  if (current !== null && !force) {
    conflicts.push({
      path: relativePath,
      action: 'kept',
      reason: 'content_differs',
      hint: 'review and rerun with --force explicitly',
    });
    return 'kept';
  }
  if (dryRun) {
    files.push({ path: relativePath, action: current === null ? 'would_create' : 'would_update' });
    return current === null ? 'would_create' : 'would_update';
  }
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, desired);
  files.push({ path: relativePath, action: current === null ? 'created' : 'updated' });
  return current === null ? 'created' : 'updated';
}

async function copySkills(root, options, _files, conflicts) {
  let changed = 0;
  let kept = 0;
  for (const file of listFiles(SKILLS_ROOT)) {
    const relativeSource = path.relative(SKILLS_ROOT, file);
    const destinationRelative = path
      .join('.gitlab/bmad-glab/skills', relativeSource)
      .split(path.sep)
      .join('/');
    const desired = readFileSync(file, 'utf8');
    const result = await updateFile(root, destinationRelative, desired, {
      ...options,
      conflicts,
      files: [],
    });
    if (result === 'kept') kept += 1;
    else if (result !== 'unchanged') changed += 1;
  }
  return {
    copied: changed,
    conflicts: kept,
    files: listFiles(path.join(root, '.gitlab/bmad-glab/skills')).length,
  };
}

export async function installAutopilot({
  projectRoot,
  check = false,
  dryRun = false,
  force = false,
  disabled = false,
  enable = false,
} = {}) {
  const root = path.resolve(projectRoot || findProjectRoot() || process.cwd());
  if (!existsSync(root))
    throw new CliError('project root does not exist', { code: 'project_missing', exitCode: 2 });
  const files = [];
  const conflicts = [];
  const policyPath = '_bmad/custom/glab-intake.toml';
  const currentPolicy = existsSync(path.join(root, policyPath))
    ? readFileSync(path.join(root, policyPath), 'utf8')
    : null;
  const currentEnabled = policyEnabled(currentPolicy);
  let desiredPolicy = disabled ? disabledPolicy() : readFileSync(POLICY_SOURCE, 'utf8');
  if (enable && currentPolicy && currentEnabled === false) {
    desiredPolicy = setPolicyEnabled(currentPolicy, true);
  } else if (disabled && currentPolicy) {
    desiredPolicy = setPolicyEnabled(currentPolicy, false);
  }
  const effectiveDisabled = disabled || (currentEnabled === false && !enable);
  if (check) {
    const installed = currentPolicy === readFileSync(POLICY_SOURCE, 'utf8');
    const ciExists = existsSync(path.join(root, '.gitlab/bmad-glab/ci/bmad-glab.yml'));
    return {
      ok: true,
      mode: 'check',
      policy: { path: policyPath, action: installed ? 'present' : 'missing_or_different' },
      ci_template: { path: '.gitlab/bmad-glab/ci/bmad-glab.yml', present: ciExists },
      disabled: currentEnabled === false,
      conflicts: installed ? [] : [{ path: policyPath, action: 'kept', reason: 'content_differs' }],
      files,
    };
  }
  const effectiveOptions = { force, dryRun };
  const policyAction = await updateFile(root, policyPath, desiredPolicy, {
    ...effectiveOptions,
    force: force || disabled || enable,
    conflicts,
    files,
  });
  if (effectiveDisabled) {
    return {
      ok: true,
      mode: dryRun ? 'dry-run' : 'disabled',
      policy: { path: policyPath, action: policyAction },
      ci_template: { action: 'skipped_disabled' },
      runtime: { action: 'skipped_disabled' },
      root_ci: { action: 'skipped_disabled' },
      conflicts,
      files,
    };
  }
  const ciTemplate = await updateFile(
    root,
    '.gitlab/bmad-glab/ci/bmad-glab.yml',
    readFileSync(CI_SOURCE, 'utf8'),
    { ...effectiveOptions, conflicts, files },
  );
  const relay = await updateFile(
    root,
    '.gitlab/bmad-glab/scripts/webhook-relay.mjs',
    readFileSync(RELAY_SOURCE, 'utf8'),
    { ...effectiveOptions, conflicts, files },
  );
  const runtime = await copySkills(root, effectiveOptions, files, conflicts);
  const rootCiPath = assertSafeTarget(root, '.gitlab-ci.yml');
  let rootCi;
  if (!existsSync(rootCiPath)) {
    if (dryRun) rootCi = 'would_create';
    else {
      writeFileSync(rootCiPath, `include:\n${ROOT_INCLUDE}\n`);
      rootCi = 'created';
    }
    files.push({ path: '.gitlab-ci.yml', action: rootCi });
  } else {
    const currentRoot = readFileSync(rootCiPath, 'utf8');
    if (currentRoot.includes('.gitlab/bmad-glab/ci/bmad-glab.yml')) {
      rootCi = 'unchanged';
    } else {
      rootCi = 'manual_include_required';
      conflicts.push({
        path: '.gitlab-ci.yml',
        action: 'kept',
        reason: 'missing_include',
        hint: 'add include: local: .gitlab/bmad-glab/ci/bmad-glab.yml',
      });
    }
  }
  return {
    ok: conflicts.length === 0,
    mode: dryRun ? 'dry-run' : 'installed',
    policy: { path: policyPath, action: policyAction },
    ci_template: { path: '.gitlab/bmad-glab/ci/bmad-glab.yml', action: ciTemplate },
    relay: { path: '.gitlab/bmad-glab/scripts/webhook-relay.mjs', action: relay },
    runtime,
    root_ci: { path: '.gitlab-ci.yml', action: rootCi },
    conflicts,
    files,
  };
}

export async function runInstallerCli(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    return {
      ok: true,
      usage:
        'install-autopilot.mjs --project-root <dir> [--check|--dry-run] [--force] [--disabled|--enable]',
    };
  }
  return installAutopilot({
    projectRoot: options.projectRoot,
    check: options.check,
    dryRun: options.dryRun,
    force: options.force,
    disabled: options.disabled,
    enable: options.enable,
  });
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) process.exitCode = await runCliMain(runInstallerCli);
