import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  getIssue,
  getMergeRequest,
  resolveRepositoryContext,
} from '../../skills/bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';
import { addIssue, addMergeRequest, createTempProject } from '../fixtures/gitlab-fixture.mjs';

const cleanup = [];
afterEach(() => {
  while (cleanup.length) {
    const item = cleanup.pop();
    if (item?.glab?.dir) {
      // best-effort temp cleanup is intentionally omitted; OS tmpdir owns short-lived fixtures
    }
  }
});

describe('repository boundary resolution', () => {
  it('resolves same-project and cross-project same-host boundaries', async () => {
    const same = createTempProject();
    const sameContext = await resolveRepositoryContext({
      projectRoot: same.root,
      env: same.glab.env,
    });
    expect(sameContext.store).toBe('gitlab');
    expect(sameContext.same_project).toBe(true);
    expect(sameContext.issue_project.pathWithNamespace).toBe('platform/issue-tracker');
    expect(sameContext.code_project.pathWithNamespace).toBe('platform/issue-tracker');

    const cross = createTempProject({ crossProject: true });
    const crossContext = await resolveRepositoryContext({
      projectRoot: cross.root,
      env: cross.glab.env,
    });
    expect(crossContext.same_project).toBe(false);
    expect(crossContext.same_host).toBe(true);
    expect(crossContext.issue_project.pathWithNamespace).toBe('platform/issue-tracker');
    expect(crossContext.code_project.pathWithNamespace).toBe('platform/code-repo');
  });

  it('fails closed on cross-host issue/code configuration', async () => {
    const fixture = createTempProject({ crossProject: true });
    writeFileSync(
      path.join(fixture.root, '_bmad/custom/ticketing-store-config.toml'),
      '[tickets]\nstore = "gitlab"\nrepo = "https://other.example.com/group/issues"\n',
    );
    await expect(
      resolveRepositoryContext({ projectRoot: fixture.root, env: fixture.glab.env }),
    ).rejects.toMatchObject({
      code: 'cross_host_unsupported',
    });
  });

  it('maps issue and code tokens into isolated glab subprocess environments', async () => {
    const fixture = createTempProject({ crossProject: true });
    addMergeRequest(fixture.state, 'platform/code-repo', {
      iid: 7,
      title: 'Demo MR',
      description: 'Closes platform/issue-tracker#42',
      source_branch: 'story/1.1-demo',
      target_branch: 'main',
      sha: 'a'.repeat(40),
    });
    fixture.glab.writeState(fixture.state);
    const env = {
      ...fixture.glab.env,
      BMAD_GITLAB_ISSUE_TOKEN: 'issue-token-secret',
      BMAD_GITLAB_CODE_TOKEN: 'code-token-secret',
      GITLAB_TOKEN: 'fallback-token-secret',
      DEEPSEEK_API_KEY: 'model-secret',
    };
    const context = await resolveRepositoryContext({ projectRoot: fixture.root, env });
    await getIssue(context.issue_project, 42, { env });
    await getMergeRequest(context.code_project, 7, { env });
    const calls = fixture.glab.readState().calls.slice(-2);
    const crypto = await import('node:crypto');
    const hash = (value) => crypto.createHash('sha256').update(value).digest('hex').slice(0, 12);
    expect(calls[0].token_sha256).toBe(hash('issue-token-secret'));
    expect(calls[1].token_sha256).toBe(hash('code-token-secret'));
    for (const call of calls) {
      expect(call.env_keys).not.toContain('GLAB_TOKEN');
      expect(call.env_keys).not.toContain('DEEPSEEK_API_KEY');
      expect(call.env_keys).not.toContain('BMAD_GITLAB_ISSUE_TOKEN');
      expect(call.env_keys).not.toContain('BMAD_GITLAB_CODE_TOKEN');
    }
  });
});

describe('gitlab-ops CLI contract', () => {
  const script = path.resolve(
    import.meta.dirname,
    '../../skills/bmad-glab-gitlab-ops/scripts/gitlab-ops.mjs',
  );

  function run(fixture, args) {
    return spawnSync(process.execPath, [script, ...args], {
      cwd: fixture.root,
      env: { ...fixture.glab.env, BMAD_GITLAB_ISSUE_TOKEN: 'issue-only-token' },
      encoding: 'utf8',
    });
  }

  it('find-issue reads only issueProject and returns JSON', () => {
    const fixture = createTempProject();
    const result = run(fixture, [
      'find-issue',
      '--project-root',
      fixture.root,
      '--repo',
      'platform/issue-tracker',
      '--issue',
      '42',
    ]);
    expect(result.status).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.schema_version).toBe(1);
    expect(report.dry_run).toBe(false);
    expect(report.issue.iid).toBe(42);
    expect(report.issue_repo).toBe('gitlab.example.com/platform/issue-tracker');
    expect(fixture.glab.readState().calls.at(-1).endpoint).toContain(
      '/projects/platform%2Fissue-tracker/',
    );
    const wrongRepo = run(fixture, [
      'find-issue',
      '--project-root',
      fixture.root,
      '--repo',
      'platform/code-repo',
      '--issue',
      '42',
    ]);
    expect(wrongRepo.status).toBe(2);
    expect(JSON.parse(wrongRepo.stdout).error).toBe('repository_mismatch');
  });

  it('dry-run update-status makes no write and real update closes with one status', () => {
    const fixture = createTempProject();
    const dry = run(fixture, [
      'update-status',
      '--project-root',
      fixture.root,
      '--issue',
      '42',
      '--status',
      'in-progress',
      '--dry-run',
    ]);
    expect(dry.status).toBe(0);
    expect(JSON.parse(dry.stdout).dry_run).toBe(true);
    expect(fixture.glab.readState().calls.some((call) => call.method === 'PUT')).toBe(false);

    const real = run(fixture, [
      'update-status',
      '--project-root',
      fixture.root,
      '--issue',
      '42',
      '--status',
      'done',
      '--verify',
    ]);
    expect(real.status).toBe(0);
    expect(JSON.parse(real.stdout).executed).toBe(true);
    const issue =
      fixture.glab.readState().projects['gitlab.example.com/platform/issue-tracker'].issues['42'];
    expect(issue.state).toBe('closed');
    expect(issue.labels).not.toContain('backlog');
  });

  it('creates relates_to and is_blocked_by links across projects on the same host', () => {
    const fixture = createTempProject({ crossProject: true });
    addIssue(fixture.state, 'platform/code-repo', {
      iid: 7,
      title: 'Blocker issue',
      labels: ['story', 'backlog'],
    });
    fixture.glab.writeState(fixture.state);
    const result = run(fixture, [
      'link-issues',
      '--project-root',
      fixture.root,
      '--issue',
      '42',
      '--target',
      'platform/code-repo#7',
      '--link-type',
      'is_blocked_by',
    ]);
    expect(result.status).toBe(0);
    const links =
      fixture.glab.readState().projects['gitlab.example.com/platform/issue-tracker'].issues['42']
        .links;
    expect(links).toEqual([
      expect.objectContaining({ link_type: 'is_blocked_by', iid: 7, project_id: 100 }),
    ]);
  });

  it('mr-checks reports pending manual jobs and failed jobs without claiming green', () => {
    const fixture = createTempProject();
    addMergeRequest(fixture.state, 'platform/issue-tracker', {
      iid: 3,
      title: 'MR',
      source_branch: 'story/1.1-demo',
      target_branch: 'main',
      sha: 'b'.repeat(40),
      head_pipeline: { id: 55, status: 'running' },
    });
    const project = fixture.state.projects['gitlab.example.com/platform/issue-tracker'];
    project.pipelines['55'] = { id: 55, sha: 'b'.repeat(40), status: 'running' };
    project.pipeline_jobs['55'] = [{ id: 1, name: 'lint', status: 'manual' }];
    fixture.glab.writeState(fixture.state);
    const pending = run(fixture, ['mr-checks', '--project-root', fixture.root, '--mr', '3']);
    expect(pending.status).toBe(0);
    expect(JSON.parse(pending.stdout).state).toBe('pending');

    const next = fixture.glab.readState();
    next.projects['gitlab.example.com/platform/issue-tracker'].pipeline_jobs['55'] = [
      { id: 1, name: 'lint', status: 'failed', web_url: 'https://gitlab.example.com/job/1' },
    ];
    fixture.glab.writeState(next);
    const failed = run(fixture, ['mr-checks', '--project-root', fixture.root, '--mr', '3']);
    expect(JSON.parse(failed.stdout).state).toBe('failed');
    expect(JSON.parse(failed.stdout).green).toBe(false);
  });

  it('requires the expected MR head before posting a merge-request note', () => {
    const fixture = createTempProject();
    addMergeRequest(fixture.state, 'platform/issue-tracker', {
      iid: 4,
      title: 'MR',
      source_branch: 'story/1.1-demo',
      target_branch: 'main',
      sha: 'c'.repeat(40),
    });
    fixture.glab.writeState(fixture.state);
    const missing = run(fixture, [
      'comment',
      '--project-root',
      fixture.root,
      '--mr',
      '4',
      '--body',
      'review note',
    ]);
    expect(missing.status).toBe(2);
    expect(JSON.parse(missing.stdout).error).toBe('argument_invalid');
    const stale = run(fixture, [
      'comment',
      '--project-root',
      fixture.root,
      '--mr',
      '4',
      '--body',
      'review note',
      '--expected-head',
      'd'.repeat(40),
    ]);
    expect(stale.status).toBe(2);
    expect(JSON.parse(stale.stdout).error).toBe('mr_head_mismatch');
    const ok = run(fixture, [
      'comment',
      '--project-root',
      fixture.root,
      '--mr',
      '4',
      '--body',
      'review note issue-only-token',
      '--expected-head',
      'c'.repeat(40),
    ]);
    expect(ok.status).toBe(0);
    const notes =
      fixture.glab.readState().projects['gitlab.example.com/platform/issue-tracker']
        .merge_request_notes['4'];
    expect(notes[0].body).not.toContain('issue-only-token');
    expect(notes[0].body).toContain('[redacted]');
  });

  it('rejects invalid link types during dry-run and keeps assignee in the create plan', () => {
    const fixture = createTempProject();
    addIssue(fixture.state, 'platform/issue-tracker', {
      iid: 7,
      title: 'Target',
      labels: ['story', 'backlog'],
    });
    fixture.glab.writeState(fixture.state);
    const invalid = run(fixture, [
      'link-issues',
      '--project-root',
      fixture.root,
      '--issue',
      '42',
      '--target',
      'platform/issue-tracker#7',
      '--link-type',
      'invalid',
      '--dry-run',
    ]);
    expect(invalid.status).toBe(2);
    expect(JSON.parse(invalid.stdout).error).toBe('link_type_invalid');

    const planned = run(fixture, [
      'ensure-issue-ref',
      '--project-root',
      fixture.root,
      '--title',
      'Planned issue',
      '--assignee-id',
      '2',
      '--dry-run',
    ]);
    expect(planned.status).toBe(0);
    expect(JSON.parse(planned.stdout).plan.payload.assignee_ids).toEqual([2]);
  });
});
