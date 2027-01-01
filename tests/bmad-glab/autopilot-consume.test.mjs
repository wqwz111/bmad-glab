import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateAutoMergeGuards } from '../../skills/bmad-glab-autopilot/scripts/autopilot.mjs';
import { addIssue, createTempProject, REPO_ROOT } from '../fixtures/gitlab-fixture.mjs';

const AUTOPILOT = path.join(REPO_ROOT, 'skills/bmad-glab-autopilot/scripts/autopilot.mjs');

function teaRoot(version = '4.10.3') {
  const root = mkdtempSync(path.join(tmpdir(), 'bmad-tea-consume-'));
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
    "const story = (prompt.match(/target\\.id=([^\\s，]+)/) || [])[1] || '1.1';",
    "const runKey = (prompt.match(/runKey=([^\\s，]+)/) || [])[1] || 'story-1.1';",
    "mkdirSync('_bmad-output/test-artifacts/trace', { recursive: true });",
    'const summary = { schema_version: "0.3.0", collection_status: "COLLECTED", gate_status: "PASS", gate_basis: "priority_thresholds", source_sha: sha, runKey: runKey, target: { type: "story", id: story }, blockers: [], gate_criteria: { p0_status: "MET", p1_status: "MET", overall_status: "MET" } };',
    'const decision = { schema_version: "0.1.0", collection_status: "COLLECTED", gate_status: "PASS", gate_basis: "priority_thresholds", source_sha: sha, runKey: runKey, target: { type: "story", id: story }, blockers: [], p0_status: "MET", p1_status: "MET", overall_status: "MET", gate_policy: { p0_required: 100, p1_target: 90, p1_minimum: 80, overall_minimum: 80 }, critical_open: 0 };',
    "writeFileSync('_bmad-output/test-artifacts/trace/e2e-trace-summary-' + runKey + '.json', JSON.stringify(summary));",
    "writeFileSync('_bmad-output/test-artifacts/trace/gate-decision-' + runKey + '.json', JSON.stringify(decision));",
    "writeFileSync('_bmad-output/test-artifacts/trace/traceability-matrix-' + runKey + '.md', '---\\nrunKey: \"' + runKey + '\"\\ntargetId: \"' + story + '\"\\n---\\n\\n# Trace\\n\\n' + sha + '\\n' + runKey + '\\n\\n## Gate Decision: PASS\\n');",
    "for (const directory of ['test-design', 'automate', 'test-review']) { mkdirSync('_bmad-output/test-artifacts/' + directory, { recursive: true }); const body = directory === 'test-design' ? '---\\nworkflowStatus: completed\\n---\\n\\n# Test Design\\n' : directory === 'test-review' ? '# Test Review\\n\\n## Executive Summary\\n\\n**Recommendation**: Approve\\n\\n## Decision\\n\\n**Recommendation**: Approve\\n' : '# ' + directory; writeFileSync('_bmad-output/test-artifacts/' + directory + '/' + directory + '-' + runKey + '.md', body); }",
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

function setConsumeMode(fixture, mode) {
  const policy = path.join(fixture.root, '_bmad/custom/glab-intake.toml');
  writeFileSync(
    policy,
    readFileSync(policy, 'utf8').replace('[consume]\nmode = "auto"', `[consume]\nmode = "${mode}"`),
  );
  return policy;
}

function consume(fixture, codex, tea, policy, extraArgs = []) {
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
      ...extraArgs,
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

  it('reconciles a pending auto-merge on a later consume after CI turns green', () => {
    const fixture = createTempProject();
    const policy = setAutoMerge(fixture);
    fixture.state.auto_pipeline = {
      status: 'running',
      jobs: [{ id: 1, name: 'test', status: 'running' }],
    };
    fixture.glab.writeState(fixture.state);
    const tea = teaRoot();
    const codex = makeCodexFake(fixture.root);
    const first = consume(fixture, codex, tea, policy);
    expect(first.status, first.stderr || first.stdout).toBe(0);
    expect(JSON.parse(first.stdout).runs[0].status).toBe('waiting_ci');
    const callsAfterFirst = JSON.parse(readFileSync(codex.logPath, 'utf8')).length;
    expect(callsAfterFirst).toBe(2);

    const state = fixture.glab.readState();
    const project = state.projects['gitlab.example.com/platform/issue-tracker'];
    project.merge_requests['1'].head_pipeline.status = 'success';
    project.pipelines['801'].status = 'success';
    project.pipeline_jobs['801'] = [{ id: 1, name: 'test', status: 'success' }];
    fixture.glab.writeState(state);

    const second = consume(fixture, codex, tea, policy);
    expect(second.status, second.stderr || second.stdout).toBe(0);
    expect(JSON.parse(second.stdout).runs[0].status).toBe('done');
    const finalState = fixture.glab.readState();
    expect(
      finalState.projects['gitlab.example.com/platform/issue-tracker'].merge_requests['1'].state,
    ).toBe('merged');
    expect(JSON.parse(readFileSync(codex.logPath, 'utf8'))).toHaveLength(callsAfterFirst);
  }, 40000);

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

  it('fails closed before Codex when the fixed TEA version is unavailable', () => {
    const fixture = createTempProject();
    const policy = path.join(fixture.root, '_bmad/custom/glab-intake.toml');
    const codex = makeCodexFake(fixture.root);
    const result = consume(fixture, codex, teaRoot('4.10.2'), policy);
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout).runs[0]).toMatchObject({
      status: 'blocked',
      stage: 'tea_preflight',
      failure_kind: 'tea_unavailable',
    });
    expect(existsSync(codex.logPath)).toBe(false);
  }, 30000);

  it('commits a materialized ticket baseline so the story worktree can find it', () => {
    const fixture = createTempProject();
    const state = fixture.glab.readState();
    addIssue(state, 'platform/issue-tracker', {
      iid: 43,
      title: 'Auto materialized GitLab story',
      description: '## Requirements\n\n- Works.\n\n## Verification\n\nVerify: test.',
      labels: ['story', 'backlog'],
    });
    fixture.glab.writeState(state);
    const policy = path.join(fixture.root, '_bmad/custom/glab-intake.toml');
    const codex = makeCodexFake(fixture.root);
    const result = consume(fixture, codex, teaRoot(), policy, ['--issue', '43']);
    expect(result.status, result.stderr || result.stdout).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.runs[0].status).toBe('review_opened');
    expect(report.changed_files).toContain('_bmad-output/backlog/story-issue-43.md');
    expect(existsSync(path.join(fixture.root, '_bmad-output/backlog/story-issue-43.md'))).toBe(
      true,
    );
    expect(
      spawnSync('git', ['status', '--porcelain', '--', '_bmad-output'], {
        cwd: fixture.root,
        encoding: 'utf8',
      }).stdout.trim(),
    ).toBe('');
    expect(
      spawnSync('git', ['log', '-1', '--format=%s'], {
        cwd: fixture.root,
        encoding: 'utf8',
      }).stdout,
    ).toContain('chore(intake): materialize');
  }, 30000);

  it('requires a trusted /bmad run command in assist mode and for hitl tickets', () => {
    const assistFixture = createTempProject();
    const assistPolicy = setConsumeMode(assistFixture, 'assist');
    const assistCodex = makeCodexFake(assistFixture.root);
    const unauthorized = consume(assistFixture, assistCodex, teaRoot(), assistPolicy);
    expect(unauthorized.status, unauthorized.stderr || unauthorized.stdout).toBe(0);
    expect(JSON.parse(unauthorized.stdout).runs[0]).toMatchObject({
      status: 'skipped',
      reason: 'run_command_required',
    });

    const assistState = assistFixture.glab.readState();
    assistState.projects['gitlab.example.com/platform/issue-tracker'].notes['42'].push({
      id: 10,
      body: '/bmad run',
      author: { id: 1, username: 'maintainer' },
      created_at: '2027-01-01T03:00:00Z',
    });
    assistFixture.glab.writeState(assistState);
    const authorized = consume(assistFixture, assistCodex, teaRoot(), assistPolicy);
    expect(authorized.status, authorized.stderr || authorized.stdout).toBe(0);
    expect(JSON.parse(authorized.stdout).runs[0].status).toBe('review_opened');

    const hitlFixture = createTempProject();
    const policy = path.join(hitlFixture.root, '_bmad/custom/glab-intake.toml');
    const storyPath = path.join(
      hitlFixture.root,
      '_bmad-output/initiative-demo/tickets/epic-demo/tickets/story-demo.md',
    );
    writeFileSync(storyPath, readFileSync(storyPath, 'utf8').replace('hitl: false', 'hitl: true'));
    const hitlCodex = makeCodexFake(hitlFixture.root);
    const blocked = consume(hitlFixture, hitlCodex, teaRoot(), policy);
    expect(blocked.status, blocked.stderr || blocked.stdout).toBe(0);
    expect(JSON.parse(blocked.stdout).runs[0]).toMatchObject({
      status: 'skipped',
      reason: 'run_command_required',
    });
  }, 60000);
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
        source_project_id: 100,
        target_project_id: 100,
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
