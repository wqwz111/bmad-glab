import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateTeaGate } from '../../skills/bmad-glab-story-context/scripts/validate-tea-gate.mjs';
import { createTempProject, git, REPO_ROOT } from '../fixtures/gitlab-fixture.mjs';

const INIT_SCRIPT = path.join(REPO_ROOT, 'skills/bmad-glab-story-init/scripts/story-init.mjs');

function makeTeaRoot(version = '4.10.3') {
  const root = mkdtempSync(path.join(tmpdir(), 'bmad-tea-root-'));
  mkdirSync(path.join(root, 'bmod-tea'), { recursive: true });
  writeFileSync(
    path.join(root, 'bmod-tea/bmod.toml'),
    `[bmod]\ncode = "tea"\nversion = "${version}"\n`,
  );
  for (const skill of [
    'bmod-tea',
    'bmad-tea-test-design',
    'bmad-tea-automate',
    'bmad-tea-test-review',
    'bmad-tea-trace',
  ]) {
    mkdirSync(path.join(root, skill), { recursive: true });
    writeFileSync(path.join(root, skill, 'SKILL.md'), `# ${skill}\n`);
  }
  return root;
}

function writeGateArtifacts(
  root,
  sha,
  { story = '1.1', runKey = 'story-demo', status = 'PASS' } = {},
) {
  const trace = path.join(root, '_bmad-output/test-artifacts/trace');
  mkdirSync(trace, { recursive: true });
  const summary = {
    schema_version: '0.3.0',
    collection_status: 'COLLECTED',
    gate_status: status,
    gate_basis: 'priority_thresholds',
    source_sha: sha,
    runKey,
    target: { type: 'story', id: story },
    blockers: [],
    gate_criteria: { p0_status: 'MET', p1_status: 'MET', overall_status: 'MET' },
    coverage: { inventory: { covered: 2, total: 2, pct: 100 } },
  };
  const decision = {
    schema_version: '0.1.0',
    collection_status: 'COLLECTED',
    gate_status: status,
    gate_basis: 'priority_thresholds',
    source_sha: sha,
    runKey,
    target: { type: 'story', id: story },
    blockers: [],
    p0_status: 'MET',
    p1_status: 'MET',
    overall_status: 'MET',
    critical_open: 0,
    gate_policy: { p0_required: 100, p1_target: 90, p1_minimum: 80, overall_minimum: 80 },
  };
  writeFileSync(path.join(trace, `e2e-trace-summary-${runKey}.json`), JSON.stringify(summary));
  writeFileSync(path.join(trace, `gate-decision-${runKey}.json`), JSON.stringify(decision));
  writeFileSync(
    path.join(trace, `traceability-matrix-${runKey}.md`),
    `---\nrunKey: "${runKey}"\ntargetId: "${story}"\n---\n\n# Trace\n\n${sha}\n${runKey}\n\n## Gate Decision: ${status}\n`,
  );
  for (const [directory, prefix] of [
    ['test-design', 'test-design'],
    ['automate', 'automate'],
    ['test-review', 'test-review'],
  ]) {
    const dir = path.join(root, '_bmad-output/test-artifacts', directory);
    mkdirSync(dir, { recursive: true });
    const body =
      directory === 'test-design'
        ? `---\nworkflowStatus: completed\n---\n\n# Test Design\n`
        : directory === 'test-review'
          ? `# Test Review\n\n## Executive Summary\n\n**Recommendation**: Approve\n\n## Decision\n\n**Recommendation**: Approve\n`
          : `# ${directory}\n`;
    writeFileSync(path.join(dir, `${prefix}-${runKey}.md`), body);
  }
}

describe('Story Init issue-first validation and default installer', () => {
  it('validates live GitLab issues and installs the default CI/runtime copy', () => {
    const fixture = createTempProject();
    const result = spawnSync(process.execPath, [INIT_SCRIPT, '--project-root', fixture.root], {
      cwd: fixture.root,
      env: fixture.glab.env,
      encoding: 'utf8',
    });
    expect(result.status, result.stderr || result.stdout).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.store).toBe('gitlab');
    expect(report.tickets_validated).toBe(1);
    expect(report.epics_validated).toBe(1);
    expect(report.autopilot.mode).toBe('installed');
    expect(existsSync(path.join(fixture.root, '.gitlab/bmad-glab/ci/bmad-glab.yml'))).toBe(true);
    expect(existsSync(path.join(fixture.root, '.gitlab-ci.yml'))).toBe(true);
    expect(
      existsSync(
        path.join(
          fixture.root,
          '.gitlab/bmad-glab/skills/bmad-glab-autopilot/scripts/autopilot.mjs',
        ),
      ),
    ).toBe(true);
  });

  it('fails closed on local-only or remote-mismatched tickets without publishing', () => {
    const fixture = createTempProject();
    const storyPath = path.join(
      fixture.root,
      '_bmad-output/initiative-demo/tickets/epic-demo/tickets/story-demo.md',
    );
    const original = readFileSync(storyPath, 'utf8');
    writeFileSync(
      storyPath,
      original.replace(
        'remote: "https://gitlab.example.com/platform/issue-tracker/-/issues/42"',
        'remote: "https://gitlab.example.com/other/project/-/issues/42"',
      ),
    );
    const result = spawnSync(process.execPath, [INIT_SCRIPT, '--project-root', fixture.root], {
      cwd: fixture.root,
      env: fixture.glab.env,
      encoding: 'utf8',
    });
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout).error).toBe('remote_mismatch');
    const calls = fixture.glab.readState().calls;
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });
});

describe('fixed TEA gate validator', () => {
  it('accepts complete PASS artifacts for the current source SHA and TEA 4.10.3', async () => {
    const fixture = createTempProject();
    const sha = git(fixture.root, 'rev-parse', 'HEAD');
    const teaRoot = makeTeaRoot();
    writeGateArtifacts(fixture.root, sha);
    const report = await validateTeaGate([
      '--project-root',
      fixture.root,
      '--story',
      '1.1',
      '--run-key',
      'story-demo',
      '--tea-root',
      teaRoot,
    ]);
    expect(report.ok).toBe(true);
    expect(report.gate_status).toBe('PASS');
    expect(report.tea_version).toBe('4.10.3');
  });

  it('fails on wrong TEA version, source SHA mismatch and symlink escape', async () => {
    const fixture = createTempProject();
    const sha = git(fixture.root, 'rev-parse', 'HEAD');
    writeGateArtifacts(fixture.root, '0'.repeat(40));
    await expect(
      validateTeaGate([
        '--project-root',
        fixture.root,
        '--story',
        '1.1',
        '--run-key',
        'story-demo',
        '--tea-root',
        makeTeaRoot(),
      ]),
    ).rejects.toMatchObject({ code: 'tea_gate_failed' });

    writeGateArtifacts(fixture.root, sha);
    await expect(
      validateTeaGate([
        '--project-root',
        fixture.root,
        '--story',
        '1.1',
        '--run-key',
        'story-demo',
        '--tea-root',
        makeTeaRoot('4.10.2'),
      ]),
    ).rejects.toMatchObject({ code: 'tea_unavailable' });

    const outside = mkdtempSync(path.join(tmpdir(), 'tea-outside-'));
    const linked = path.join(fixture.root, '_bmad-output/linked');
    symlinkSync(outside, linked);
    await expect(
      validateTeaGate([
        '--project-root',
        fixture.root,
        '--story',
        '1.1',
        '--run-key',
        'story-demo',
        '--artifact-root',
        linked,
        '--tea-root',
        makeTeaRoot(),
      ]),
    ).rejects.toMatchObject({ code: 'tea_gate_failed' });
  });

  it('never accepts WAIVED in the Autopilot path without an explicit manual waiver', async () => {
    const fixture = createTempProject();
    const sha = git(fixture.root, 'rev-parse', 'HEAD');
    writeGateArtifacts(fixture.root, sha, { status: 'WAIVED' });
    await expect(
      validateTeaGate([
        '--project-root',
        fixture.root,
        '--story',
        '1.1',
        '--run-key',
        'story-demo',
        '--tea-root',
        makeTeaRoot(),
      ]),
    ).rejects.toMatchObject({ code: 'tea_gate_failed' });
  });
});
