import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTempProject, git, REPO_ROOT } from '../fixtures/gitlab-fixture.mjs';

const OPEN_MR = path.join(REPO_ROOT, 'skills/bmad-glab-story-open-mr/scripts/open-mr.mjs');
const COMMIT_SYNC = path.join(REPO_ROOT, 'skills/bmad-glab-story-sync/assets/commit-sync.sh');

function teaRoot() {
  const root = mkdtempSync(path.join(tmpdir(), 'bmad-tea-runner-'));
  mkdirSync(path.join(root, 'bmod-tea'), { recursive: true });
  writeFileSync(path.join(root, 'bmod-tea/bmod.toml'), '[bmod]\nversion = "4.10.3"\n');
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
  for (const directory of ['test-design', 'automate', 'test-review']) {
    const dir = path.join(root, '_bmad-output/test-artifacts', directory);
    mkdirSync(dir, { recursive: true });
    const body =
      directory === 'test-design'
        ? '---\nworkflowStatus: completed\n---\n\n# Test Design\n'
        : directory === 'test-review'
          ? '# Test Review\n\n## Executive Summary\n\n**Recommendation**: Approve\n\n## Decision\n\n**Recommendation**: Approve\n'
          : '# automate\n';
    writeFileSync(path.join(dir, `${directory}-${runKey}.md`), body);
  }
}

function configureRunnerRewrite(root, bare, rewrittenUrl, safeUrl) {
  for (const key of [`url.${bare}.insteadOf`, `url.${bare}.pushInsteadOf`]) {
    spawnSync('git', ['config', '--local', '--unset-all', key], { cwd: root });
  }
  git(root, 'config', '--local', `url.${bare}.insteadOf`, safeUrl);
  git(root, 'config', '--local', `url.${bare}.pushInsteadOf`, safeUrl);
  const extConf = path.join(root, '.git', 'runner-ext.conf');
  writeFileSync(
    extConf,
    [
      '[http]',
      '\textraHeader = Job-Token: runner-job-token',
      '[url "https://gitlab-ci-token:runner-job-token@127.0.0.1:9/platform/blocked.git"]',
      `\tinsteadOf = ${rewrittenUrl}`,
      '',
    ].join('\n'),
  );
  git(root, 'config', '--local', 'include.path', extConf);
}

describe('GitLab Runner injected URL rewrite and job-token header', () => {
  it('open-mr uses oauth2 userinfo and clears extraHeader for CI PAT push', () => {
    const fixture = createTempProject({ crossProject: true });
    configureRunnerRewrite(
      fixture.root,
      fixture.bare,
      'https://gitlab.example.com/platform/code-repo.git',
      'https://oauth2@gitlab.example.com/platform/code-repo.git',
    );
    git(fixture.root, 'checkout', '-b', 'story/1.1-demo');
    writeTeaGate(fixture.root, git(fixture.root, 'rev-parse', 'HEAD'));
    const result = spawnSync(
      process.execPath,
      [OPEN_MR, '--project-root', fixture.root, '--ticket', '1.1', '--tea-root', teaRoot()],
      {
        cwd: fixture.root,
        env: {
          ...fixture.glab.env,
          BMAD_GITLAB_ISSUE_TOKEN: 'issue-token',
          BMAD_GITLAB_CODE_TOKEN: 'code-token',
          GITLAB_CI: 'true',
          CI_SERVER_URL: 'https://gitlab.example.com',
        },
        encoding: 'utf8',
      },
    );
    expect(result.status, result.stderr || result.stdout).toBe(0);
  });

  it('commit-sync pushes with BMAD_GLAB_SYNC_TOKEN without runner URL rewrite', () => {
    const fixture = createTempProject();
    configureRunnerRewrite(
      fixture.root,
      fixture.bare,
      'https://gitlab.example.com/platform/issue-tracker.git',
      'https://oauth2@gitlab.example.com/platform/issue-tracker.git',
    );
    const ticket = path.join(
      fixture.root,
      '_bmad-output/initiative-demo/tickets/epic-demo/tickets/story-demo.md',
    );
    writeFileSync(ticket, `${readFileSync(ticket, 'utf8')}\n- sync change\n`);
    const reportDir = mkdtempSync(path.join(tmpdir(), 'bmad-sync-report-'));
    const reportFile = path.join(reportDir, 'sync.json');
    writeFileSync(
      reportFile,
      JSON.stringify({ ok: true, changed_files: [path.relative(fixture.root, ticket)] }),
    );
    const result = spawnSync('bash', [COMMIT_SYNC, fixture.root, reportFile], {
      cwd: fixture.root,
      env: {
        ...process.env,
        PATH: process.env.PATH,
        BMAD_GLAB_SYNC_TOKEN: 'sync-token',
        CI_SERVER_HOST: 'gitlab.example.com',
        CI_SERVER_URL: 'https://gitlab.example.com',
        CI_PROJECT_PATH: 'platform/issue-tracker',
        CI_COMMIT_BRANCH: 'main',
      },
      encoding: 'utf8',
    });
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(`${result.stdout}${result.stderr}`).not.toContain('sync-token');
    expect(git(fixture.root, 'rev-parse', 'HEAD')).toBe(
      git(fixture.bare, 'rev-parse', 'refs/heads/main'),
    );
  });

  it('clears Runner extraHeader and credential helper on real HTTP auth requests', async () => {
    const fixture = createTempProject();
    const extConf = path.join(fixture.root, '.git', 'runner-ext.conf');
    writeFileSync(extConf, '[http]\n\textraHeader = Job-Token: runner-job-token\n');
    const helperMarker = path.join(fixture.root, 'credential-helper-called');
    const helper = path.join(fixture.root, 'credential-helper.sh');
    writeFileSync(helper, `#!/bin/sh\nprintf 'called\\n' >> '${helperMarker}'\nexit 0\n`, {
      mode: 0o700,
    });
    chmodSync(helper, 0o700);
    git(fixture.root, 'config', '--local', 'include.path', extConf);
    git(fixture.root, 'config', '--local', 'credential.helper', helper);

    const requests = [];
    const server = createServer((request, response) => {
      requests.push({ url: request.url, headers: request.headers });
      response.writeHead(401, { 'www-authenticate': 'Basic realm="bmad-test"' });
      response.end('denied');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    try {
      const ticket = path.join(
        fixture.root,
        '_bmad-output/initiative-demo/tickets/epic-demo/tickets/story-demo.md',
      );
      writeFileSync(ticket, `${readFileSync(ticket, 'utf8')}\n- http probe\n`);
      const reportDir = mkdtempSync(path.join(tmpdir(), 'bmad-http-sync-report-'));
      const reportFile = path.join(reportDir, 'sync.json');
      writeFileSync(
        reportFile,
        JSON.stringify({ ok: true, changed_files: [path.relative(fixture.root, ticket)] }),
      );
      const child = spawn('bash', [COMMIT_SYNC, fixture.root, reportFile], {
        cwd: fixture.root,
        env: {
          ...process.env,
          PATH: process.env.PATH,
          BMAD_GLAB_SYNC_TOKEN: 'sync-token',
          CI_SERVER_HOST: `127.0.0.1:${port}`,
          CI_SERVER_URL: `http://127.0.0.1:${port}`,
          CI_PROJECT_PATH: 'platform/issue-tracker',
          CI_COMMIT_BRANCH: 'main',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      const status = await new Promise((resolve) => child.once('close', resolve));
      expect(status).not.toBe(0);
      expect(`${stdout}${stderr}`).not.toContain('sync-token');
      expect(requests.length).toBeGreaterThan(0);
      expect(requests.every((request) => request.headers['job-token'] === undefined)).toBe(true);
      const credentials = requests
        .map((request) => request.headers.authorization)
        .filter(Boolean)
        .map((header) => Buffer.from(header.replace(/^Basic\s+/i, ''), 'base64').toString());
      expect(credentials).toContain('oauth2:sync-token');
      expect(existsSync(helperMarker)).toBe(false);
    } finally {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
