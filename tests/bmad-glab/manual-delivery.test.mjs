import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTempProject, git, REPO_ROOT } from '../fixtures/gitlab-fixture.mjs';

const SCRIPTS = {
  admission: path.join(REPO_ROOT, 'skills/bmad-glab-story-build/scripts/admission-guard.mjs'),
  feedback: path.join(REPO_ROOT, 'skills/bmad-glab-story-build/scripts/feedback-guard.mjs'),
  handoff: path.join(REPO_ROOT, 'skills/bmad-glab-story-build/scripts/story-handoff.mjs'),
  openMr: path.join(REPO_ROOT, 'skills/bmad-glab-story-open-mr/scripts/open-mr.mjs'),
  mrCheck: path.join(REPO_ROOT, 'skills/bmad-glab-story-mr-check/scripts/mr-check.mjs'),
  context: path.join(REPO_ROOT, 'skills/bmad-glab-story-context/scripts/resolve-repo.mjs'),
};

function teaRoot() {
  const root = mkdtempSync(path.join(tmpdir(), 'bmad-tea-manual-'));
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

function writeTeaGate(root, sha) {
  const runKey = 'story-1.1';
  const trace = path.join(root, '_bmad-output/test-artifacts/trace');
  mkdirSync(trace, { recursive: true });
  const summary = {
    schema_version: '0.3.0',
    collection_status: 'COLLECTED',
    gate_status: 'PASS',
    gate_basis: 'priority_thresholds',
    source_sha: sha,
    runKey,
    target: { type: 'story', id: '1.1' },
    blockers: [],
    gate_criteria: { p0_status: 'MET', p1_status: 'MET', overall_status: 'MET' },
  };
  const decision = {
    schema_version: '0.1.0',
    collection_status: 'COLLECTED',
    gate_status: 'PASS',
    gate_basis: 'priority_thresholds',
    source_sha: sha,
    runKey,
    target: { type: 'story', id: '1.1' },
    blockers: [],
    p0_status: 'MET',
    p1_status: 'MET',
    overall_status: 'MET',
    gate_policy: { p0_required: 100, p1_target: 90, p1_minimum: 80, overall_minimum: 80 },
    critical_open: 0,
  };
  writeFileSync(path.join(trace, `e2e-trace-summary-${runKey}.json`), JSON.stringify(summary));
  writeFileSync(path.join(trace, `gate-decision-${runKey}.json`), JSON.stringify(decision));
  writeFileSync(
    path.join(trace, `traceability-matrix-${runKey}.md`),
    `---\nrunKey: "${runKey}"\ntargetId: "1.1"\n---\n\n# Trace\n\n${sha}\n${runKey}\n\n## Gate Decision: PASS\n`,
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

function run(script, fixture, args, extraEnv = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: fixture.root,
    env: {
      ...fixture.glab.env,
      BMAD_GITLAB_ISSUE_TOKEN: 'issue-token',
      BMAD_GITLAB_CODE_TOKEN: 'code-token',
      ...extraEnv,
    },
    encoding: 'utf8',
  });
}

describe('Story Build guards and handoff', () => {
  it('resolves the live tracker IID for story closing references', () => {
    const fixture = createTempProject();
    git(fixture.root, 'checkout', '-b', 'story/1.1-demo');
    const result = run(SCRIPTS.context, fixture, ['--project-root', fixture.root]);
    expect(result.status, result.stderr || result.stdout).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.ticket).toMatchObject({ ref: '1.1', tracker_id: '42' });
    expect(report.closing_reference).toEqual({ issue_iid: '42', text: 'Closes #42' });
  });

  it('admits a live mapped issue and blocks remote mismatch or closed issues', () => {
    const fixture = createTempProject();
    const ok = run(SCRIPTS.admission, fixture, ['--project-root', fixture.root, '--ticket', '1.1']);
    expect(ok.status, ok.stderr || ok.stdout).toBe(0);
    expect(JSON.parse(ok.stdout).ticket.tracker_id).toBe('42');

    const next = fixture.glab.readState();
    next.projects['gitlab.example.com/platform/issue-tracker'].issues['42'].state = 'closed';
    fixture.glab.writeState(next);
    const closed = run(SCRIPTS.admission, fixture, [
      '--project-root',
      fixture.root,
      '--ticket',
      '1.1',
    ]);
    expect(closed.status).toBe(2);
    expect(JSON.parse(closed.stdout).error).toBe('admission_issue_closed');
  });

  it('blocks duplicate tracker ids across initiative and backlog tickets', () => {
    const fixture = createTempProject();
    const backlog = path.join(fixture.root, '_bmad-output/backlog');
    mkdirSync(backlog, { recursive: true });
    writeFileSync(
      path.join(backlog, 'story-duplicate.md'),
      '---\ntracker_id: "42"\nremote: "https://gitlab.example.com/platform/issue-tracker/-/issues/42"\ntype: story\ntitle: "Duplicate"\n---\n\n# Duplicate\n',
    );
    const result = run(SCRIPTS.admission, fixture, [
      '--project-root',
      fixture.root,
      '--ticket',
      '1.1',
    ]);
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout).error).toBe('admission_duplicate_tracker');
  });

  it('requires the live issue type alias to match the local ticket type', () => {
    const fixture = createTempProject({ issueLabels: ['type:bug', 'backlog'] });
    const result = run(SCRIPTS.admission, fixture, [
      '--project-root',
      fixture.root,
      '--ticket',
      '1.1',
    ]);
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout).error).toBe('admission_type_mismatch');
  });

  it('blocks unaccepted external feedback and only accepts a maintainer marker', () => {
    const fixture = createTempProject({
      issueLabels: ['feedback:new'],
      issueDescription: '## 问题\n\nHelp.\n',
    });
    const issueState = fixture.glab.readState();
    const issue = issueState.projects['gitlab.example.com/platform/issue-tracker'].issues['42'];
    issue.author = { id: 3, username: 'reporter' };
    issueState.projects['gitlab.example.com/platform/issue-tracker'].notes['42'] = [
      {
        id: 1,
        body: '<!-- bmad-glab-feedback:accepted -->',
        author: { id: 3, username: 'reporter' },
        created_at: '2027-01-01T00:00:00Z',
      },
    ];
    fixture.glab.writeState(issueState);
    const blocked = run(SCRIPTS.feedback, fixture, [
      '--project-root',
      fixture.root,
      '--issue',
      '42',
    ]);
    expect(blocked.status).toBe(2);
    expect(JSON.parse(blocked.stdout).error).toBe('feedback_unaccepted');

    const trusted = fixture.glab.readState();
    trusted.projects['gitlab.example.com/platform/issue-tracker'].notes['42'].push({
      id: 2,
      body: '<!-- bmad-glab-feedback:accepted -->',
      author: { id: 1, username: 'maintainer' },
      created_at: '2027-01-01T01:00:00Z',
    });
    fixture.glab.writeState(trusted);
    const accepted = run(SCRIPTS.feedback, fixture, [
      '--project-root',
      fixture.root,
      '--issue',
      '42',
    ]);
    expect(accepted.status).toBe(0);
    expect(JSON.parse(accepted.stdout).accepted).toBe(true);
  });

  it('reports real Git side effects and explicit caller actions without durable markers', () => {
    const fixture = createTempProject();
    const result = run(SCRIPTS.handoff, fixture, [
      '--project-root',
      fixture.root,
      '--ticket',
      '1.1',
      '--worktree',
      fixture.root,
      '--ownership',
      'caller',
      '--stop-after',
      'build',
      '--executed',
      'sync,claim,worktree,tea_design,build',
    ]);
    expect(result.status).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.ownership).toBe('caller');
    expect(report.stop_after).toBe('build');
    expect(report.caller_actions).toEqual(['tea_review', 'push', 'open_mr']);
    expect(report.branch).toBe('main');
  });
});

describe('Story Open MR and MR Check', () => {
  it('pushes, creates one idempotent MR with closing reference, and moves issue to review', () => {
    const fixture = createTempProject();
    const tea = teaRoot();
    const pushOptionsLog = path.join(fixture.bare, 'push-options.log');
    const hookPath = path.join(fixture.bare, 'hooks/pre-receive');
    writeFileSync(
      hookPath,
      [
        '#!/bin/sh',
        `printf "%s" "$GIT_PUSH_OPTION_0" > ${JSON.stringify(pushOptionsLog)}`,
        'exit 0',
        '',
      ].join('\n'),
    );
    chmodSync(hookPath, 0o755);
    git(fixture.root, 'checkout', '-b', 'story/1.1-demo');
    const sha = git(fixture.root, 'rev-parse', 'HEAD');
    writeTeaGate(fixture.root, sha);
    const args = ['--project-root', fixture.root, '--ticket', '1.1', '--tea-root', tea];
    const first = run(SCRIPTS.openMr, fixture, args);
    expect(first.status, first.stderr || first.stdout).toBe(0);
    const firstReport = JSON.parse(first.stdout);
    expect(firstReport.mr.iid).toBe(1);
    expect(readFileSync(pushOptionsLog, 'utf8')).toBe('ci.skip');
    const issue =
      fixture.glab.readState().projects['gitlab.example.com/platform/issue-tracker'].issues['42'];
    expect(issue.labels).toContain('review');
    expect(issue.labels).not.toContain('backlog');
    const mr =
      fixture.glab.readState().projects['gitlab.example.com/platform/issue-tracker'].merge_requests[
        '1'
      ];
    expect(mr.description).toContain('Closes #42');

    const second = run(SCRIPTS.openMr, fixture, args);
    expect(second.status).toBe(0);
    expect(JSON.parse(second.stdout).mr.iid).toBe(1);
    expect(
      Object.keys(
        fixture.glab.readState().projects['gitlab.example.com/platform/issue-tracker']
          .merge_requests,
      ),
    ).toHaveLength(1);
  });

  it('retries MR creation when GitLab briefly cannot see the just-pushed source branch', () => {
    const fixture = createTempProject();
    const tea = teaRoot();
    git(fixture.root, 'checkout', '-b', 'story/1.1-demo');
    writeTeaGate(fixture.root, git(fixture.root, 'rev-parse', 'HEAD'));
    const wrapperDir = mkdtempSync(path.join(tmpdir(), 'glab-race-'));
    const marker = path.join(wrapperDir, 'failed-once');
    const wrapper = path.join(wrapperDir, 'glab');
    writeFileSync(
      wrapper,
      [
        '#!/bin/sh',
        'case "$*" in',
        '  *api*POST*merge_requests*)',
        `    if [ ! -f '${marker}' ]; then`,
        `      : > '${marker}'`,
        "      echo 'glab: map[message:map[source_branch:[does not exist]]]' >&2",
        '      exit 1',
        '    fi',
        '    ;;',
        'esac',
        `exec '${path.join(fixture.glab.bin, 'glab')}' "$@"`,
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    chmodSync(wrapper, 0o755);
    const result = run(
      SCRIPTS.openMr,
      fixture,
      ['--project-root', fixture.root, '--ticket', '1.1', '--tea-root', tea],
      { PATH: `${wrapperDir}${path.delimiter}${fixture.glab.env.PATH}` },
    );
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(JSON.parse(result.stdout).mr.iid).toBe(1);
    expect(readFileSync(marker, 'utf8')).toBe('');
  });

  it('uses a cross-project closing reference on the same host', () => {
    const fixture = createTempProject({ crossProject: true });
    const tea = teaRoot();
    git(fixture.root, 'checkout', '-b', 'story/1.1-demo');
    writeTeaGate(fixture.root, git(fixture.root, 'rev-parse', 'HEAD'));
    const result = run(
      SCRIPTS.openMr,
      fixture,
      ['--project-root', fixture.root, '--ticket', '1.1', '--tea-root', tea],
      { GITLAB_CI: 'true' },
    );
    expect(result.status, result.stderr || result.stdout).toBe(0);
    const mr =
      fixture.glab.readState().projects['gitlab.example.com/platform/code-repo'].merge_requests[
        '1'
      ];
    expect(mr.description).toContain('Closes platform/issue-tracker#42');
  });

  it('refuses to update an explicitly supplied MR whose source branch does not match', () => {
    const fixture = createTempProject();
    const tea = teaRoot();
    git(fixture.root, 'checkout', '-b', 'story/1.1-demo');
    writeTeaGate(fixture.root, git(fixture.root, 'rev-parse', 'HEAD'));
    const state = fixture.glab.readState();
    const project = state.projects['gitlab.example.com/platform/issue-tracker'];
    project.merge_requests['9'] = {
      id: 9,
      iid: 9,
      state: 'opened',
      source_branch: 'feature/other',
      target_branch: 'main',
      source_project_id: project.id,
      target_project_id: project.id,
      sha: git(fixture.root, 'rev-parse', 'HEAD'),
      description: 'Closes #42',
      labels: [],
      draft: false,
    };
    fixture.glab.writeState(state);
    const result = run(SCRIPTS.openMr, fixture, [
      '--project-root',
      fixture.root,
      '--ticket',
      '1.1',
      '--tea-root',
      tea,
      '--mr',
      '9',
    ]);
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout).error).toBe('mr_source_branch_mismatch');
  });

  it('refuses an issue remote whose IID differs from tracker_id', () => {
    const fixture = createTempProject();
    const storyPath = path.join(
      fixture.root,
      '_bmad-output/initiative-demo/tickets/epic-demo/tickets/story-demo.md',
    );
    writeFileSync(storyPath, readFileSync(storyPath, 'utf8').replace('/issues/42"', '/issues/99"'));
    git(fixture.root, 'checkout', '-b', 'story/1.1-demo');
    writeTeaGate(fixture.root, git(fixture.root, 'rev-parse', 'HEAD'));
    const result = run(SCRIPTS.openMr, fixture, [
      '--project-root',
      fixture.root,
      '--ticket',
      '1.1',
      '--tea-root',
      teaRoot(),
    ]);
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout).error).toBe('admission_remote_mismatch');
  });

  it('derives the MR from the branch and distinguishes no-checks from green', () => {
    const fixture = createTempProject();
    const tea = teaRoot();
    git(fixture.root, 'checkout', '-b', 'story/1.1-demo');
    writeTeaGate(fixture.root, git(fixture.root, 'rev-parse', 'HEAD'));
    const opened = run(SCRIPTS.openMr, fixture, [
      '--project-root',
      fixture.root,
      '--ticket',
      '1.1',
      '--tea-root',
      tea,
    ]);
    expect(opened.status).toBe(0);
    const noChecks = run(SCRIPTS.mrCheck, fixture, ['--project-root', fixture.root]);
    expect(noChecks.status).toBe(0);
    expect(JSON.parse(noChecks.stdout).state).toBe('no-checks');

    const state = fixture.glab.readState();
    const project = state.projects['gitlab.example.com/platform/issue-tracker'];
    const mr = project.merge_requests['1'];
    mr.head_pipeline = { id: 77, status: 'success' };
    project.pipelines['77'] = { id: 77, sha: mr.sha, status: 'success' };
    project.pipeline_jobs['77'] = [{ id: 1, name: 'test', status: 'success' }];
    fixture.glab.writeState(state);
    const green = run(SCRIPTS.mrCheck, fixture, ['--project-root', fixture.root]);
    expect(green.status).toBe(0);
    expect(JSON.parse(green.stdout).state).toBe('green');
  });
});
