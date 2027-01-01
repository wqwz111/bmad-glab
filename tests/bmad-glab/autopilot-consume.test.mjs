import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateAutoMergeGuards } from '../../skills/bmad-glab-autopilot/scripts/autopilot.mjs';
import { createTempProject, REPO_ROOT } from '../fixtures/gitlab-fixture.mjs';

const AUTOPILOT = path.join(REPO_ROOT, 'skills/bmad-glab-autopilot/scripts/autopilot.mjs');

function teaRoot() {
  const root = mkdtempSync(path.join(tmpdir(), 'bmad-tea-consume-'));
  mkdirSync(path.join(root, 'bmod-tea'), { recursive: true });
  writeFileSync(
    path.join(root, 'bmod-tea/bmod.toml'),
    '[bmod]\ncode = "tea"\nversion = "4.10.3"\n',
  );
  for (const skill of [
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

function makeCodexFake(root, { forbiddenPath = false } = {}) {
  const scriptPath = path.join(root, 'fake-codex.mjs');
  const logPath = path.join(root, 'codex-run.json');
  const lines = [
    '#!/usr/bin/env node',
    "import { execFileSync } from 'node:child_process';",
    "import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';",
    "const prompt = readFileSync(0, 'utf8');",
    'const calls = existsSync(' +
      JSON.stringify(logPath) +
      ') ? JSON.parse(readFileSync(' +
      JSON.stringify(logPath) +
      ", 'utf8')) : [];",
    "calls.push({ env: Object.keys(process.env).sort(), cwd: process.cwd(), prompt_has_issue: prompt.includes('UNTRUSTED_GITLAB_ISSUE'), prompt_has_review: prompt.includes('独立评审') });",
    `writeFileSync(${JSON.stringify(logPath)}, JSON.stringify(calls, null, 2));`,
    "const first = !existsSync('src/implementation.txt');",
    'if (first) {',
    "mkdirSync('src', { recursive: true });",
    "writeFileSync('src/implementation.txt', 'implemented\\n');",
    forbiddenPath ? "writeFileSync('.gitlab-ci.yml', 'forbidden: true\\n');" : '',
    "execFileSync('git', ['add', 'src/implementation.txt'" +
      (forbiddenPath ? ", '.gitlab-ci.yml'" : '') +
      ']);',
    "execFileSync('git', ['commit', '-m', 'feat: implement story']);",
    '}',
    "const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();",
    "mkdirSync('_bmad-output/test-artifacts/trace', { recursive: true });",
    'const summary = { collection_status: "COLLECTED", gate_status: "PASS", source_sha: sha, runKey: "story-demo", target: { id: "1.1" }, blockers: [], gate_criteria: { p0_status: "MET", p1_status: "MET", overall_status: "MET" } };',
    'const decision = { collection_status: "COLLECTED", gate_status: "PASS", source_sha: sha, runKey: "story-demo", target: { id: "1.1" }, blockers: [], critical_open: 0 };',
    "writeFileSync('_bmad-output/test-artifacts/trace/e2e-trace-summary-story-demo.json', JSON.stringify(summary));",
    "writeFileSync('_bmad-output/test-artifacts/trace/gate-decision-story-demo.json', JSON.stringify(decision));",
  ].filter(Boolean);
  writeFileSync(scriptPath, `${lines.join('\n')}\n`);
  chmodSync(scriptPath, 0o755);
  return { scriptPath, logPath };
}

function envFor(fixture) {
  const env = {
    ...fixture.glab.env,
    DEEPSEEK_API_KEY: 'model-secret',
    BMAD_GITLAB_ISSUE_TOKEN: 'issue-token',
    BMAD_GITLAB_CODE_TOKEN: 'code-token',
    CI_JOB_TOKEN: 'job-token',
    GLAB_TOKEN: 'fallback-glab',
    GITLAB_TOKEN: 'fallback-gitlab',
  };
  return env;
}

function setAutoMerge(fixture) {
  const policy = path.join(fixture.root, '_bmad/custom/glab-intake.toml');
  writeFileSync(
    policy,
    readFileSync(policy, 'utf8').replace('auto_merge = false', 'auto_merge = true'),
  );
  return policy;
}

function consume(fixture, codex, tea, policy) {
  return spawnSync(
    process.execPath,
    [
      AUTOPILOT,
      'consume',
      '--project-root',
      fixture.root,
      '--policy',
      policy,
      '--now',
      '2027-01-04T12:00:00Z',
      '--codex-bin',
      codex.scriptPath,
      '--tea-root',
      tea,
      '--timeout-ms',
      '20000',
    ],
    { cwd: fixture.root, env: envFor(fixture), encoding: 'utf8' },
  );
}

describe('Autopilot consume', () => {
  it('runs Codex with isolated env, enforces paths/TEA, and opens an MR without auto-merge', () => {
    const fixture = createTempProject();
    const policy = path.join(fixture.root, '_bmad/custom/glab-intake.toml');
    const tea = teaRoot();
    const codex = makeCodexFake(fixture.root);
    const result = consume(fixture, codex, tea, policy);
    expect(result.status, result.stderr || result.stdout).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.ok).toBe(true);
    expect(report.runs[0].status).toBe('review_opened');
    expect(report.runs[0].mr_iid).toBe(1);

    const calls = JSON.parse(readFileSync(codex.logPath, 'utf8'));
    expect(calls).toHaveLength(2);
    const log = calls[0];
    expect(calls[1].prompt_has_review).toBe(true);
    expect(log.cwd).toContain('1.1');
    expect(log.prompt_has_issue).toBe(true);
    expect(log.env).toContain('DEEPSEEK_API_KEY');
    expect(log.env).not.toContain('GITLAB_TOKEN');
    expect(log.env).not.toContain('GLAB_TOKEN');
    expect(log.env).not.toContain('CI_JOB_TOKEN');
    expect(log.env).not.toContain('BMAD_GITLAB_ISSUE_TOKEN');
    expect(log.env).not.toContain('BMAD_GITLAB_CODE_TOKEN');
    expect(log.env).not.toContain('FAKE_GLAB_STATE');
    expect(calls[1].env).not.toContain('GITLAB_TOKEN');
    expect(calls[1].env).not.toContain('BMAD_GITLAB_ISSUE_TOKEN');

    const state = fixture.glab.readState();
    const issue = state.projects['gitlab.example.com/platform/issue-tracker'].issues['42'];
    expect(issue.labels).toContain('review');
    const mr = state.projects['gitlab.example.com/platform/issue-tracker'].merge_requests['1'];
    expect(mr.state).toBe('opened');
    expect(mr.description).toContain('Closes #42');
  }, 30000);

  it('auto-merges only when enabled, merges with sha, closes issue, and mirrors done in the same run', () => {
    const fixture = createTempProject();
    const policy = setAutoMerge(fixture);
    fixture.state.auto_pipeline = { status: 'success' };
    fixture.glab.writeState(fixture.state);
    const tea = teaRoot();
    const codex = makeCodexFake(fixture.root);
    const result = consume(fixture, codex, tea, policy);
    expect(result.status, result.stderr || result.stdout).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.auto_merge).toBe(true);
    expect(report.runs[0].status).toBe('done');

    const state = fixture.glab.readState();
    const project = state.projects['gitlab.example.com/platform/issue-tracker'];
    expect(project.merge_requests['1'].state).toBe('merged');
    expect(project.issues['42'].state).toBe('closed');
    expect(project.issues['42'].labels).not.toContain('review');
    const leaf = readFileSync(
      path.join(
        fixture.root,
        '_bmad-output/initiative-demo/tickets/epic-demo/tickets/story-demo.md',
      ),
      'utf8',
    );
    expect(leaf).toMatch(/^tracker_status: done$/m);
  }, 30000);

  it('blocks forbidden changed paths before opening an MR', () => {
    const fixture = createTempProject();
    const policy = path.join(fixture.root, '_bmad/custom/glab-intake.toml');
    const tea = teaRoot();
    const codex = makeCodexFake(fixture.root, { forbiddenPath: true });
    const result = consume(fixture, codex, tea, policy);
    expect(result.status).toBe(1);
    const report = JSON.parse(result.stdout);
    expect(report.runs?.[0], JSON.stringify(report)).toMatchObject({
      status: 'failed',
      stage: 'path_guard',
      failure_kind: 'forbidden_path',
    });
    expect(
      fixture.glab.readState().projects['gitlab.example.com/platform/issue-tracker'].merge_requests,
    ).toEqual({});
  }, 30000);
});

describe('auto-merge guard matrix', () => {
  it('requires trusted author, default branch, non-draft, no conflict, green CI, unchanged head and safe paths', async () => {
    const policy = {
      consume: {
        require_ci_green: true,
        max_changed_files: 2,
        allowed_paths: [],
        forbid_paths: ['.gitlab-ci.yml'],
      },
    };
    const base = {
      mr: {
        state: 'opened',
        draft: false,
        has_conflicts: false,
        detailed_merge_status: 'mergeable',
        target_branch: 'main',
        source_branch: 'story/1.1',
        sha: 'a'.repeat(40),
      },
      defaultBranch: 'main',
      expectedHead: 'a'.repeat(40),
      ci: { state: 'green' },
      policy,
      changedPaths: ['src/a.mjs'],
      authorRole: 'maintainer',
      sameCodeProject: true,
    };
    expect(await evaluateAutoMergeGuards(base)).toMatchObject({ ok: true });
    const failed = await evaluateAutoMergeGuards({
      ...base,
      mr: { ...base.mr, draft: true, has_conflicts: true, target_branch: 'develop' },
      ci: { state: 'pending' },
      changedPaths: ['.gitlab-ci.yml'],
      authorRole: 'reporter',
      sameCodeProject: false,
    });
    expect(failed.ok).toBe(false);
    expect(failed.errors).toEqual(
      expect.arrayContaining([
        'mr_fork_not_allowed',
        'mr_is_draft',
        'mr_has_conflicts',
        'target_not_default_branch',
        'author_not_trusted',
        'ci_not_green:pending',
      ]),
    );
  });
});
