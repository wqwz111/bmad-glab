#!/usr/bin/env node
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  CliError,
  findProjectRoot,
  runCliMain,
  runGit,
} from '../../bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';

function parseArgs(argv) {
  const options = { ownership: 'bmad-glab', stopAfter: '' };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--project-root') options.projectRoot = argv[++index];
    else if (token === '--ticket') options.ticket = argv[++index];
    else if (token === '--worktree') options.worktree = argv[++index];
    else if (token === '--ownership') options.ownership = argv[++index];
    else if (token === '--stop-after') options.stopAfter = argv[++index];
    else if (token === '--executed')
      options.executed = (argv[++index] ?? '').split(',').filter(Boolean);
    else if (token === '--help' || token === '-h') options.help = true;
    else
      throw new CliError(`unknown argument: ${token}`, { code: 'argument_invalid', exitCode: 2 });
  }
  return options;
}

const EFFECTS = [
  'sync',
  'claim',
  'worktree',
  'tea_design',
  'build',
  'tea_review',
  'push',
  'open_mr',
];

export async function buildStoryHandoff(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    return {
      ok: true,
      usage:
        'story-handoff.mjs --ticket <ref> [--worktree <dir>] [--ownership bmad-glab|caller] [--stop-after claim|worktree|build]',
    };
  }
  if (!['bmad-glab', 'caller'].includes(options.ownership)) {
    throw new CliError('ownership must be bmad-glab or caller', {
      code: 'argument_invalid',
      exitCode: 2,
    });
  }
  const stopAfter = options.stopAfter || (options.ownership === 'caller' ? 'build' : '');
  if (stopAfter && !['claim', 'worktree', 'build'].includes(stopAfter)) {
    throw new CliError('stop-after must be claim, worktree, or build', {
      code: 'argument_invalid',
      exitCode: 2,
    });
  }
  const root = path.resolve(options.projectRoot || findProjectRoot() || process.cwd());
  const worktree = path.resolve(options.worktree || root);
  if (!existsSync(worktree))
    throw new CliError(`worktree does not exist: ${worktree}`, {
      code: 'worktree_missing',
      exitCode: 2,
    });
  const branch = await runGit(['branch', '--show-current'], { cwd: worktree });
  const head = await runGit(['rev-parse', 'HEAD'], { cwd: worktree });
  const status = await runGit(['status', '--porcelain'], { cwd: worktree });
  const executed = new Set(options.executed ?? []);
  const stopIndex = stopAfter
    ? EFFECTS.findIndex(
        (effect) =>
          effect ===
          (stopAfter === 'claim' ? 'claim' : stopAfter === 'worktree' ? 'worktree' : 'build'),
      )
    : EFFECTS.length - 1;
  const effects = EFFECTS.map((effect, index) => ({
    effect,
    status:
      stopAfter && index > stopIndex
        ? 'skipped'
        : executed.has(effect)
          ? 'executed'
          : 'not_recorded',
  }));
  const callerActions = stopIndex + 1 < EFFECTS.length ? EFFECTS.slice(stopIndex + 1) : [];
  return {
    ok: true,
    ticket: options.ticket || '',
    ownership: options.ownership,
    stop_after: stopAfter || null,
    worktree,
    branch,
    head,
    clean: status === '',
    side_effects: effects,
    caller_actions: callerActions,
  };
}

const invoked = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invoked) process.exitCode = await runCliMain(buildStoryHandoff);
