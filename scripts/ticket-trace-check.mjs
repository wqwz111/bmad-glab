#!/usr/bin/env node
import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_CONTAINER = '_bmad-output/initiative-bmad-glab';

async function defaultRunner(command, args, cwd) {
  try {
    const result = await execFileAsync(command, args, {
      cwd,
      timeout: 60_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    return { ok: true, exit_code: 0, stdout: result.stdout, stderr: result.stderr };
  } catch (error) {
    return {
      ok: false,
      exit_code: Number.isInteger(error.code) ? error.code : null,
      stdout: String(error.stdout ?? ''),
      stderr: String(error.stderr ?? error.message ?? error),
    };
  }
}

export async function runTicketTraceCheck({
  repoRoot = ROOT,
  container = DEFAULT_CONTAINER,
  runner = defaultRunner,
} = {}) {
  const result = await runner(
    'uv',
    ['run', '_bmad/method/scripts/tickets.py', '--project-root', '.', 'trace', container],
    repoRoot,
  );
  if (!result.ok) {
    return {
      ok: false,
      status: 'failed',
      container,
      problems: ['trace_command_failed'],
      exit_code: result.exit_code ?? null,
      error: String(result.stderr || result.stdout || 'tickets.py trace failed').slice(0, 500),
    };
  }
  let trace;
  try {
    trace = JSON.parse(result.stdout);
  } catch {
    return {
      ok: false,
      status: 'failed',
      container,
      problems: ['trace_output_invalid_json'],
    };
  }
  const problems = [];
  if (trace.clean !== true) problems.push('trace_not_clean');
  for (const key of ['uncovered_ids', 'dangling_covers', 'covers_drift', 'unmapped_okrs']) {
    if ((trace[key] ?? []).length > 0) problems.push(`${key}_present`);
  }
  const epics = Array.isArray(trace.epics) ? trace.epics : [];
  for (const epic of epics) {
    if (epic.clean !== true) problems.push(`epic_trace_not_clean:${epic.folder}`);
    for (const key of ['uncovered_ids', 'dangling_covers', 'covers_drift', 'unmapped_okrs']) {
      if ((epic[key] ?? []).length > 0) problems.push(`epic_${key}_present:${epic.folder}`);
    }
  }
  return {
    ok: problems.length === 0,
    status: problems.length === 0 ? 'passed' : 'failed',
    container: trace.folder ?? container,
    clean: trace.clean === true,
    summary: {
      declared_ids: trace.declared_ids ?? [],
      declared_okrs: trace.declared_okrs ?? [],
      declared_invariants: trace.declared_invariants ?? [],
      uncovered_ids: trace.uncovered_ids ?? [],
      dangling_covers: trace.dangling_covers ?? [],
      covers_drift: trace.covers_drift ?? [],
      unmapped_okrs: trace.unmapped_okrs ?? [],
      epics: epics.map((epic) => ({
        folder: epic.folder,
        clean: epic.clean === true,
        uncovered_ids: epic.uncovered_ids ?? [],
        dangling_covers: epic.dangling_covers ?? [],
        covers_drift: epic.covers_drift ?? [],
        unmapped_okrs: epic.unmapped_okrs ?? [],
      })),
    },
    problems,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const report = await runTicketTraceCheck();
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exitCode = report.ok ? 0 : 1;
}
