import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runHostCompatGate } from '../../scripts/host-compat-gate.mjs';
import { runOpenCodeV2Regression } from '../../scripts/opencode-v2-regression.mjs';
import { runReleaseCheck } from '../../scripts/release-check.mjs';
import { runTicketTraceCheck } from '../../scripts/ticket-trace-check.mjs';
import {
  createRelayServer,
  triggerPipeline,
  validateWebhook,
} from '../../skills/bmad-glab-story-setup-ci/assets/webhook-relay.mjs';
import { createTempProject, REPO_ROOT } from '../fixtures/gitlab-fixture.mjs';

const AUTOPILOT = path.join(REPO_ROOT, 'skills/bmad-glab-autopilot/scripts/autopilot.mjs');

function cleanGlabEnv(fixture) {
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

describe('host, packaging and release checks', () => {
  it('passes the in-process three-host compatibility gate', async () => {
    const report = await runHostCompatGate();
    expect(report.ok).toBe(true);
    expect(report.hosts.codex.status).toBe('passed');
    expect(report.hosts.opencode_v2.registered).toBe(14);
    expect(report.hosts.bmad_module.member_skills).toBe(13);
  });

  it('detects OpenCode v2 and blocks when the binary is absent', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'fake-opencode-'));
    const binary = path.join(dir, 'opencode');
    writeFileSync(binary, '#!/bin/sh\necho "opencode 2.10.0"\n');
    chmodSync(binary, 0o755);
    expect((await runOpenCodeV2Regression({ binary })).status).toBe('passed');
    const missing = await runOpenCodeV2Regression({ binary: path.join(dir, 'missing') });
    expect(missing.status).toBe('blocked');
  });

  it('runs the read-only release check without creating tags or releases', async () => {
    const report = await runReleaseCheck({
      repoRoot: REPO_ROOT,
      targetVersion: '0.1.0',
      runRequiredChecks: false,
      requireClean: false,
    });
    expect(report.ok).toBe(true);
    expect(report.target).toEqual({ version: '0.1.0', tag: 'v0.1.0' });
    expect(report.authorization.tag).toBe('maintainer_explicit');
    expect(report.release_checklist.join(' ')).toContain('不会创建 tag');
  });

  it('keeps the Story 5.1 TEA gate in the required release commands', async () => {
    const commands = [];
    const report = await runReleaseCheck({
      repoRoot: REPO_ROOT,
      targetVersion: '0.1.0',
      runRequiredChecks: true,
      requireClean: false,
      runner: async (command, args) => {
        const rendered = [command, ...args].join(' ');
        commands.push(rendered);
        return { command: rendered, ok: true, exit_code: 0, stdout: '' };
      },
    });
    expect(report.ok).toBe(true);
    const teaGate = commands.find((command) => command.includes('validate-tea-gate.mjs'));
    expect(teaGate).toContain('--story 5.1');
    expect(teaGate).toContain('--run-key story-5.1');
    expect(teaGate).not.toContain('--story 4.3');
    expect(commands).toContain('node scripts/ticket-trace-check.mjs');
  });

  it('fails closed when requirement trace coverage or OKR mapping is dirty', async () => {
    const clean = await runTicketTraceCheck({
      runner: async () => ({
        ok: true,
        exit_code: 0,
        stdout: JSON.stringify({
          folder: 'initiative-demo',
          clean: true,
          declared_ids: ['CAP-1'],
          declared_okrs: ['OKR-1'],
          declared_invariants: ['INV-1'],
          uncovered_ids: [],
          dangling_covers: [],
          covers_drift: [],
          unmapped_okrs: [],
          epics: [
            {
              folder: 'epic-demo',
              clean: true,
              uncovered_ids: [],
              dangling_covers: [],
              covers_drift: [],
              unmapped_okrs: [],
            },
          ],
        }),
      }),
    });
    expect(clean).toMatchObject({ ok: true, status: 'passed', problems: [] });
    const dirty = await runTicketTraceCheck({
      runner: async () => ({
        ok: true,
        exit_code: 0,
        stdout: JSON.stringify({
          folder: 'initiative-demo',
          clean: false,
          uncovered_ids: ['E05-REQ-01'],
          dangling_covers: ['CAP-X'],
          covers_drift: [{ ref: '1.1' }],
          unmapped_okrs: ['OKR-9'],
          epics: [{ folder: 'epic-demo', clean: false, uncovered_ids: ['E01-REQ-01'] }],
        }),
      }),
    });
    expect(dirty).toMatchObject({ ok: false, status: 'failed' });
    expect(dirty.problems).toEqual(
      expect.arrayContaining([
        'trace_not_clean',
        'uncovered_ids_present',
        'dangling_covers_present',
        'covers_drift_present',
        'unmapped_okrs_present',
        'epic_trace_not_clean:epic-demo',
      ]),
    );
  });
});

describe('webhook relay boundary', () => {
  const payload = {
    object_kind: 'issue',
    project: { path_with_namespace: 'platform/issue-tracker' },
    issue: { iid: 42 },
    object_attributes: { action: 'update', id: 'delivery-1' },
  };

  it('validates token, object kind, allowlist and minimal event payload', () => {
    expect(
      validateWebhook({
        headers: { 'x-gitlab-token': 'wrong' },
        payload,
        secret: 'secret',
        allowedProjects: ['platform/issue-tracker'],
      }),
    ).toMatchObject({ ok: false, status: 401 });
    expect(
      validateWebhook({
        headers: { 'x-gitlab-token': 'secret' },
        payload,
        secret: 'secret',
        allowedProjects: ['platform/other'],
      }),
    ).toMatchObject({ ok: false, status: 403 });
    const valid = validateWebhook({
      headers: { 'x-gitlab-token': 'secret' },
      payload,
      secret: 'secret',
      allowedProjects: ['platform/issue-tracker'],
    });
    expect(valid.ok).toBe(true);
    expect(valid.event).toMatchObject({
      kind: 'issue',
      event_project: 'platform/issue-tracker',
      issue_iid: 42,
      action: 'update',
    });
  });

  it('accepts real GitLab issue hooks whose IID lives in object_attributes and note hooks with issue.iid', () => {
    const issueHook = {
      object_kind: 'issue',
      project: { path_with_namespace: 'platform/issue-tracker' },
      object_attributes: { iid: 13, action: 'update', id: 'delivery-issue' },
    };
    const issueResult = validateWebhook({
      headers: { 'x-gitlab-token': 'secret' },
      payload: issueHook,
      secret: 'secret',
      allowedProjects: ['platform/issue-tracker'],
    });
    expect(issueResult).toMatchObject({
      ok: true,
      status: 202,
      event: { kind: 'issue', issue_iid: 13, action: 'update' },
    });

    const noteHook = {
      object_kind: 'note',
      project: { path_with_namespace: 'platform/issue-tracker' },
      issue: { iid: 13 },
      object_attributes: { id: 99, note: 'hello' },
    };
    expect(
      validateWebhook({
        headers: { 'x-gitlab-token': 'secret' },
        payload: noteHook,
        secret: 'secret',
        allowedProjects: ['platform/issue-tracker'],
      }),
    ).toMatchObject({ ok: true, status: 202, event: { kind: 'note', issue_iid: 13 } });
  });

  it('rejects non-positive, fractional, boolean, array and malformed IID values', () => {
    for (const iid of [0, -1, 1.5, true, false, [], ['13'], {}, '0', '-1', '1.5', 'abc', '01']) {
      expect(
        validateWebhook({
          headers: { 'x-gitlab-token': 'secret' },
          payload: {
            object_kind: 'issue',
            project: { path_with_namespace: 'platform/issue-tracker' },
            object_attributes: { iid, action: 'update' },
          },
          secret: 'secret',
          allowedProjects: ['platform/issue-tracker'],
        }),
        `expected IID ${JSON.stringify(iid)} to be rejected`,
      ).toMatchObject({ ok: false, status: 400, reason: 'missing_issue_iid' });
    }
    expect(
      validateWebhook({
        headers: { 'x-gitlab-token': 'secret' },
        payload: {
          object_kind: 'issue',
          project: { path_with_namespace: 'platform/issue-tracker' },
          issue_iid: '13',
          object_attributes: { action: 'update' },
        },
        secret: 'secret',
        allowedProjects: ['platform/issue-tracker'],
      }),
    ).toMatchObject({ ok: true, status: 202, event: { issue_iid: 13 } });
  });

  it('triggers a pipeline with only event variables and serves HTTP webhook requests', async () => {
    const calls = [];
    const fakeFetch = async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        status: 201,
        async json() {
          return { id: 99 };
        },
      };
    };
    const triggered = await triggerPipeline({
      event: {
        kind: 'issue',
        event_project: 'platform/issue-tracker',
        issue_iid: 42,
        action: 'update',
      },
      apiUrl: 'https://gitlab.example.com/api/v4',
      projectId: 'platform/code-repo',
      ref: 'main',
      token: 'trigger-secret',
      fetchImpl: fakeFetch,
    });
    expect(triggered.id).toBe(99);
    const body = calls[0].options.body.toString();
    expect(body).toContain('variables%5BBMAD_GLAB_EVENT_ISSUE_IID%5D=42');
    expect(body).not.toContain('description=');

    const server = createRelayServer({
      secret: 'relay-secret',
      allowedProjects: ['platform/issue-tracker'],
      apiUrl: 'https://gitlab.example.com/api/v4',
      projectId: 'platform/code-repo',
      ref: 'main',
      triggerToken: 'trigger-secret',
      fetchImpl: fakeFetch,
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address();
      const ok = await fetch(`http://127.0.0.1:${port}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-gitlab-token': 'relay-secret' },
        body: JSON.stringify(payload),
      });
      expect(ok.status).toBe(202);
      const rejected = await fetch(`http://127.0.0.1:${port}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-gitlab-token': 'bad' },
        body: JSON.stringify(payload),
      });
      expect(rejected.status).toBe(401);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('Autopilot migration and legacy label controls', () => {
  it('migrates a legacy policy conservatively and keeps auto-merge false', () => {
    const fixture = createTempProject();
    const target = path.join(fixture.root, '_bmad/custom/glab-intake.toml');
    unlinkSync(target);
    writeFileSync(
      path.join(fixture.root, '_bmad/custom/glab-autopilot.toml'),
      'version = 1\nenabled = true\n',
    );
    const dry = spawnSync(
      process.execPath,
      [AUTOPILOT, 'migrate', '--project-root', fixture.root, '--dry-run'],
      { cwd: fixture.root, env: cleanGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(dry.status).toBe(0);
    expect(JSON.parse(dry.stdout).dry_run).toBe(true);
    const confirm = spawnSync(
      process.execPath,
      [AUTOPILOT, 'migrate', '--project-root', fixture.root, '--confirm'],
      { cwd: fixture.root, env: cleanGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(confirm.status, confirm.stderr || confirm.stdout).toBe(0);
    const migrated = readFileSync(target, 'utf8');
    expect(migrated).toContain('version = 2');
    expect(migrated).toContain('auto_merge = false');
    expect(migrated).toContain('mode = "off"');
  });

  it('dry-runs and converts legacy autopilot labels without adding comments when requested', () => {
    const fixture = createTempProject();
    const state = fixture.glab.readState();
    const project = state.projects['gitlab.example.com/platform/issue-tracker'];
    project.labels = { 'autopilot:paused': '#000000', story: '#ffffff' };
    project.issues['42'].labels.push('autopilot:paused');
    fixture.glab.writeState(state);
    const dry = spawnSync(
      process.execPath,
      [AUTOPILOT, 'convert-labels', '--project-root', fixture.root, '--dry-run'],
      { cwd: fixture.root, env: cleanGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(dry.status).toBe(0);
    expect(JSON.parse(dry.stdout).plan.issues).toHaveLength(1);

    const confirm = spawnSync(
      process.execPath,
      [
        AUTOPILOT,
        'convert-labels',
        '--project-root',
        fixture.root,
        '--confirm',
        '--no-comment',
        '--delete-labels',
      ],
      { cwd: fixture.root, env: cleanGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(confirm.status, confirm.stderr || confirm.stdout).toBe(0);
    const after = fixture.glab.readState();
    const issue = after.projects['gitlab.example.com/platform/issue-tracker'].issues['42'];
    expect(issue.labels).not.toContain('autopilot:paused');
    expect(after.projects['gitlab.example.com/platform/issue-tracker'].notes['42']).toHaveLength(0);
    expect(
      after.projects['gitlab.example.com/platform/issue-tracker'].labels['autopilot:paused'],
    ).toBeUndefined();
  });

  it('refuses historical local-only backfill while policy legacy_backfill is closed', () => {
    const fixture = createTempProject();
    const stage = spawnSync(
      process.execPath,
      [AUTOPILOT, 'backfill-legacy-issues', '--project-root', fixture.root, '--dry-run'],
      { cwd: fixture.root, env: cleanGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(stage.status).toBe(2);
    expect(JSON.parse(stage.stdout).error).toBe('legacy_backfill_closed');
  });

  it('writes strict-audit admission metadata when an explicit legacy backfill runs', () => {
    const fixture = createTempProject();
    const storyPath = path.join(
      fixture.root,
      '_bmad-output/initiative-demo/tickets/epic-demo/tickets/story-demo.md',
    );
    writeFileSync(
      storyPath,
      readFileSync(storyPath, 'utf8')
        .replace(/^tracker_id:.*\n/m, '')
        .replace(/^remote:.*\n/m, ''),
    );
    const policyPath = path.join(fixture.root, '_bmad/custom/glab-intake.toml');
    writeFileSync(
      policyPath,
      readFileSync(policyPath, 'utf8').replace(
        'legacy_backfill = "closed"',
        'legacy_backfill = "open"',
      ),
    );
    const backfill = spawnSync(
      process.execPath,
      [
        AUTOPILOT,
        'backfill-legacy-issues',
        '--project-root',
        fixture.root,
        '--policy',
        policyPath,
        '--confirm',
      ],
      { cwd: fixture.root, env: cleanGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(backfill.status, backfill.stderr || backfill.stdout).toBe(0);
    const audit = spawnSync(
      process.execPath,
      [AUTOPILOT, 'audit', '--project-root', fixture.root, '--policy', policyPath, '--strict'],
      { cwd: fixture.root, env: cleanGlabEnv(fixture), encoding: 'utf8' },
    );
    expect(audit.status, audit.stderr || audit.stdout).toBe(0);
    const leaf = readFileSync(storyPath, 'utf8');
    expect(leaf).toContain('origin: "legacy_backfill"');
    expect(leaf).toMatch(/^admitted_from_hash: "sha256:[a-f0-9]{64}"$/m);
  });
});
