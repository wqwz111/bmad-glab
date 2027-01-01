import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertIsolatedAnalysisEnv } from '../../skills/bmad-glab-feedback-intake/scripts/feedback-analysis.mjs';
import {
  proposalHash,
  sourceHash,
} from '../../skills/bmad-glab-feedback-intake/scripts/feedback-core.mjs';
import { renderProposalComment } from '../../skills/bmad-glab-feedback-intake/scripts/feedback-proposal.mjs';
import { addIssue, createTempProject, REPO_ROOT } from '../fixtures/gitlab-fixture.mjs';

const PIPELINE = path.join(
  REPO_ROOT,
  'skills/bmad-glab-feedback-intake/scripts/feedback-pipeline.mjs',
);
const ACCEPT = path.join(
  REPO_ROOT,
  'skills/bmad-glab-feedback-intake/scripts/feedback-acceptance.mjs',
);

function safeGlabEnv(fixture) {
  const env = {
    ...fixture.glab.env,
    BMAD_GITLAB_ISSUE_TOKEN: 'issue-token',
    BMAD_GITLAB_CODE_TOKEN: 'code-token',
  };
  for (const key of [
    'DEEPSEEK_API_KEY',
    'TRIAGE_API_KEY',
    'EXTERNAL_FEEDBACK_API_KEY',
    'OPENAI_API_KEY',
    'GITLAB_TOKEN',
    'GLAB_TOKEN',
  ]) {
    delete env[key];
  }
  return env;
}

function cleanEnv() {
  return {
    PATH: process.env.PATH || '',
    HOME: process.env.HOME || tmpdir(),
    TMPDIR: process.env.TMPDIR || tmpdir(),
    LANG: 'C.UTF-8',
  };
}

function proposal() {
  return {
    kind: 'bug',
    title: 'Fix pipeline status after retry',
    summary: 'The retried pipeline displays a stale status.',
    scope: ['show the latest retried job state'],
    non_goals: ['change retry scheduling'],
    acceptance_criteria: ['the latest retried job state is shown'],
    risks: ['low'],
    dependencies: [],
    duplicate_candidates: [],
    confidence: 0.92,
    rationale: 'The report includes a direct reproduction.',
  };
}

function setupFeedbackFixture() {
  const fixture = createTempProject({
    issueLabels: ['story', 'backlog'],
  });
  addIssue(fixture.state, 'platform/issue-tracker', {
    iid: 43,
    title: '[Bug] Pipeline status is stale after retry',
    description:
      '## 复现步骤\n\nRetry a failed job.\n\n## 预期行为\n\nLatest state.\n\n## 实际行为\n\nOld state.\n\n## 环境 / 版本\n\nGitLab.\n\n## 日志 / 堆栈\n\nNone.\n\n## 严重程度提示\n\nFunctional.',
    labels: ['feedback:new'],
    author: { id: 3, username: 'reporter' },
  });
  fixture.glab.writeState(fixture.state);
  const policyPath = path.join(fixture.root, '_bmad/custom/glab-intake.toml');
  writeFileSync(
    policyPath,
    readFileSync(policyPath, 'utf8').replace(
      '[intake.external_feedback]\nenabled = false',
      '[intake.external_feedback]\nenabled = true',
    ),
  );
  return { fixture, policyPath };
}

describe('external feedback pipeline and explicit acceptance', () => {
  it('rejects arbitrary custom model API keys in isolated analysis and writeback contexts', () => {
    expect(() =>
      assertIsolatedAnalysisEnv(
        { PATH: '/usr/bin', CUSTOM_API_KEY: 'custom-secret' },
        'EXTERNAL_FEEDBACK_API_KEY',
      ),
    ).toThrow(/not isolated/);
    expect(() =>
      assertIsolatedAnalysisEnv(
        { PATH: '/usr/bin', BMAD_RELAY_SECRET: 'relay-secret' },
        'EXTERNAL_FEEDBACK_API_KEY',
      ),
    ).toThrow(/not isolated/);
  });

  it('collects, isolates model analysis, validates proposal, and writes back without accepting', () => {
    const { fixture, policyPath } = setupFeedbackFixture();
    const work = mkdtempSync(path.join(tmpdir(), 'bmad-feedback-'));
    const collectPath = path.join(work, 'collect.json');
    const mockPath = path.join(work, 'mock.json');
    const proposalsPath = path.join(work, 'proposals.json');
    writeFileSync(mockPath, JSON.stringify(proposal()));

    const collect = spawnSync(
      process.execPath,
      [
        PIPELINE,
        'collect',
        '--project-root',
        fixture.root,
        '--policy',
        policyPath,
        '--output',
        collectPath,
      ],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(collect.status, collect.stderr || collect.stdout).toBe(0);
    const collected = JSON.parse(readFileSync(collectPath, 'utf8'));
    expect(collected.candidates).toHaveLength(1);
    expect(collected.candidates[0].issue_iid).toBe(43);
    expect(collected.candidates[0].author_role).toBe('reporter');

    const blocked = spawnSync(
      process.execPath,
      [
        PIPELINE,
        'analyze',
        '--input',
        collectPath,
        '--output',
        proposalsPath,
        '--mock-response',
        mockPath,
      ],
      { cwd: fixture.root, env: { ...cleanEnv(), GITLAB_TOKEN: 'secret' }, encoding: 'utf8' },
    );
    expect(blocked.status).toBe(2);
    expect(JSON.parse(blocked.stdout).error).toBe('isolation_failed');

    const analyze = spawnSync(
      process.execPath,
      [
        PIPELINE,
        'analyze',
        '--input',
        collectPath,
        '--output',
        proposalsPath,
        '--mock-response',
        mockPath,
      ],
      { cwd: fixture.root, env: cleanEnv(), encoding: 'utf8' },
    );
    expect(analyze.status, analyze.stderr || analyze.stdout).toBe(0);
    expect(JSON.parse(readFileSync(proposalsPath, 'utf8')).proposals[0].proposal.kind).toBe('bug');

    const writeback = spawnSync(
      process.execPath,
      [PIPELINE, 'writeback', '--project-root', fixture.root, '--input', proposalsPath],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(writeback.status, writeback.stderr || writeback.stdout).toBe(0);
    const issue =
      fixture.glab.readState().projects['gitlab.example.com/platform/issue-tracker'].issues['43'];
    expect(issue.labels).toContain('feedback:proposed');
    expect(issue.labels).not.toContain('feedback:new');
    expect(issue.labels).not.toContain('bug');
    const note = fixture.glab
      .readState()
      .projects['gitlab.example.com/platform/issue-tracker'].notes['43'].at(-1);
    expect(note.body).toContain('bmad-glab:feedback-proposal');
  });

  it('requires a fresh maintainer command and transactionally materializes one backlog ticket', () => {
    const { fixture, policyPath } = setupFeedbackFixture();
    const work = mkdtempSync(path.join(tmpdir(), 'bmad-feedback-accept-'));
    const collectPath = path.join(work, 'collect.json');
    const mockPath = path.join(work, 'mock.json');
    const proposalsPath = path.join(work, 'proposals.json');
    writeFileSync(mockPath, JSON.stringify(proposal()));
    spawnSync(
      process.execPath,
      [
        PIPELINE,
        'collect',
        '--project-root',
        fixture.root,
        '--policy',
        policyPath,
        '--output',
        collectPath,
      ],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    spawnSync(
      process.execPath,
      [
        PIPELINE,
        'analyze',
        '--input',
        collectPath,
        '--output',
        proposalsPath,
        '--mock-response',
        mockPath,
      ],
      { cwd: fixture.root, env: cleanEnv(), encoding: 'utf8' },
    );
    spawnSync(
      process.execPath,
      [PIPELINE, 'writeback', '--project-root', fixture.root, '--input', proposalsPath],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    const state = fixture.glab.readState();
    state.projects['gitlab.example.com/platform/issue-tracker'].notes['43'].push({
      id: 100,
      body: '/bmad accept-feedback bug',
      author: { id: 3, username: 'reporter' },
      created_at: '2027-01-01T03:00:00Z',
    });
    fixture.glab.writeState(state);
    const untrusted = spawnSync(
      process.execPath,
      [ACCEPT, 'accept', '--project-root', fixture.root, '--issue', '43', '--type', 'bug'],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(untrusted.status).toBe(2);
    expect(JSON.parse(untrusted.stdout).error).toBe('acceptance_untrusted');

    const trustedState = fixture.glab.readState();
    trustedState.projects['gitlab.example.com/platform/issue-tracker'].notes['43'].push({
      id: 101,
      body: '/bmad accept-feedback bug',
      author: { id: 1, username: 'maintainer' },
      created_at: '2027-01-01T04:00:00Z',
    });
    fixture.glab.writeState(trustedState);
    const dry = spawnSync(
      process.execPath,
      [
        ACCEPT,
        'accept',
        '--project-root',
        fixture.root,
        '--issue',
        '43',
        '--type',
        'bug',
        '--dry-run',
      ],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(dry.status, dry.stderr || dry.stdout).toBe(0);
    expect(JSON.parse(dry.stdout).dry_run).toBe(true);

    const accepted = spawnSync(
      process.execPath,
      [ACCEPT, 'accept', '--project-root', fixture.root, '--issue', '43', '--type', 'bug'],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(accepted.status, accepted.stderr || accepted.stdout).toBe(0);
    const report = JSON.parse(accepted.stdout);
    expect(report.local_file).toBe('_bmad-output/backlog/bug-issue-43.md');
    const local = readFileSync(path.join(fixture.root, report.local_file), 'utf8');
    expect(local).toContain('feedback_accepted: true');
    expect(local).toContain('tracker_id: "43"');
    const issue =
      fixture.glab.readState().projects['gitlab.example.com/platform/issue-tracker'].issues['43'];
    expect(issue.labels).toEqual(expect.arrayContaining(['bug', 'backlog']));
    expect(issue.labels.some((label) => label.startsWith('feedback:'))).toBe(false);
    const notes =
      fixture.glab.readState().projects['gitlab.example.com/platform/issue-tracker'].notes['43'];
    expect(notes.at(-1).body).toContain('bmad-glab-feedback:accepted');

    const duplicate = spawnSync(
      process.execPath,
      [ACCEPT, 'accept', '--project-root', fixture.root, '--issue', '43', '--type', 'bug'],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(duplicate.status).toBe(2);
    expect(JSON.parse(duplicate.stdout).error).toBe('duplicate_tracker_id');
  });

  it('materializes an explicit epic acceptance with syncable remote and status fields', () => {
    const { fixture } = setupFeedbackFixture();
    const state = fixture.glab.readState();
    const project = state.projects['gitlab.example.com/platform/issue-tracker'];
    const issue = project.issues['43'];
    const source = sourceHash(issue.title, issue.description);
    const rendered = renderProposalComment(proposal(), {
      source_hash: source,
      model_profile: 'feedback',
    });
    expect(rendered.hash).toBe(
      proposalHash(proposal(), { source_hash: source, model_profile: 'feedback' }),
    );
    project.notes['43'] = [
      {
        id: 1,
        body: rendered.body,
        author: { id: 1, username: 'maintainer' },
        created_at: '2027-01-01T02:00:00Z',
      },
      {
        id: 2,
        body: '/bmad accept-feedback bug',
        author: { id: 1, username: 'maintainer' },
        created_at: '2027-01-01T03:00:00Z',
      },
    ];
    fixture.glab.writeState(state);
    const accepted = spawnSync(
      process.execPath,
      [
        ACCEPT,
        'accept',
        '--project-root',
        fixture.root,
        '--issue',
        '43',
        '--type',
        'bug',
        '--epic',
        'epic-demo',
      ],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(accepted.status, accepted.stderr || accepted.stdout).toBe(0);
    const report = JSON.parse(accepted.stdout);
    expect(report.local_file).toBe(
      '_bmad-output/initiative-demo/tickets/epic-demo/tickets/bug-issue-43.md',
    );
    const leaf = readFileSync(path.join(fixture.root, report.local_file), 'utf8');
    expect(leaf).toContain(
      'remote: "https://gitlab.example.com/platform/issue-tracker/-/issues/43"',
    );
    expect(leaf).toContain('tracker_status: "backlog"');
  }, 30000);
});
