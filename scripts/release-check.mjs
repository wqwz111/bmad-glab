#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { parseToml } from '../skills/bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEMVER =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

const VERSION_SPECS = [
  ['.codex-plugin/plugin.json', (doc) => doc.version],
  ['.agents/plugins/marketplace.json', (doc) => doc.plugins?.[0]?.version],
  ['package.json', (doc) => doc.version],
  ['package-lock.json', (doc) => doc.version],
  ['package-lock.json', (doc) => doc.packages?.['']?.version],
  ['skills/bmod-bmad-glab/bmod.toml', (source) => parseToml(source).bmod?.version],
];

const REQUIRED_CHECKS = [
  ['npm run check', 'npm', ['run', 'check']],
  ['npm test', 'npm', ['test']],
  ['npm run test:host-compat', 'npm', ['run', 'test:host-compat']],
  ['node scripts/host-adapter-contract.mjs', 'node', ['scripts/host-adapter-contract.mjs']],
  [
    'uv run _bmad/scripts/resolve_config.py --project-root . --check',
    'uv',
    ['run', '_bmad/scripts/resolve_config.py', '--project-root', '.', '--check'],
  ],
  [
    'node skills/bmad-glab-autopilot/scripts/autopilot.mjs --check --strict --policy skills/bmad-glab-autopilot/assets/glab-intake.toml',
    'node',
    [
      'skills/bmad-glab-autopilot/scripts/autopilot.mjs',
      '--check',
      '--strict',
      '--policy',
      'skills/bmad-glab-autopilot/assets/glab-intake.toml',
    ],
  ],
  [
    'uv run _bmad/method/scripts/tickets.py --project-root . status _bmad-output/initiative-bmad-glab',
    'uv',
    [
      'run',
      '_bmad/method/scripts/tickets.py',
      '--project-root',
      '.',
      'status',
      '_bmad-output/initiative-bmad-glab',
    ],
  ],
  ['node scripts/ticket-trace-check.mjs', 'node', ['scripts/ticket-trace-check.mjs']],
  [
    'node skills/bmad-glab-story-context/scripts/validate-tea-gate.mjs --project-root . --story 5.1 --run-key story-5.1',
    'node',
    [
      'skills/bmad-glab-story-context/scripts/validate-tea-gate.mjs',
      '--project-root',
      '.',
      '--story',
      '5.1',
      '--run-key',
      'story-5.1',
    ],
  ],
];

async function run(command, args, cwd, timeoutMs) {
  try {
    const result = await execFileAsync(command, args, {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
    });
    return {
      command: `${command} ${args.join(' ')}`,
      ok: true,
      exit_code: 0,
      stdout: result.stdout,
    };
  } catch (error) {
    return {
      command: `${command} ${args.join(' ')}`,
      ok: false,
      exit_code: Number.isInteger(error.code) ? error.code : null,
      error: String(error.stderr || error.stdout || error.message || error)
        .trim()
        .slice(0, 500),
    };
  }
}

export async function runReleaseCheck({
  repoRoot = ROOT,
  targetVersion = '',
  runRequiredChecks = true,
  requireClean = true,
  timeoutMs = 300_000,
  runner = run,
} = {}) {
  const blockers = [];
  const declarations = [];
  for (const [file, select] of VERSION_SPECS) {
    try {
      const source = readFileSync(path.join(repoRoot, file), 'utf8');
      const actual = select(file.endsWith('.json') ? JSON.parse(source) : source);
      declarations.push({ file, actual });
    } catch (error) {
      blockers.push({
        code: 'version_declaration_unreadable',
        file,
        message: String(error.message),
      });
    }
  }
  const effective =
    targetVersion || declarations.find((item) => item.file === 'package.json')?.actual || '';
  if (!SEMVER.test(effective))
    blockers.push({ code: 'invalid_target_version', version: effective });
  for (const declaration of declarations) {
    if (declaration.actual !== effective) {
      blockers.push({
        code: 'version_mismatch',
        file: declaration.file,
        expected: effective,
        actual: declaration.actual,
      });
    }
  }
  const tag = `v${effective}`;
  const tagCheck = await runner('git', ['tag', '--list', tag], repoRoot, timeoutMs);
  const tagExists = tagCheck.ok && String(tagCheck.stdout ?? '').trim() === tag;
  const statusCheck = await runner('git', ['status', '--porcelain'], repoRoot, timeoutMs);
  const clean = statusCheck.ok && String(statusCheck.stdout ?? '').trim() === '';
  if (requireClean && !clean) blockers.push({ code: 'worktree_dirty' });
  const checks = [];
  if (runRequiredChecks) {
    for (const [label, command, args] of REQUIRED_CHECKS) {
      const result = await runner(command, args, repoRoot, timeoutMs);
      checks.push({ label, ...result });
      if (!result.ok) {
        blockers.push({
          code: 'required_check_failed',
          command: label,
          exit_code: result.exit_code,
          error: result.error,
        });
      }
    }
  }
  return {
    ok: blockers.length === 0,
    status: blockers.length === 0 ? 'passed' : 'blocked',
    target: { version: effective, tag },
    checks: {
      versions: { declarations },
      worktree: { clean },
      tag: { name: tag, exists: tagExists },
      required_commands: checks,
    },
    blockers,
    authorization: {
      tag: 'maintainer_explicit',
      github_release: 'maintainer_explicit',
      gitlab_release: 'maintainer_explicit',
    },
    release_checklist: [
      `确认五处版本声明均为 ${effective} 且工作树干净`,
      '确认 npm run check、npm test、BMAD 校验与 Autopilot strict check 通过',
      `由维护者显式创建 tag ${tag}；本检查器不会创建 tag 或 Release`,
      '发布前按目标环境重跑 scripts/online/gitlab-smoke.mjs，并记录真实在线结果与限制',
    ],
  };
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--version') options.targetVersion = argv[++index];
    else if (token === '--skip-commands') options.runRequiredChecks = false;
    else if (token === '--allow-dirty') options.requireClean = false;
    else if (token === '--timeout-ms') options.timeoutMs = Number(argv[++index]);
    else if (token === '--help' || token === '-h') options.help = true;
    else throw new Error(`unknown argument: ${token}`);
  }
  return options;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
      console.log(
        'Usage: node scripts/release-check.mjs [--version <x.y.z>] [--skip-commands] [--allow-dirty] [--timeout-ms <ms>]',
      );
    } else {
      const report = await runReleaseCheck(options);
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      process.exitCode = report.ok ? 0 : 1;
    }
  } catch (error) {
    process.stderr.write(`${String(error.message || error)}\n`);
    process.exitCode = 1;
  }
}
