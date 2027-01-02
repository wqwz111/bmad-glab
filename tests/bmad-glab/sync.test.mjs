import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { addMergeRequest, createTempProject, REPO_ROOT } from '../fixtures/gitlab-fixture.mjs';

const SYNC_SCRIPT = path.join(
  REPO_ROOT,
  'skills/bmad-glab-story-sync/scripts/sync-gitlab-status.mjs',
);
const CONTENT_SCRIPT = path.join(
  REPO_ROOT,
  'skills/bmad-glab-story-sync-content/scripts/sync-issue-content.mjs',
);

function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}
function contentHash(title, body) {
  return sha256(
    `${title}\n${String(body ?? '')
      .replace(/\r\n?/g, '\n')
      .trimEnd()}`,
  );
}
function run(script, fixture, args) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: fixture.root,
    env: {
      ...fixture.glab.env,
      BMAD_GITLAB_ISSUE_TOKEN: 'issue-token',
      BMAD_GITLAB_CODE_TOKEN: 'code-token',
    },
    encoding: 'utf8',
  });
}
function storyPath(fixture) {
  return path.join(
    fixture.root,
    '_bmad-output/initiative-demo/tickets/epic-demo/tickets/story-demo.md',
  );
}
function localBody(fixture) {
  return JSON.parse(
    spawnSync(
      'uv',
      ['run', '_bmad/method/scripts/tickets.py', '--project-root', fixture.root, 'body', '1.1'],
      { cwd: fixture.root, encoding: 'utf8' },
    ).stdout,
  );
}

describe('Story Sync lifecycle and merge proof', () => {
  it('dry-run mirrors nothing and execution mirrors open issue status and assignee', () => {
    const fixture = createTempProject();
    const before = readFileSync(storyPath(fixture), 'utf8');
    const dry = run(SYNC_SCRIPT, fixture, ['--project-root', fixture.root, '--dry-run']);
    expect(dry.status, dry.stderr || dry.stdout).toBe(0);
    expect(JSON.parse(dry.stdout).planned[0].tracker_status).toBe('backlog');
    expect(readFileSync(storyPath(fixture), 'utf8')).toBe(before);

    const real = run(SYNC_SCRIPT, fixture, ['--project-root', fixture.root, '--no-cleanup']);
    expect(real.status, real.stderr || real.stdout).toBe(0);
    expect(JSON.parse(real.stdout).changed_files).toContain(
      '_bmad-output/initiative-demo/tickets/epic-demo/tickets/story-demo.md',
    );
    const after = readFileSync(storyPath(fixture), 'utf8');
    expect(after).toMatch(/^tracker_status: backlog$/m);
    expect(after).toMatch(/^assignee: "?maintainer"?$/m);
  });

  it('marks done only when a merged default-branch MR proves the close', () => {
    const fixture = createTempProject();
    addMergeRequest(fixture.state, 'platform/issue-tracker', {
      iid: 10,
      title: 'Story 1.1',
      description: 'Closes #42',
      state: 'merged',
      merged_at: '2027-01-01T00:00:00Z',
      source_branch: 'story/1.1-demo',
      target_branch: 'main',
      sha: 'c'.repeat(40),
    });
    const project = fixture.state.projects['gitlab.example.com/platform/issue-tracker'];
    project.issues['42'].state = 'closed';
    project.issues['42'].labels = ['story'];
    project.closed_by['42'] = [project.merge_requests['10']];
    fixture.glab.writeState(fixture.state);
    const result = run(SYNC_SCRIPT, fixture, ['--project-root', fixture.root, '--no-cleanup']);
    expect(result.status, result.stderr || result.stdout).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.planned[0].tracker_status).toBe('done');
    expect(report.planned[0].proof.verified).toBe(true);
    expect(readFileSync(storyPath(fixture), 'utf8')).toMatch(/^tracker_status: done$/m);
  });

  it('proves a cross-project merged MR from the code project closing reference', () => {
    const fixture = createTempProject({ crossProject: true });
    addMergeRequest(fixture.state, 'platform/code-repo', {
      iid: 12,
      title: 'Cross-project story',
      description: 'Closes platform/issue-tracker#42',
      state: 'merged',
      merged_at: '2027-01-01T00:00:00Z',
      source_branch: 'story/1.1-demo',
      target_branch: 'main',
      sha: 'd'.repeat(40),
    });
    const issueProject = fixture.state.projects['gitlab.example.com/platform/issue-tracker'];
    issueProject.issues['42'].state = 'closed';
    issueProject.issues['42'].labels = ['story'];
    issueProject.closed_by['42'] = [];
    fixture.glab.writeState(fixture.state);
    const result = run(SYNC_SCRIPT, fixture, ['--project-root', fixture.root, '--no-cleanup']);
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(JSON.parse(result.stdout).planned[0]).toMatchObject({
      tracker_status: 'done',
      proof: { verified: true, mr_iid: 12 },
    });
  });

  it('rejects an old merged MR when a later manual close has no fresh proof', () => {
    const fixture = createTempProject();
    addMergeRequest(fixture.state, 'platform/issue-tracker', {
      iid: 13,
      title: 'Old merged story',
      description: 'Closes #42',
      state: 'merged',
      merged_at: '2027-01-01T00:00:00Z',
      source_branch: 'story/1.1-old',
      target_branch: 'main',
      sha: 'e'.repeat(40),
    });
    const project = fixture.state.projects['gitlab.example.com/platform/issue-tracker'];
    project.issues['42'].state = 'closed';
    project.issues['42'].closed_at = '2027-02-01T00:00:00Z';
    project.issues['42'].labels = ['story'];
    project.closed_by['42'] = [];
    fixture.glab.writeState(fixture.state);
    const result = run(SYNC_SCRIPT, fixture, ['--project-root', fixture.root, '--no-cleanup']);
    expect(result.status, result.stderr || result.stdout).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.planned).toEqual([]);
    expect(report.decisions[0]).toMatchObject({ reason: 'needs_decision' });
  });

  it('does not mark done for a manual close without proof, but mirrors dropped', () => {
    const fixture = createTempProject();
    let state = fixture.glab.readState();
    state.projects['gitlab.example.com/platform/issue-tracker'].issues['42'].state = 'closed';
    state.projects['gitlab.example.com/platform/issue-tracker'].issues['42'].labels = ['story'];
    fixture.glab.writeState(state);
    const manual = run(SYNC_SCRIPT, fixture, ['--project-root', fixture.root, '--no-cleanup']);
    expect(manual.status).toBe(0);
    const report = JSON.parse(manual.stdout);
    expect(report.decisions[0].reason).toBe('needs_decision');
    expect(readFileSync(storyPath(fixture), 'utf8')).not.toMatch(/^tracker_status: done$/m);

    state = fixture.glab.readState();
    state.projects['gitlab.example.com/platform/issue-tracker'].issues['42'].labels = [
      'story',
      'dropped',
    ];
    fixture.glab.writeState(state);
    const dropped = run(SYNC_SCRIPT, fixture, ['--project-root', fixture.root, '--no-cleanup']);
    expect(dropped.status).toBe(0);
    expect(JSON.parse(dropped.stdout).planned[0].tracker_status).toBe('dropped');
    expect(readFileSync(storyPath(fixture), 'utf8')).toMatch(/^tracker_status: dropped$/m);
  });

  it('rejects duplicate issue mappings during --adopt-v2 before mirroring', () => {
    const fixture = createTempProject();
    const mapPath = path.join(fixture.root, 'legacy-map.json');
    writeFileSync(mapPath, JSON.stringify({ 1.1: 42, 1.2: 42 }));
    const result = run(SYNC_SCRIPT, fixture, [
      '--project-root',
      fixture.root,
      '--adopt-v2',
      mapPath,
      '--dry-run',
    ]);
    expect(result.status).toBe(2);
    const report = JSON.parse(result.stdout);
    expect(report.adopted).toBe(false);
    expect(report.problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ref: '1.2', reason: 'duplicate_issue_mapping' }),
      ]),
    );
  });
});

describe('Story Sync Content', () => {
  function seedBaseline(fixture, issue, body) {
    const statePath = path.join(fixture.root, '_bmad-output/.bmad-glab/content-state.json');
    mkdirSync(path.dirname(statePath), { recursive: true });
    const state = {
      version: 2,
      issues: {
        'gitlab.example.com/platform/issue-tracker#42': {
          title_sha256: sha256(issue.title),
          remote_sha256: contentHash(issue.title, issue.description),
          local_sha256: contentHash(body.title, body.body),
          updated_at: '2027-01-01T00:00:00Z',
        },
      },
    };
    writeFileSync(statePath, JSON.stringify(state, null, 2));
    return statePath;
  }

  it('detects missing baseline, updates with write-before-reread guard, and reports conflicts', () => {
    const fixture = createTempProject();
    const statePath = path.join(fixture.root, '_bmad-output/.bmad-glab/content-state.json');
    const missing = run(CONTENT_SCRIPT, fixture, [
      '--project-root',
      fixture.root,
      '--state-file',
      statePath,
      '--dry-run',
    ]);
    expect(missing.status).toBe(0);
    expect(JSON.parse(missing.stdout).items[0].reason).toBe('baseline_missing');

    const state = fixture.glab.readState();
    const issue = state.projects['gitlab.example.com/platform/issue-tracker'].issues['42'];
    const body = localBody(fixture);
    seedBaseline(fixture, issue, body);

    const file = storyPath(fixture);
    const changed = readFileSync(file, 'utf8').replace(
      'Demo story.\n',
      'Demo story updated locally.\n',
    );
    writeFileSync(file, changed);
    const check = run(CONTENT_SCRIPT, fixture, [
      '--project-root',
      fixture.root,
      '--state-file',
      statePath,
      '--check',
    ]);
    expect(check.status).toBe(1);
    expect(JSON.parse(check.stdout).items[0].status).toBe('update');
    const writesAfterCheck = fixture.glab.readState().calls.filter((call) => call.method === 'PUT');
    expect(writesAfterCheck).toHaveLength(0);

    const update = run(CONTENT_SCRIPT, fixture, [
      '--project-root',
      fixture.root,
      '--state-file',
      statePath,
    ]);
    expect(update.status, update.stderr || update.stdout).toBe(0);
    expect(JSON.parse(update.stdout).items[0].status).toBe('update');
    const updatedIssue =
      fixture.glab.readState().projects['gitlab.example.com/platform/issue-tracker'].issues['42'];
    expect(updatedIssue.description).toContain('updated locally');

    const remoteRace = fixture.glab.readState();
    remoteRace.race = {
      issue_iid: 42,
      description: 'Remote changed during write.',
    };
    fixture.glab.writeState(remoteRace);
    writeFileSync(
      file,
      readFileSync(file, 'utf8').replace('updated locally.', 'updated locally again.'),
    );
    const race = run(CONTENT_SCRIPT, fixture, [
      '--project-root',
      fixture.root,
      '--state-file',
      statePath,
    ]);
    expect(race.status).toBe(2);
    expect(JSON.parse(race.stdout).error).toBe('remote_changed');
  }, 30000);

  it('isolates accepted external feedback unless explicitly allowed', () => {
    const fixture = createTempProject();
    const statePath = path.join(fixture.root, '_bmad-output/.bmad-glab/content-state.json');
    const state = fixture.glab.readState();
    const issue = state.projects['gitlab.example.com/platform/issue-tracker'].issues['42'];
    const body = localBody(fixture);
    seedBaseline(fixture, issue, body);
    const file = storyPath(fixture);
    writeFileSync(
      file,
      readFileSync(file, 'utf8').replace('hitl: false', 'feedback_accepted: true\nhitl: false'),
    );
    const isolated = run(CONTENT_SCRIPT, fixture, [
      '--project-root',
      fixture.root,
      '--state-file',
      statePath,
      '--dry-run',
    ]);
    expect(isolated.status).toBe(0);
    expect(JSON.parse(isolated.stdout).items[0].reason).toBe('external_feedback_source_isolated');
  });

  it('fails closed before writing when two local tickets share one tracker id', () => {
    const fixture = createTempProject();
    const backlog = path.join(fixture.root, '_bmad-output/backlog');
    mkdirSync(backlog, { recursive: true });
    writeFileSync(
      path.join(backlog, 'story-duplicate.md'),
      '---\ntracker_id: "42"\nremote: "https://gitlab.example.com/platform/issue-tracker/-/issues/42"\ntype: story\ntitle: "Duplicate"\n---\n\n# Duplicate\n',
    );
    const statePath = path.join(fixture.root, '_bmad-output/.bmad-glab/content-state.json');
    const result = run(CONTENT_SCRIPT, fixture, [
      '--project-root',
      fixture.root,
      '--state-file',
      statePath,
      '--dry-run',
    ]);
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout).error).toBe('duplicate_tracker_id');
  });

  it('normalizes GitLab-stripped trailing description newlines across baseline, update and conflicts', () => {
    const fixture = createTempProject();
    const state = fixture.glab.readState();
    const issue = state.projects['gitlab.example.com/platform/issue-tracker'].issues['42'];
    const local = localBody(fixture);
    // Real GitLab 19.7 trims trailing empty lines from issue descriptions.
    issue.title = local.title;
    issue.description = String(local.body).replace(/\r\n?/g, '\n').trimEnd();
    fixture.glab.writeState(state);

    const statePath = path.join(fixture.root, '_bmad-output/.bmad-glab/content-state.json');
    const baseline = run(CONTENT_SCRIPT, fixture, [
      '--project-root',
      fixture.root,
      '--state-file',
      statePath,
    ]);
    expect(baseline.status, baseline.stderr || baseline.stdout).toBe(0);
    expect(JSON.parse(baseline.stdout).items[0].status).toBe('noop');

    const file = storyPath(fixture);
    writeFileSync(file, `${readFileSync(file, 'utf8').trimEnd()}\n\n## Local update\n\n- synced\n`);
    const update = run(CONTENT_SCRIPT, fixture, [
      '--project-root',
      fixture.root,
      '--state-file',
      statePath,
    ]);
    expect(update.status, update.stderr || update.stdout).toBe(0);
    expect(JSON.parse(update.stdout).items[0].status).toBe('update');

    const afterUpdateState = fixture.glab.readState();
    const updatedIssue =
      afterUpdateState.projects['gitlab.example.com/platform/issue-tracker'].issues['42'];
    updatedIssue.description = String(updatedIssue.description).replace(/\r\n?/g, '\n').trimEnd();
    fixture.glab.writeState(afterUpdateState);
    const noop = run(CONTENT_SCRIPT, fixture, [
      '--project-root',
      fixture.root,
      '--state-file',
      statePath,
      '--check',
    ]);
    expect(noop.status, noop.stderr || noop.stdout).toBe(0);
    expect(JSON.parse(noop.stdout).items[0].status).toBe('noop');

    const remoteState = fixture.glab.readState();
    remoteState.projects['gitlab.example.com/platform/issue-tracker'].issues['42'].description +=
      '\n\n- remote edit';
    fixture.glab.writeState(remoteState);
    const conflict = run(CONTENT_SCRIPT, fixture, [
      '--project-root',
      fixture.root,
      '--state-file',
      statePath,
      '--dry-run',
    ]);
    expect(conflict.status, conflict.stderr || conflict.stdout).toBe(0);
    expect(JSON.parse(conflict.stdout).items[0].reason).toBe('remote_edited');
  });

  it('re-baselines legacy version-1 content state after hash normalization changes', () => {
    const fixture = createTempProject();
    const state = fixture.glab.readState();
    const issue = state.projects['gitlab.example.com/platform/issue-tracker'].issues['42'];
    const local = localBody(fixture);
    issue.title = local.title;
    issue.description = String(local.body).replace(/\r\n?/g, '\n').trimEnd();
    fixture.glab.writeState(state);
    const statePath = path.join(fixture.root, '_bmad-output/.bmad-glab/content-state.json');
    mkdirSync(path.dirname(statePath), { recursive: true });
    writeFileSync(
      statePath,
      JSON.stringify({
        version: 1,
        issues: {
          'gitlab.example.com/platform/issue-tracker#42': {
            title_sha256: 'legacy-title-hash',
            remote_sha256: 'legacy-remote-hash',
            local_sha256: 'legacy-local-hash',
            updated_at: '2027-01-01T00:00:00Z',
          },
        },
      }),
    );
    const result = run(CONTENT_SCRIPT, fixture, [
      '--project-root',
      fixture.root,
      '--state-file',
      statePath,
    ]);
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(JSON.parse(result.stdout).items[0].status).toBe('noop');
    expect(JSON.parse(readFileSync(statePath, 'utf8')).version).toBe(2);
  });
});
