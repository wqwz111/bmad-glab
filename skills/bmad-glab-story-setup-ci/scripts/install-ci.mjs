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
  runCliMain,
} from '../../bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const SKILL_ROOT = path.resolve(SCRIPT_DIR, '..');
const SKILLS_ROOT = path.resolve(SCRIPT_DIR, '../..');
const CI_SOURCE = path.resolve(SKILLS_ROOT, 'bmad-glab-story-sync/assets/gitlab-ci-sync.yml');
const AUTOPILOT_CI_SOURCE = path.resolve(
  SKILLS_ROOT,
  'bmad-glab-story-setup-autopilot/assets/bmad-glab.gitlab-ci.yml',
);
const RELAY_SOURCE = path.resolve(SKILL_ROOT, 'assets/webhook-relay.mjs');

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--project-root') options.projectRoot = argv[++index];
    else if (token === '--check') options.check = true;
    else if (token === '--dry-run') options.dryRun = true;
    else if (token === '--force') options.force = true;
    else if (token === '--help' || token === '-h') options.help = true;
    else
      throw new CliError(`unknown argument: ${token}`, { code: 'argument_invalid', exitCode: 2 });
  }
  return options;
}

function assertSafe(root, relativePath) {
  const realRoot = realpathSync(root);
  let cursor = realRoot;
  const parts = relativePath.split(/[\\/]/).filter(Boolean);
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    cursor = path.join(cursor, part);
    const stat = lstatSync(cursor, { throwIfNoEntry: false });
    if (!stat) break;
    if (stat.isSymbolicLink()) {
      throw new CliError(`refusing symlink target: ${relativePath}`, {
        code: 'unsafe_path',
        exitCode: 2,
      });
    }
    const real = realpathSync(cursor);
    if (real !== realRoot && !real.startsWith(realRoot + path.sep)) {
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
    if (index === parts.length - 1 && !stat.isFile()) {
      throw new CliError(`target is not a regular file: ${relativePath}`, {
        code: 'unsafe_path',
        exitCode: 2,
      });
    }
  }
  return path.join(root, relativePath);
}

function copyTree(root, options, files, conflicts) {
  let changed = 0;
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const source = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        throw new CliError('source tree contains a symlink', { code: 'unsafe_path', exitCode: 2 });
      }
      if (entry.isDirectory()) {
        walk(source);
        continue;
      }
      const relative = path
        .join('.gitlab/bmad-glab/skills', path.relative(SKILLS_ROOT, source))
        .split(path.sep)
        .join('/');
      const target = assertSafe(root, relative);
      const desired = readFileSync(source);
      if (existsSync(target) && readFileSync(target).equals(desired)) {
        files.push({ path: relative, action: 'unchanged' });
      } else if (existsSync(target) && !options.force) {
        conflicts.push({ path: relative, action: 'kept', reason: 'content_differs' });
      } else if (options.dryRun) {
        files.push({
          path: relative,
          action: existsSync(target) ? 'would_update' : 'would_create',
        });
        changed += 1;
      } else {
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, desired);
        files.push({ path: relative, action: existsSync(target) ? 'updated' : 'created' });
        changed += 1;
      }
    }
  };
  walk(SKILLS_ROOT);
  return changed;
}

export async function installCi({
  projectRoot,
  check = false,
  dryRun = false,
  force = false,
} = {}) {
  const root = path.resolve(projectRoot || findProjectRoot() || process.cwd());
  const files = [];
  const conflicts = [];
  const fullTemplateRelative = '.gitlab/bmad-glab/ci/bmad-glab.yml';
  const templateRelative = '.gitlab/bmad-glab/ci/bmad-glab-sync.yml';
  const relayRelative = '.gitlab/bmad-glab/scripts/webhook-relay.mjs';
  const fullTemplatePresent = existsSync(path.join(root, fullTemplateRelative));
  const includeRelative = fullTemplatePresent ? fullTemplateRelative : templateRelative;
  if (check) {
    const expectedFiles = [[relayRelative, RELAY_SOURCE]];
    if (fullTemplatePresent) expectedFiles.push([fullTemplateRelative, AUTOPILOT_CI_SOURCE]);
    else expectedFiles.push([templateRelative, CI_SOURCE]);
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const source = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(source);
          continue;
        }
        const relative = path
          .join('.gitlab/bmad-glab/skills', path.relative(SKILLS_ROOT, source))
          .split(path.sep)
          .join('/');
        expectedFiles.push([relative, source]);
      }
    };
    walk(SKILLS_ROOT);
    const drift = [];
    for (const [relative, source] of expectedFiles) {
      const target = assertSafe(root, relative);
      if (!existsSync(target)) {
        drift.push({ path: relative, action: 'missing' });
      } else if (!readFileSync(target).equals(readFileSync(source))) {
        drift.push({ path: relative, action: 'drift' });
      }
    }
    const rootCi = assertSafe(root, '.gitlab-ci.yml');
    const rootIncluded =
      existsSync(rootCi) &&
      (readFileSync(rootCi, 'utf8').includes(includeRelative) ||
        readFileSync(rootCi, 'utf8').includes(templateRelative));
    if (!rootIncluded) {
      drift.push({
        path: '.gitlab-ci.yml',
        action: existsSync(rootCi) ? 'drift' : 'missing',
        reason: 'missing_include',
      });
    }
    return {
      ok: drift.length === 0,
      mode: 'check',
      ci_template: {
        path: includeRelative,
        present: existsSync(path.join(root, includeRelative)),
        provided_by_autopilot: fullTemplatePresent,
      },
      relay: { path: relayRelative, present: existsSync(path.join(root, relayRelative)) },
      runtime: { byte_identical: drift.length === 0 },
      root_ci: { path: '.gitlab-ci.yml', present: rootIncluded, include: includeRelative },
      conflicts: drift,
      files: drift,
    };
  }
  const writeManaged = (relative, source) => {
    const target = assertSafe(root, relative);
    const desired = readFileSync(source, 'utf8');
    const existed = existsSync(target);
    if (existed && readFileSync(target, 'utf8') === desired) {
      files.push({ path: relative, action: 'unchanged' });
      return 'unchanged';
    }
    if (existed && !force) {
      conflicts.push({ path: relative, action: 'kept', reason: 'content_differs' });
      return 'kept';
    }
    if (dryRun) {
      files.push({ path: relative, action: existed ? 'would_update' : 'would_create' });
      return existed ? 'would_update' : 'would_create';
    }
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, desired);
    files.push({ path: relative, action: existed ? 'updated' : 'created' });
    return existed ? 'updated' : 'created';
  };
  const templateAction = fullTemplatePresent
    ? 'provided_by_autopilot'
    : writeManaged(templateRelative, CI_SOURCE);
  if (fullTemplatePresent) {
    const fullTarget = assertSafe(root, fullTemplateRelative);
    const expected = readFileSync(AUTOPILOT_CI_SOURCE);
    if (!readFileSync(fullTarget).equals(expected)) {
      conflicts.push({
        path: fullTemplateRelative,
        action: 'kept',
        reason: 'content_differs',
        hint: 'repair with bmad-glab-story-setup-autopilot --force',
      });
      files.push({ path: fullTemplateRelative, action: 'kept' });
    } else {
      files.push({ path: fullTemplateRelative, action: 'provided_by_autopilot' });
    }
  }
  const relayAction = writeManaged(relayRelative, RELAY_SOURCE);
  const runtimeChanged = copyTree(root, { dryRun, force }, files, conflicts);
  const rootCiPath = assertSafe(root, '.gitlab-ci.yml');
  let rootCi;
  if (!existsSync(rootCiPath)) {
    rootCi = dryRun ? 'would_create' : 'created';
    if (!dryRun) writeFileSync(rootCiPath, `include:\n  - local: ${includeRelative}\n`);
    files.push({ path: '.gitlab-ci.yml', action: rootCi });
  } else if (
    readFileSync(rootCiPath, 'utf8').includes(includeRelative) ||
    readFileSync(rootCiPath, 'utf8').includes(templateRelative)
  ) {
    rootCi = 'unchanged';
  } else {
    rootCi = 'manual_include_required';
    conflicts.push({
      path: '.gitlab-ci.yml',
      action: 'kept',
      reason: 'missing_include',
      hint: `add include: local: ${includeRelative}`,
    });
  }
  return {
    ok: conflicts.length === 0,
    mode: dryRun ? 'dry-run' : 'installed',
    ci_template: {
      path: includeRelative,
      action: templateAction,
      provided_by_autopilot: fullTemplatePresent,
    },
    relay: { path: relayRelative, action: relayAction },
    runtime: { changed: runtimeChanged, byte_identical: conflicts.length === 0 },
    root_ci: { path: '.gitlab-ci.yml', action: rootCi, include: includeRelative },
    conflicts,
    files,
  };
}

export async function runSetupCi(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    return {
      ok: true,
      usage: 'install-ci.mjs [--project-root <dir>] [--check|--dry-run] [--force]',
    };
  }
  return installCi({
    projectRoot: options.projectRoot,
    check: options.check,
    dryRun: options.dryRun,
    force: options.force,
  });
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedPath) process.exitCode = await runCliMain(runSetupCi);
