import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isActiveLeaseOwner,
  leaseCanBeReleased,
  loadPolicy,
  validatePolicy,
} from '../../skills/bmad-glab-autopilot/scripts/intake-core.mjs';
import { reduceIssue } from '../../skills/bmad-glab-autopilot/scripts/intake-reducer.mjs';
import { addIssue, createTempProject, REPO_ROOT } from '../fixtures/gitlab-fixture.mjs';

const AUTOPILOT = path.join(REPO_ROOT, 'skills/bmad-glab-autopilot/scripts/autopilot.mjs');
const TRIAGE = path.join(REPO_ROOT, 'skills/bmad-glab-autopilot/scripts/triage-pipeline.mjs');
const TEMPLATE = path.join(REPO_ROOT, 'skills/bmad-glab-autopilot/assets/glab-intake.toml');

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

function _modifyPolicy(fixture, transform) {
  const file = path.join(fixture.root, '_bmad/custom/glab-intake.toml');
  writeFileSync(file, transform(readFileSync(file, 'utf8')));
  return file;
}

function validBugProposal() {
  return {
    kind: 'bug',
    title: 'Fix pipeline status display',
    summary: 'Pipeline status displays the wrong state after retries.',
    scope: ['show latest state'],
    non_goals: ['change retry policy'],
    acceptance_criteria: ['retried jobs show the latest state'],
    risks: ['low'],
    dependencies: [],
    duplicate_candidates: [],
    confidence: 0.91,
    rationale: 'The report gives a clear reproducible state error.',
  };
}

describe('Autopilot policy and pure reducer', () => {
  it('validates default safety values and rejects internal labels and overlapping model keys', () => {
    const policy = loadPolicy(TEMPLATE);
    expect(policy.consume.auto_merge).toBe(false);
    expect(policy.intake.external_feedback.enabled).toBe(false);
    expect(validatePolicy(policy, { strict: true }).ok).toBe(true);

    const overlap = structuredClone(policy);
    overlap.intake.external_feedback.enabled = true;
    overlap.intake.triage.mode = 'proposal';
    overlap.models.profiles.feedback.api_key_env = 'TRIAGE_API_KEY';
    const invalid = validatePolicy(overlap, { strict: true });
    expect(invalid.ok).toBe(false);
    expect(invalid.errors).toContain('triage_and_feedback_api_keys_must_be_separate');
  });

  it('reduces typed issues, lease conflicts, blockers, feedback gates and failures', () => {
    const policy = loadPolicy(TEMPLATE);
    const issue = {
      iid: 5,
      state: 'opened',
      labels: ['story', 'backlog'],
      title: 'Story',
      description: 'Body',
    };
    expect(
      reduceIssue({ issue, notes: [], links: [], policy, now: new Date('2027-01-04T12:00:00Z') })
        .action,
    ).toBe('ready');

    const leased = reduceIssue({
      issue,
      notes: [
        {
          id: 1,
          trusted: true,
          body: '<!-- bmad-glab:lease id=abc actor=other expires=2027-01-04T14:00:00Z -->',
          created_at: '2027-01-04T12:00:00Z',
        },
      ],
      links: [],
      policy,
      now: new Date('2027-01-04T12:00:00Z'),
    });
    expect(leased.action).toBe('busy');

    const blocked = reduceIssue({
      issue,
      notes: [],
      links: [{ link_type: 'is_blocked_by', state: 'opened', iid: 9 }],
      policy,
      now: new Date('2027-01-04T12:00:00Z'),
    });
    expect(blocked.action).toBe('blocked');

    const conflict = reduceIssue({
      issue: { ...issue, labels: ['story', 'bug', 'backlog'] },
      notes: [],
      links: [],
      policy,
      now: new Date('2027-01-04T12:00:00Z'),
    });
    expect(conflict).toMatchObject({ action: 'skip', reason: 'type_conflict' });

    const paused = reduceIssue({
      issue,
      notes: [
        {
          id: 2,
          trusted: true,
          body: '/bmad pause',
          created_at: '2027-01-04T12:00:00Z',
        },
      ],
      links: [],
      policy,
      now: new Date('2027-01-04T12:00:00Z'),
    });
    expect(paused.action).toBe('pause');

    const quotedMarker = reduceIssue({
      issue,
      notes: [
        {
          id: 8,
          trusted: true,
          body: 'Quoted example:\n<!-- bmad-glab:lease id=forged actor=other expires=2027-01-04T14:00:00Z -->',
          created_at: '2027-01-04T12:00:00Z',
        },
      ],
      links: [],
      policy,
      now: new Date('2027-01-04T12:00:00Z'),
    });
    expect(quotedMarker.action).toBe('ready');

    const ownLease = [
      {
        id: 9,
        trusted: true,
        body: '<!-- bmad-glab:lease id=run-1 actor=bmad-glab expires=2027-01-04T14:00:00Z -->',
      },
    ];
    expect(isActiveLeaseOwner(ownLease, 'run-1', new Date('2027-01-04T12:00:00Z'))).toBe(true);
    expect(isActiveLeaseOwner(ownLease, 'run-1', new Date('2027-01-04T15:00:00Z'))).toBe(false);
    expect(leaseCanBeReleased(ownLease, 'run-1', new Date('2027-01-04T15:00:00Z'))).toBe(true);
    expect(
      leaseCanBeReleased(
        [
          ...ownLease,
          {
            id: 10,
            trusted: true,
            body: '<!-- bmad-glab:lease id=run-2 actor=other expires=2027-01-04T16:00:00Z -->',
          },
        ],
        'run-1',
        new Date('2027-01-04T15:00:00Z'),
      ),
    ).toBe(false);

    const failed = reduceIssue({
      issue,
      notes: [
        {
          id: 3,
          trusted: true,
          body: '<!-- bmad-glab:failed kind=model_failed attempt=1 message=boom -->',
          created_at: '2027-01-04T11:50:00Z',
        },
      ],
      links: [],
      policy,
      now: new Date('2027-01-04T12:00:00Z'),
    });
    expect(failed).toMatchObject({ action: 'backoff_wait', reason: 'retry_backoff_active' });

    const retried = reduceIssue({
      issue,
      notes: [
        {
          id: 3,
          trusted: true,
          body: '<!-- bmad-glab:failed kind=model_failed attempt=1 message=boom -->',
          created_at: '2027-01-04T11:50:00Z',
        },
        {
          id: 4,
          trusted: true,
          body: '/bmad retry',
          created_at: '2027-01-04T11:55:00Z',
        },
      ],
      links: [],
      policy,
      now: new Date('2027-01-04T12:00:00Z'),
    });
    expect(retried.action).toBe('ready');

    const teaUnavailable = reduceIssue({
      issue,
      notes: [
        {
          id: 5,
          trusted: true,
          body: '<!-- bmad-glab:failed kind=tea_unavailable attempt=1 message=missing -->',
          created_at: '2027-01-04T11:50:00Z',
        },
      ],
      links: [],
      policy,
      now: new Date('2027-01-04T12:00:00Z'),
    });
    expect(teaUnavailable).toMatchObject({
      action: 'blocked',
      reason: 'tea_unavailable_nonretryable',
    });
  });
});

describe('Autopilot plan, audit and schedule', () => {
  it('plans a ready admitted story and audits its live mapping', () => {
    const fixture = createTempProject();
    const plan = spawnSync(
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
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(plan.status, plan.stderr || plan.stdout).toBe(0);
    const report = JSON.parse(plan.stdout);
    expect(report.mode).toBe('ready');
    expect(report.ready).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ issue_iid: 42, ref: '1.1', type: 'story' }),
      ]),
    );

    const audit = spawnSync(
      process.execPath,
      [AUTOPILOT, 'audit', '--project-root', fixture.root, '--strict'],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(audit.status, audit.stderr || audit.stdout).toBe(0);
    expect(JSON.parse(audit.stdout).ok).toBe(true);
  });

  it('pauses outside configured time windows', () => {
    const fixture = createTempProject();
    const plan = spawnSync(
      process.execPath,
      [
        AUTOPILOT,
        'plan',
        '--project-root',
        fixture.root,
        '--policy',
        path.join(fixture.root, '_bmad/custom/glab-intake.toml'),
        '--now',
        '2027-01-04T02:00:00Z',
        '--dry-run',
      ],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(plan.status).toBe(0);
    expect(JSON.parse(plan.stdout).mode).toBe('paused');
  });

  it('does not send an internal needs-human issue to the external feedback model', () => {
    const fixture = createTempProject({
      issueLabels: ['story', 'backlog', 'needs-human'],
    });
    const policyPath = path.join(fixture.root, '_bmad/custom/glab-intake.toml');
    writeFileSync(
      policyPath,
      readFileSync(policyPath, 'utf8').replace(
        '[intake.external_feedback]\nenabled = false',
        '[intake.external_feedback]\nenabled = true',
      ),
    );
    const plan = spawnSync(
      process.execPath,
      [
        AUTOPILOT,
        'plan',
        '--project-root',
        fixture.root,
        '--policy',
        policyPath,
        '--now',
        '2027-01-04T12:00:00Z',
        '--dry-run',
      ],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(plan.status, plan.stderr || plan.stdout).toBe(0);
    const report = JSON.parse(plan.stdout);
    expect(report.feedback_candidates).toEqual([]);
    expect(report.actions.find((entry) => entry.issue_iid === 42)).toMatchObject({
      issue_iid: 42,
      action: 'needs_human',
      reason: 'human_gate_label',
    });
  });

  it('caps selected consumption by max_daily_runs derived from trusted lease markers', () => {
    const fixture = createTempProject();
    const policyPath = path.join(fixture.root, '_bmad/custom/glab-intake.toml');
    writeFileSync(
      policyPath,
      readFileSync(policyPath, 'utf8').replace('max_daily_runs = 20', 'max_daily_runs = 1'),
    );
    const state = fixture.glab.readState();
    addIssue(state, 'platform/issue-tracker', {
      iid: 43,
      title: 'Ready issue after a closed run',
      description: '## Requirements\n\n- Ready.\n\n## Verification\n\nVerify: test.',
      labels: ['story', 'backlog'],
    });
    state.projects['gitlab.example.com/platform/issue-tracker'].issues['42'].state = 'closed';
    state.projects['gitlab.example.com/platform/issue-tracker'].notes['42'] = [
      {
        id: 20,
        body: '<!-- bmad-glab:lease id=recent-run actor=bmad-glab expires=2027-01-04T14:00:00Z -->',
        author: { id: 1, username: 'maintainer' },
        created_at: '2027-01-04T11:00:00Z',
      },
    ];
    fixture.glab.writeState(state);
    const plan = spawnSync(
      process.execPath,
      [
        AUTOPILOT,
        'plan',
        '--project-root',
        fixture.root,
        '--policy',
        policyPath,
        '--now',
        '2027-01-04T12:00:00Z',
        '--dry-run',
      ],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(plan.status, plan.stderr || plan.stdout).toBe(0);
    const report = JSON.parse(plan.stdout);
    expect(report.daily_runs).toBe(1);
    expect(report.selected).toEqual([]);
    expect(report.ready.some((entry) => entry.issue_iid === 43)).toBe(true);
  });

  it('scopes plan selection to an explicitly requested issue before applying max_parallel', () => {
    const fixture = createTempProject();
    for (const iid of [43, 44, 45]) {
      addIssue(fixture.state, 'platform/issue-tracker', {
        iid,
        title: `Scoped issue ${iid}`,
        description: '## Requirements\n\n- Ready.\n\n## Verification\n\nVerify: test.',
        labels: ['story', 'backlog'],
      });
    }
    fixture.glab.writeState(fixture.state);
    const policyPath = path.join(fixture.root, '_bmad/custom/glab-intake.toml');
    writeFileSync(
      policyPath,
      readFileSync(policyPath, 'utf8').replace('max_parallel = 3', 'max_parallel = 1'),
    );
    const plan = spawnSync(
      process.execPath,
      [
        AUTOPILOT,
        'plan',
        '--project-root',
        fixture.root,
        '--policy',
        policyPath,
        '--issue',
        '45',
        '--now',
        '2027-01-04T12:00:00Z',
        '--dry-run',
      ],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(plan.status, plan.stderr || plan.stdout).toBe(0);
    const report = JSON.parse(plan.stdout);
    expect(report.selected).toHaveLength(1);
    expect(report.selected[0].issue_iid).toBe(45);
  });

  it('uses the explicit triage model_profile before the role fallback', () => {
    const fixture = createTempProject();
    const state = fixture.glab.readState();
    addIssue(state, 'platform/issue-tracker', {
      iid: 46,
      title: 'Untyped report',
      description: 'Needs classification.',
      labels: ['backlog'],
    });
    fixture.glab.writeState(state);
    const policyPath = path.join(fixture.root, '_bmad/custom/glab-intake.toml');
    const template = readFileSync(policyPath, 'utf8');
    const customized =
      template.replace(
        '[intake.triage]\nmode = "proposal"\nmodel_profile = "triage"',
        '[intake.triage]\nmode = "proposal"\nmodel_profile = "alt_triage"',
      ) +
      '\n[models.profiles.alt_triage]\nprovider = "deepseek"\nmodel = "deepseek-flash"\nbase_url = "https://api.deepseek.com/"\napi_key_env = "ALT_TRIAGE_API_KEY"\nwire_api = "responses"\n';
    writeFileSync(policyPath, customized);
    const plan = spawnSync(
      process.execPath,
      [
        AUTOPILOT,
        'plan',
        '--project-root',
        fixture.root,
        '--policy',
        policyPath,
        '--now',
        '2027-01-04T12:00:00Z',
        '--dry-run',
      ],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(plan.status, plan.stderr || plan.stdout).toBe(0);
    const candidate = JSON.parse(plan.stdout).triage_candidates.find(
      (item) => item.issue_iid === 46,
    );
    expect(candidate.model_profile.name).toBe('alt_triage');
  });

  it('fails strict audit when an internal autopilot label remains', () => {
    const fixture = createTempProject();
    const state = fixture.glab.readState();
    state.projects['gitlab.example.com/platform/issue-tracker'].issues['42'].labels.push(
      'autopilot:paused',
    );
    fixture.glab.writeState(state);
    const audit = spawnSync(
      process.execPath,
      [AUTOPILOT, 'audit', '--project-root', fixture.root, '--strict'],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(audit.status).toBe(2);
    expect(JSON.parse(audit.stdout).errors[0].code).toBe('internal_autopilot_label_present');
  });

  it('audits configured type-label aliases through the same policy mapping', () => {
    const fixture = createTempProject({ issueLabels: ['type:story', 'backlog'] });
    const audit = spawnSync(
      process.execPath,
      [AUTOPILOT, 'audit', '--project-root', fixture.root, '--strict'],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(audit.status, audit.stderr || audit.stdout).toBe(0);
    expect(JSON.parse(audit.stdout).ok).toBe(true);
  });

  it('keeps observe mode read-only for trusted mutating commands', () => {
    const fixture = createTempProject();
    const policyPath = path.join(fixture.root, '_bmad/custom/glab-intake.toml');
    writeFileSync(
      policyPath,
      readFileSync(policyPath, 'utf8').replace(
        '[intake]\nmode = "auto"',
        '[intake]\nmode = "observe"',
      ),
    );
    const state = fixture.glab.readState();
    state.projects['gitlab.example.com/platform/issue-tracker'].notes['42'].push({
      id: 30,
      body: '/bmad drop',
      author: { id: 1, username: 'maintainer' },
      created_at: '2027-01-01T02:00:00Z',
    });
    fixture.glab.writeState(state);
    const result = spawnSync(
      process.execPath,
      [
        AUTOPILOT,
        'handle',
        '--project-root',
        fixture.root,
        '--policy',
        policyPath,
        '--issue',
        '42',
      ],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      action: 'would_drop',
      dry_run: true,
    });
    expect(
      fixture.glab.readState().projects['gitlab.example.com/platform/issue-tracker'].issues['42']
        .state,
    ).toBe('opened');
  });
});

describe('isolated model triage and explicit admission', () => {
  it('collects untrusted envelope, validates isolated proposal, writes note, and admits only after /bmad admit', () => {
    const fixture = createTempProject({ issueLabels: ['story', 'backlog'] });
    addIssue(fixture.state, 'platform/issue-tracker', {
      iid: 43,
      title: 'Pipeline status is wrong after retry',
      description: 'The retried job shows the old state.',
      labels: ['backlog'],
      author: { id: 1, username: 'maintainer' },
    });
    fixture.glab.writeState(fixture.state);
    const out = mkdtempSync(path.join(tmpdir(), 'bmad-triage-'));
    const planPath = path.join(out, 'plan.json');
    const mockPath = path.join(out, 'mock.json');
    const proposalPath = path.join(out, 'triage.json');
    writeFileSync(mockPath, JSON.stringify(validBugProposal()));

    const plan = spawnSync(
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
        '--output',
        planPath,
        '--dry-run',
      ],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(plan.status, plan.stderr || plan.stdout).toBe(0);
    const planJson = JSON.parse(readFileSync(planPath, 'utf8'));
    expect(planJson.triage_candidates).toHaveLength(1);

    const blocked = spawnSync(
      process.execPath,
      [
        TRIAGE,
        'analyze',
        '--input',
        planPath,
        '--output',
        proposalPath,
        '--mock-response',
        mockPath,
      ],
      {
        cwd: fixture.root,
        env: { ...cleanEnv(), GITLAB_TOKEN: 'leak-token' },
        encoding: 'utf8',
      },
    );
    expect(blocked.status).toBe(2);
    expect(JSON.parse(blocked.stdout).error).toBe('isolation_failed');

    const analyze = spawnSync(
      process.execPath,
      [
        TRIAGE,
        'analyze',
        '--input',
        planPath,
        '--output',
        proposalPath,
        '--mock-response',
        mockPath,
      ],
      { cwd: fixture.root, env: cleanEnv(), encoding: 'utf8' },
    );
    expect(analyze.status, analyze.stderr || analyze.stdout).toBe(0);
    expect(JSON.parse(readFileSync(proposalPath, 'utf8')).proposals[0].proposal.kind).toBe('bug');

    const writeback = spawnSync(
      process.execPath,
      [
        TRIAGE,
        'writeback',
        '--project-root',
        fixture.root,
        '--policy',
        path.join(fixture.root, '_bmad/custom/glab-intake.toml'),
        '--input',
        proposalPath,
      ],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(writeback.status, writeback.stderr || writeback.stdout).toBe(0);
    const notes =
      fixture.glab.readState().projects['gitlab.example.com/platform/issue-tracker'].notes['43'];
    expect(notes.some((note) => note.body.includes('bmad-glab:triage-proposal'))).toBe(true);

    const handleBefore = spawnSync(
      process.execPath,
      [
        AUTOPILOT,
        'handle',
        '--project-root',
        fixture.root,
        '--policy',
        path.join(fixture.root, '_bmad/custom/glab-intake.toml'),
        '--issue',
        '43',
        '--dry-run',
      ],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(handleBefore.status).toBe(0);
    expect(JSON.parse(handleBefore.stdout).action).toBe('triage_waiting_admission');

    const state = fixture.glab.readState();
    state.projects['gitlab.example.com/platform/issue-tracker'].notes['43'].push({
      id: 100,
      body: '/bmad admit',
      author: { id: 1, username: 'maintainer' },
      created_at: '2027-01-01T02:00:00Z',
    });
    fixture.glab.writeState(state);
    const dry = spawnSync(
      process.execPath,
      [
        AUTOPILOT,
        'handle',
        '--project-root',
        fixture.root,
        '--policy',
        path.join(fixture.root, '_bmad/custom/glab-intake.toml'),
        '--issue',
        '43',
        '--dry-run',
      ],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(dry.status, dry.stderr || dry.stdout).toBe(0);
    expect(JSON.parse(dry.stdout).action).toBe('would_admit_triage');

    const admit = spawnSync(
      process.execPath,
      [
        AUTOPILOT,
        'handle',
        '--project-root',
        fixture.root,
        '--policy',
        path.join(fixture.root, '_bmad/custom/glab-intake.toml'),
        '--issue',
        '43',
      ],
      { cwd: fixture.root, env: safeGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(admit.status, admit.stderr || admit.stdout).toBe(0);
    const admitted = JSON.parse(admit.stdout);
    expect(admitted.action).toBe('admitted');
    expect(admitted.type).toBe('bug');
    const issue =
      fixture.glab.readState().projects['gitlab.example.com/platform/issue-tracker'].issues['43'];
    expect(issue.labels).toEqual(expect.arrayContaining(['bug', 'backlog']));
    expect(issue.labels).not.toContain('autopilot:proposed');
  }, 30000);
});
