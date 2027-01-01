import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateAutoMergeGuards } from '../../skills/bmad-glab-autopilot/scripts/autopilot.mjs';
import {
  proposalHash,
  sourceHash,
} from '../../skills/bmad-glab-feedback-intake/scripts/feedback-core.mjs';
import {
  parseProposalComments,
  renderProposalComment,
} from '../../skills/bmad-glab-feedback-intake/scripts/feedback-proposal.mjs';
import {
  checkMergeRequestCi,
  evaluateMrPipeline,
  getAuthorRole,
  getIssue,
  listIssues,
  parseToml,
  resolveRepositoryContext,
  statusTickets,
} from '../../skills/bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';
import { validateTeaGate } from '../../skills/bmad-glab-story-context/scripts/validate-tea-gate.mjs';
import { installAutopilot } from '../../skills/bmad-glab-story-setup-autopilot/scripts/install-autopilot.mjs';
import { validateWebhook } from '../../skills/bmad-glab-story-setup-ci/assets/webhook-relay.mjs';
import { installCi } from '../../skills/bmad-glab-story-setup-ci/scripts/install-ci.mjs';
import { addIssue, createTempProject, REPO_ROOT } from '../fixtures/gitlab-fixture.mjs';

const AUTOPILOT = path.join(REPO_ROOT, 'skills/bmad-glab-autopilot/scripts/autopilot.mjs');
const SYNC_SCRIPT = path.join(
  REPO_ROOT,
  'skills/bmad-glab-story-sync/scripts/sync-gitlab-status.mjs',
);
const COMMIT_SYNC_SCRIPT = path.join(
  REPO_ROOT,
  'skills/bmad-glab-story-sync/assets/commit-sync.sh',
);

function envFor(fixture) {
  return {
    ...fixture.glab.env,
    BMAD_GITLAB_ISSUE_TOKEN: 'issue-token',
    BMAD_GITLAB_CODE_TOKEN: 'code-token',
  };
}

function teaRoot() {
  const root = path.join(tmpdir(), `bmad-glab-hardening-tea-${Date.now()}`);
  mkdirSync(path.join(root, 'bmod-tea'), { recursive: true });
  writeFileSync(
    path.join(root, 'bmod-tea/bmod.toml'),
    '[bmod]\ncode = "tea"\nversion = "4.10.3"\n',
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

function writeTrace(root, sha, { includeMatrix = true } = {}) {
  const trace = path.join(root, '_bmad-output/test-artifacts/trace');
  mkdirSync(trace, { recursive: true });
  writeFileSync(
    path.join(trace, 'e2e-trace-summary-story-demo.json'),
    JSON.stringify({
      schema_version: '0.3.0',
      collection_status: 'COLLECTED',
      gate_status: 'PASS',
      gate_basis: 'priority_thresholds',
      source_sha: sha,
      runKey: 'story-demo',
      target: { type: 'story', id: '1.1' },
      blockers: [],
      gate_criteria: { p0_status: 'MET', p1_status: 'MET', overall_status: 'MET' },
    }),
  );
  writeFileSync(
    path.join(trace, 'gate-decision-story-demo.json'),
    JSON.stringify({
      schema_version: '0.1.0',
      collection_status: 'COLLECTED',
      gate_status: 'PASS',
      gate_basis: 'priority_thresholds',
      source_sha: sha,
      runKey: 'story-demo',
      target: { type: 'story', id: '1.1' },
      blockers: [],
      p0_status: 'MET',
      p1_status: 'MET',
      overall_status: 'MET',
      gate_policy: { p0_required: 100, p1_target: 90, p1_minimum: 80, overall_minimum: 80 },
      critical_open: 0,
    }),
  );
  if (includeMatrix) {
    writeFileSync(
      path.join(trace, 'traceability-matrix-story-demo.md'),
      `---\nrunKey: "story-demo"\ntargetId: "1.1"\n---\n\n# Trace\n\n${sha}\nstory-demo\n\n## Gate Decision: PASS\n`,
    );
  }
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
    writeFileSync(path.join(dir, `${prefix}-story-demo.md`), body);
  }
}

describe('hardening regressions', () => {
  it('parses TOML triple-quoted GitLab store descriptions', () => {
    const parsed = parseToml(
      readFileSync(
        path.join(REPO_ROOT, 'skills/bmad-glab-story-init/assets/ticketing-store-config.toml'),
        'utf8',
      ),
    );
    expect(parsed.tickets.store).toBe('gitlab');
    expect(parsed.verbs.setup).toContain('Verify glab authentication');
  });

  it('requires the dedicated issue token for cross-project CI operations', async () => {
    const fixture = createTempProject({ crossProject: true });
    const env = {
      ...fixture.glab.env,
      CI: 'true',
      CI_PROJECT_PATH: 'platform/code-repo',
      CI_SERVER_HOST: 'gitlab.example.com',
      GITLAB_TOKEN: 'code-only-token',
    };
    const context = await resolveRepositoryContext({
      projectRoot: fixture.root,
      env,
    });
    await expect(getIssue(context.issue_project, 42, { env })).rejects.toMatchObject({
      code: 'issue_token_required',
    });
  });

  it('uses the code token when resolving merge-request author roles', async () => {
    const fixture = createTempProject({ crossProject: true });
    const env = envFor(fixture);
    const context = await resolveRepositoryContext({ projectRoot: fixture.root, env });
    const role = await getAuthorRole(context.code_project, 1, { tokenKind: 'code', env });
    expect(role.role).toBe('owner');
    const call = fixture.glab.readState().calls.at(-1);
    expect(call.endpoint).toContain('/projects/platform%2Fcode-repo/members/all/1');
    expect(call.token_key).toBe('code-token');
  });

  it('does not skip a self-hosted event project lacking a host prefix', () => {
    const fixture = createTempProject({ crossProject: true });
    const result = spawnSync(
      process.execPath,
      [
        SYNC_SCRIPT,
        '--project-root',
        fixture.root,
        '--workflow-plan',
        '--event-project',
        'platform/issue-tracker',
      ],
      { cwd: fixture.root, env: envFor(fixture), encoding: 'utf8' },
    );
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).skipped).not.toBe(true);
  });

  it('requires a TEA matrix and fails closed on a failed pipeline', async () => {
    const fixture = createTempProject();
    const sha = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: fixture.root,
      encoding: 'utf8',
    }).stdout.trim();
    writeTrace(fixture.root, sha, { includeMatrix: false });
    await expect(
      validateTeaGate([
        '--project-root',
        fixture.root,
        '--story',
        '1.1',
        '--run-key',
        'story-demo',
        '--tea-root',
        teaRoot(),
      ]),
    ).rejects.toMatchObject({ code: 'tea_gate_failed' });

    expect(
      evaluateMrPipeline(
        { head_pipeline: { id: 1, status: 'failed' } },
        [{ name: 'ok', status: 'success' }],
        [],
      ).state,
    ).toBe('failed');
    expect(
      evaluateMrPipeline(
        { head_pipeline: { id: 1, status: 'success' } },
        [{ name: 'allowed', status: 'failed', allow_failure: true }],
        [],
      ).state,
    ).toBe('green');
  });

  it('rejects auto-merge metadata that is missing required fail-closed fields', async () => {
    const result = await evaluateAutoMergeGuards({
      mr: {
        state: 'opened',
        target_branch: 'main',
        source_branch: 'story/1.1',
        sha: 'a'.repeat(40),
      },
      defaultBranch: 'main',
      expectedHead: 'a'.repeat(40),
      ci: { state: 'green' },
      policy: { consume: { require_ci_green: true, max_changed_files: 2 } },
      changedPaths: ['src/a.mjs'],
      authorRole: 'maintainer',
      sameCodeProject: true,
    });
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining(['mr_conflict_state_unknown', 'mr_merge_status_unknown']),
    );
  });

  it('preserves customized policy on --enable and validates webhook allowlists', async () => {
    const fixture = createTempProject();
    const policy = path.join(fixture.root, '_bmad/custom/glab-intake.toml');
    await installAutopilot({ projectRoot: fixture.root });
    writeFileSync(
      policy,
      readFileSync(policy, 'utf8').replace('max_changed_files = 40', 'max_changed_files = 17'),
    );
    await installAutopilot({ projectRoot: fixture.root, enable: true });
    expect(readFileSync(policy, 'utf8')).toContain('max_changed_files = 17');

    const base = {
      headers: { 'x-gitlab-token': 'secret' },
      secret: 'secret',
    };
    expect(
      validateWebhook({
        ...base,
        allowedProjects: [],
        payload: {
          object_kind: 'issue',
          project: { path_with_namespace: 'platform/issue-tracker' },
          issue: { iid: 42 },
        },
      }),
    ).toMatchObject({ ok: false, status: 403 });
    expect(
      validateWebhook({
        ...base,
        allowedProjects: ['platform/issue-tracker'],
        payload: {
          object_kind: 'merge_request',
          project: { path_with_namespace: 'platform/issue-tracker' },
          object_attributes: { iid: 7 },
        },
      }),
    ).toMatchObject({ ok: false, status: 400 });
  });

  it('detects a remote IID mismatch in strict audit', () => {
    const fixture = createTempProject();
    addIssue(fixture.state, 'platform/issue-tracker', {
      iid: 43,
      title: 'Other issue',
      labels: ['story', 'backlog'],
    });
    fixture.glab.writeState(fixture.state);
    const file = path.join(
      fixture.root,
      '_bmad-output/initiative-demo/tickets/epic-demo/tickets/story-demo.md',
    );
    writeFileSync(file, readFileSync(file, 'utf8').replace('/issues/42"', '/issues/43"'));
    const result = spawnSync(
      process.execPath,
      [AUTOPILOT, 'audit', '--project-root', fixture.root, '--strict'],
      { cwd: fixture.root, env: envFor(fixture), encoding: 'utf8' },
    );
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout).errors.some((e) => e.code === 'remote_iid_mismatch')).toBe(
      true,
    );
  });

  it('includes backlog tickets in the autopilot local index', () => {
    const fixture = createTempProject();
    addIssue(fixture.state, 'platform/issue-tracker', {
      iid: 44,
      title: 'Backlog intake story',
      description:
        '## Description\n\nBacklog.\n\n## Requirements\n\n- Ready.\n\n## Verification\n\nVerify: test.',
      labels: ['story', 'backlog'],
    });
    fixture.glab.writeState(fixture.state);
    const backlog = path.join(fixture.root, '_bmad-output/backlog');
    mkdirSync(backlog, { recursive: true });
    writeFileSync(
      path.join(backlog, 'story-issue-44.md'),
      '---\ntracker_id: "44"\nremote: "https://gitlab.example.com/platform/issue-tracker/-/issues/44"\ntracker_status: "backlog"\ntype: "story"\ntitle: "Backlog intake story"\nrefined: true\n---\n\n# Backlog intake story\n\n## Description\n\nBacklog.\n',
    );
    const result = spawnSync(
      process.execPath,
      [
        AUTOPILOT,
        'plan',
        '--project-root',
        fixture.root,
        '--policy',
        path.join(fixture.root, '_bmad/custom/glab-intake.toml'),
        '--now',
        '2027-01-04T12:00:00Z',
        '--dry-run',
      ],
      { cwd: fixture.root, env: envFor(fixture), encoding: 'utf8' },
    );
    expect(result.status, result.stderr || result.stdout).toBe(0);
    const item = JSON.parse(result.stdout).ready.find((entry) => entry.issue_iid === 44);
    expect(item).toBeDefined();
    expect(item.needs_materialization).toBe(false);
  });

  it('keeps duplicate local tracker ids visible so strict sync can reject them', () => {
    expect(
      statusTickets({
        tickets: [{ ref: '1.1', tracker_id: '42', file: 'story-a.md' }],
        backlog: {
          tickets: [{ ref: 'story-b.md', tracker_id: '42', file: 'story-b.md' }],
        },
      }),
    ).toHaveLength(2);
  });

  it('paginates issue lists beyond the first 100 records and resolves pipelines by head SHA', async () => {
    const fixture = createTempProject();
    for (let iid = 100; iid < 203; iid += 1) {
      addIssue(fixture.state, 'platform/issue-tracker', {
        iid,
        title: `Paginated issue ${iid}`,
        labels: ['story', 'backlog'],
      });
    }
    const project = fixture.state.projects['gitlab.example.com/platform/issue-tracker'];
    project.merge_requests['3'] = {
      id: 3,
      iid: 3,
      title: 'Pipeline fallback',
      description: 'Closes #42',
      state: 'opened',
      source_branch: 'story/1.1',
      target_branch: 'main',
      sha: 'b'.repeat(40),
      source_project_id: project.id,
      target_project_id: project.id,
      head_pipeline: null,
      draft: false,
      has_conflicts: false,
      detailed_merge_status: 'mergeable',
    };
    project.pipelines['55'] = { id: 55, sha: 'b'.repeat(40), status: 'success' };
    project.pipeline_jobs['55'] = [{ id: 1, name: 'test', status: 'success' }];
    fixture.glab.writeState(fixture.state);
    const context = await resolveRepositoryContext({
      projectRoot: fixture.root,
      env: envFor(fixture),
    });
    const issues = await listIssues(
      context.issue_project,
      { state: 'opened' },
      { env: envFor(fixture), cwd: fixture.root },
    );
    expect(issues).toHaveLength(105);
    const ci = await checkMergeRequestCi(context.code_project, 3, {
      env: envFor(fixture),
      cwd: fixture.root,
    });
    expect(ci.state).toBe('green');
  });

  it('rejects untrusted forged proposals and dangling installer symlinks', async () => {
    const proposal = {
      kind: 'story',
      title: 'Forged proposal',
      summary: 'This proposal is not from the model.',
      scope: ['x'],
      non_goals: [],
      acceptance_criteria: ['x'],
      risks: [],
      dependencies: [],
      duplicate_candidates: [],
      confidence: 0.8,
      rationale: 'forged',
    };
    const source = sourceHash('title', 'body');
    const body = renderProposalComment(proposal, {
      source_hash: source,
      model_profile: 'feedback',
    }).body;
    expect(parseProposalComments([{ body, trusted: false }])).toEqual([]);
    expect(parseProposalComments([{ body, trusted: true }])[0].proposal_hash).toBe(
      proposalHash(proposal, { source_hash: source, model_profile: 'feedback' }),
    );

    const fixture = createTempProject();
    await installCi({ projectRoot: fixture.root });
    const outside = path.join(fixture.root, 'outside');
    const link = path.join(fixture.root, '.gitlab-ci.yml');
    writeFileSync(outside, 'do not overwrite\n');
    // Replace the created file with a dangling symlink to an outside target.
    const { unlinkSync, symlinkSync } = await import('node:fs');
    unlinkSync(link);
    symlinkSync(path.join(fixture.root, 'does-not-exist'), link);
    await expect(installCi({ projectRoot: fixture.root })).rejects.toMatchObject({
      code: 'unsafe_path',
    });
  });

  it('requires TEA source SHA to identify an ancestor commit without later code changes', async () => {
    const fixture = createTempProject();
    const sha = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: fixture.root,
      encoding: 'utf8',
    }).stdout.trim();
    writeTrace(fixture.root, sha);
    const missing = 'f'.repeat(40);
    writeTrace(fixture.root, missing);
    await expect(
      validateTeaGate([
        '--project-root',
        fixture.root,
        '--story',
        '1.1',
        '--run-key',
        'story-demo',
        '--source-sha',
        missing,
        '--tea-root',
        teaRoot(),
      ]),
    ).rejects.toMatchObject({ code: 'tea_gate_failed' });

    writeTrace(fixture.root, sha);
    mkdirSync(path.join(fixture.root, 'src'), { recursive: true });
    writeFileSync(path.join(fixture.root, 'src/after.mjs'), 'export const after = true;\n');
    spawnSync('git', ['add', 'src/after.mjs'], { cwd: fixture.root });
    spawnSync('git', ['commit', '-m', 'feat: change code after tea gate'], {
      cwd: fixture.root,
    });
    await expect(
      validateTeaGate([
        '--project-root',
        fixture.root,
        '--story',
        '1.1',
        '--run-key',
        'story-demo',
        '--source-sha',
        sha,
        '--tea-root',
        teaRoot(),
      ]),
    ).rejects.toMatchObject({ code: 'tea_gate_failed' });
  });

  it('rejects known secrets embedded in TEA artifacts', async () => {
    const fixture = createTempProject();
    const sha = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: fixture.root,
      encoding: 'utf8',
    }).stdout.trim();
    const secret = 'hardening-secret-value';
    const previous = process.env.DEEPSEEK_API_KEY;
    process.env.DEEPSEEK_API_KEY = secret;
    try {
      writeTrace(fixture.root, sha);
      const matrix = path.join(
        fixture.root,
        '_bmad-output/test-artifacts/trace/traceability-matrix-story-demo.md',
      );
      writeFileSync(matrix, `${readFileSync(matrix, 'utf8')}${secret}\n`);
      await expect(
        validateTeaGate([
          '--project-root',
          fixture.root,
          '--story',
          '1.1',
          '--run-key',
          'story-demo',
          '--tea-root',
          teaRoot(),
        ]),
      ).rejects.toMatchObject({
        code: 'tea_gate_failed',
        details: { problems: expect.arrayContaining(['secret_detected_in_tea_artifacts']) },
      });
    } finally {
      if (previous === undefined) delete process.env.DEEPSEEK_API_KEY;
      else process.env.DEEPSEEK_API_KEY = previous;
    }
  });

  it('rejects a matrix without Gate Decision PASS and symlinked stage artifacts', async () => {
    const fixture = createTempProject();
    const sha = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: fixture.root,
      encoding: 'utf8',
    }).stdout.trim();
    const tea = teaRoot();
    writeTrace(fixture.root, sha);
    const matrix = path.join(
      fixture.root,
      '_bmad-output/test-artifacts/trace/traceability-matrix-story-demo.md',
    );
    writeFileSync(
      matrix,
      `---\nrunKey: "story-demo"\ntargetId: "1.1"\n---\n\n# Trace\n\n${sha}\nstory-demo\n`,
    );
    await expect(
      validateTeaGate([
        '--project-root',
        fixture.root,
        '--story',
        '1.1',
        '--run-key',
        'story-demo',
        '--tea-root',
        tea,
      ]),
    ).rejects.toMatchObject({
      code: 'tea_gate_failed',
      details: { problems: expect.arrayContaining(['traceability_matrix_gate_not_pass']) },
    });

    writeTrace(fixture.root, sha);
    const outside = path.join(fixture.root, 'outside-stage.md');
    writeFileSync(outside, '# outside\n');
    const stagePath = path.join(
      fixture.root,
      '_bmad-output/test-artifacts/test-design/test-design-story-demo.md',
    );
    const { symlinkSync, unlinkSync } = await import('node:fs');
    unlinkSync(stagePath);
    symlinkSync(outside, stagePath);
    await expect(
      validateTeaGate([
        '--project-root',
        fixture.root,
        '--story',
        '1.1',
        '--run-key',
        'story-demo',
        '--tea-root',
        tea,
      ]),
    ).rejects.toMatchObject({ code: 'tea_gate_failed' });
  });

  it('rejects untracked source files at TEA validation time', async () => {
    const fixture = createTempProject();
    const sha = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: fixture.root,
      encoding: 'utf8',
    }).stdout.trim();
    writeTrace(fixture.root, sha);
    mkdirSync(path.join(fixture.root, 'src'), { recursive: true });
    writeFileSync(path.join(fixture.root, 'src/untracked.mjs'), 'export const x = 1;\n');
    await expect(
      validateTeaGate([
        '--project-root',
        fixture.root,
        '--story',
        '1.1',
        '--run-key',
        'story-demo',
        '--tea-root',
        teaRoot(),
      ]),
    ).rejects.toMatchObject({
      code: 'tea_gate_failed',
      details: { problems: expect.arrayContaining(['worktree_has_uncommitted_code_changes']) },
    });
  });

  it('accepts an official epic-level final test design and ignores progress checkpoints', async () => {
    const fixture = createTempProject();
    const sha = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: fixture.root,
      encoding: 'utf8',
    }).stdout.trim();
    const tea = teaRoot();
    writeTrace(fixture.root, sha);
    const designDir = path.join(fixture.root, '_bmad-output/test-artifacts/test-design');
    unlinkSync(path.join(designDir, 'test-design-story-demo.md'));
    writeFileSync(
      path.join(designDir, 'test-design-epic-1.md'),
      '---\nworkflowStatus: completed\n---\n\n# Test Design: Epic 1\n\n**Status:** Approved\n',
    );
    await expect(
      validateTeaGate([
        '--project-root',
        fixture.root,
        '--story',
        '1.1',
        '--run-key',
        'story-demo',
        '--tea-root',
        tea,
      ]),
    ).resolves.toMatchObject({ ok: true, gate_status: 'PASS' });
    unlinkSync(path.join(designDir, 'test-design-epic-1.md'));
    writeFileSync(
      path.join(designDir, 'test-design-progress-story-demo.md'),
      '---\nworkflowStatus: in-progress\n---\n\n# Progress\n',
    );
    await expect(
      validateTeaGate([
        '--project-root',
        fixture.root,
        '--story',
        '1.1',
        '--run-key',
        'story-demo',
        '--tea-root',
        tea,
      ]),
    ).rejects.toMatchObject({
      code: 'tea_gate_failed',
      details: { problems: expect.arrayContaining(['missing_stage_artifact:test_design']) },
    });
  });

  it('allows a TEA source commit followed only by _bmad-output evidence commits', async () => {
    const fixture = createTempProject();
    const sourceSha = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: fixture.root,
      encoding: 'utf8',
    }).stdout.trim();
    writeTrace(fixture.root, sourceSha);
    expect(
      spawnSync('git', ['add', '-f', '_bmad-output/test-artifacts'], { cwd: fixture.root }).status,
    ).toBe(0);
    expect(
      spawnSync('git', ['commit', '-m', 'docs: commit tea evidence'], { cwd: fixture.root }).status,
    ).toBe(0);
    await expect(
      validateTeaGate([
        '--project-root',
        fixture.root,
        '--story',
        '1.1',
        '--run-key',
        'story-demo',
        '--tea-root',
        teaRoot(),
      ]),
    ).resolves.toMatchObject({ ok: true, source_sha: sourceSha, gate_status: 'PASS' });
  });

  it('commits and pushes only reported ticket files from GitLab CI sync', () => {
    const fixture = createTempProject();
    const ticketFile = '_bmad-output/backlog/story-issue-44.md';
    mkdirSync(path.join(fixture.root, '_bmad-output/backlog'), { recursive: true });
    writeFileSync(
      path.join(fixture.root, ticketFile),
      '---\ntracker_id: "44"\ntracker_status: "done"\n---\n\n# Done\n',
    );
    const reportPath = path.join(fixture.root, '.bmad-glab-output/sync.json');
    mkdirSync(path.dirname(reportPath), { recursive: true });
    writeFileSync(
      reportPath,
      JSON.stringify({
        ok: true,
        synced: [{ ref: 'story-44', to: 'done', mr: 1 }],
        changed_files: [ticketFile],
      }),
    );
    const result = spawnSync('bash', [COMMIT_SYNC_SCRIPT, fixture.root, reportPath], {
      cwd: fixture.root,
      env: {
        ...process.env,
        BMAD_GLAB_SYNC_GIT_NAME: 'bmad-glab-sync-test',
        BMAD_GLAB_SYNC_GIT_EMAIL: 'sync-test@example.com',
        BMAD_GLAB_SYNC_TOKEN: 'sync-token',
        CI_SERVER_URL: 'https://gitlab.example.com',
        CI_SERVER_HOST: 'gitlab.example.com',
        CI_PROJECT_PATH: 'platform/issue-tracker',
      },
      encoding: 'utf8',
    });
    expect(result.status, result.stderr || result.stdout).toBe(0);
    const subject = spawnSync('git', ['log', '-1', '--format=%s'], {
      cwd: fixture.root,
      encoding: 'utf8',
    }).stdout.trim();
    expect(subject).toContain('chore(sync):');
    const committed = spawnSync('git', ['--git-dir', fixture.bare, 'show', `main:${ticketFile}`], {
      encoding: 'utf8',
    });
    expect(committed.status).toBe(0);
    expect(committed.stdout).toContain('tracker_status: "done"');
  });

  it('uses a CI timeout that covers the configured implement and review budgets', () => {
    const workflow = readFileSync(
      path.join(REPO_ROOT, 'skills/bmad-glab-story-setup-autopilot/assets/bmad-glab.gitlab-ci.yml'),
      'utf8',
    );
    expect(workflow).toMatch(/^ {2}timeout: 240m$/m);
    expect(workflow).toContain('bmad-glab-story-sync/assets/commit-sync.sh');
    expect(workflow).toContain('$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH');
    expect(workflow).toContain('bmad-glab:handle:');
    expect(workflow).toContain('autopilot.mjs handle');
    expect(workflow).toContain('CI="true"');
    expect(workflow).toContain('--policy "$BMAD_GLAB_POLICY" --input');
    expect(workflow.match(/commit-sync\.sh/g)?.length).toBeGreaterThanOrEqual(3);
  });
});
