import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../fixtures/gitlab-fixture.mjs';

const SCRIPT = path.join(REPO_ROOT, 'scripts/online/gitlab-smoke.mjs');
const SCRIPT_URL = pathToFileURL(SCRIPT).href;

describe('online GitLab smoke contract', () => {
  it('is explicitly env-gated and never runs by default', () => {
    const source = readFileSync(SCRIPT, 'utf8');
    expect(source).toContain('BMAD_ONLINE_GITLAB');
    expect(source).toContain('BMAD_ONLINE_GITLAB_TOKEN_FILE');
    const result = spawnSync(process.execPath, [SCRIPT], {
      cwd: REPO_ROOT,
      env: { PATH: process.env.PATH, HOME: process.env.HOME },
      encoding: 'utf8',
      timeout: 10_000,
    });
    expect(result.status, result.stderr).toBe(2);
    const report = JSON.parse(result.stdout);
    expect(report.status).toBe('disabled');
    expect(report.ok).toBe(false);
    expect(JSON.stringify(report)).not.toMatch(/glpat-|Authorization|Bearer/i);
  });

  it('validates host, secure token file and token file permissions before any network call', async () => {
    const module = await import(SCRIPT_URL);
    expect(module.parseOnlineConfig({})).toMatchObject({ ok: true, enabled: false });
    expect(module.parseOnlineConfig({ BMAD_ONLINE_GITLAB: '1' })).toMatchObject({
      ok: false,
      enabled: true,
      error: 'config_invalid',
    });
    const dir = mkdtempSync(path.join(tmpdir(), 'bmad-online-config-'));
    try {
      const file = path.join(dir, 'root-token.txt');
      writeFileSync(file, 'glpat-test-value-1234567890\n', { mode: 0o600 });
      chmodSync(file, 0o600);
      expect(
        module.parseOnlineConfig({
          BMAD_ONLINE_GITLAB: '1',
          GITLAB_HOST: 'gitlab.example.test',
          BMAD_ONLINE_GITLAB_TOKEN_FILE: file,
        }),
      ).toMatchObject({ ok: true, enabled: true, host: 'gitlab.example.test' });
      expect(
        module.parseOnlineConfig({
          GITLAB_HOST: 'gitlab.example.test',
          BMAD_ONLINE_GITLAB_TOKEN_FILE: file,
        }),
      ).toMatchObject({ ok: true, enabled: false });
      const disabled = spawnSync(process.execPath, [SCRIPT], {
        cwd: REPO_ROOT,
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          GITLAB_HOST: 'gitlab.example.test',
          BMAD_ONLINE_GITLAB_TOKEN_FILE: file,
        },
        encoding: 'utf8',
        timeout: 10_000,
      });
      expect(disabled.status).toBe(2);
      expect(JSON.parse(disabled.stdout).status).toBe('disabled');
      chmodSync(file, 0o644);
      expect(
        module.parseOnlineConfig({
          BMAD_ONLINE_GITLAB: '1',
          GITLAB_HOST: 'gitlab.example.test',
          BMAD_ONLINE_GITLAB_TOKEN_FILE: file,
        }),
      ).toMatchObject({ ok: false, enabled: true, error: 'token_file_insecure' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('recursively redacts token values and authorization forms from reports', async () => {
    const { redactOnlineReport } = await import(SCRIPT_URL);
    const redacted = redactOnlineReport(
      {
        host: 'gitlab.example.test',
        issueToken: 'glpat-abcdefghijklmnopqrstuvwxyz',
        nested: {
          authorization: 'Bearer abcdefghijklmnop',
          note: 'value=super-secret-value and glpat-abcdefghijklmnopqrstuvwxyz',
        },
      },
      ['super-secret-value'],
    );
    const serialized = JSON.stringify(redacted);
    expect(serialized).not.toContain('glpat-abcdefghijklmnopqrstuvwxyz');
    expect(serialized).not.toContain('abcdefghijklmnop');
    expect(serialized).not.toContain('super-secret-value');
    expect(serialized).toContain('gitlab.example.test');
  });

  it('fails closed for authorization and merge-SHA guard status checks', async () => {
    const { isAuthorizationDenial, isShaMismatchRejection } = await import(SCRIPT_URL);
    expect(isAuthorizationDenial(401)).toBe(true);
    expect(isAuthorizationDenial(403)).toBe(true);
    expect(isAuthorizationDenial(404)).toBe(true);
    expect(isAuthorizationDenial(0)).toBe(false);
    expect(isAuthorizationDenial(500)).toBe(false);
    expect(isShaMismatchRejection(409)).toBe(true);
    expect(isShaMismatchRejection(0)).toBe(false);
    expect(isShaMismatchRejection(500)).toBe(false);
    expect(isShaMismatchRejection(403)).toBe(false);
  });

  it('isolates git credential helpers and temp credential files', async () => {
    const { runGit, withPrivateTempFiles } = await import(SCRIPT_URL);
    const dir = mkdtempSync(path.join(tmpdir(), 'bmad-online-git-'));
    const fakeBin = path.join(dir, 'bin');
    const ctx = { tempDir: dir };
    try {
      mkdirSync(fakeBin, { recursive: true });
      const fakeGit = path.join(fakeBin, 'git');
      writeFileSync(
        fakeGit,
        [
          '#!/usr/bin/env node',
          'process.stdout.write(JSON.stringify({args:process.argv.slice(2),env:{GIT_CONFIG_GLOBAL:process.env.GIT_CONFIG_GLOBAL,GIT_CONFIG_NOSYSTEM:process.env.GIT_CONFIG_NOSYSTEM,GIT_TERMINAL_PROMPT:process.env.GIT_TERMINAL_PROMPT,ASKPASS:process.env.GIT_ASKPASS,tokenPresent:Boolean(process.env.BMAD_GLAB_GIT_PASSWORD)}}));',
          '',
        ].join('\n'),
        { mode: 0o700 },
      );
      chmodSync(fakeGit, 0o700);
      const previousPath = process.env.PATH;
      process.env.PATH = `${fakeBin}${path.delimiter}${previousPath}`;
      try {
        const capturedResult = await runGit(ctx, ['push', 'origin', 'main'], {
          token: 'fake-git-token-value',
        });
        const captured = JSON.parse(capturedResult.stdout);
        expect(captured.args.slice(0, 2)).toEqual(['-c', 'credential.helper=']);
        expect(captured.args.slice(2)).toEqual(['push', 'origin', 'main']);
        expect(captured.env.GIT_TERMINAL_PROMPT).toBe('0');
        expect(captured.env.GIT_CONFIG_NOSYSTEM).toBe('1');
        expect(captured.env.GIT_CONFIG_GLOBAL).toBe(
          process.platform === 'win32' ? 'NUL' : '/dev/null',
        );
        expect(captured.env.tokenPresent).toBe(true);
        expect(existsSync(captured.env.ASKPASS)).toBe(true);
      } finally {
        process.env.PATH = previousPath;
      }

      const successFile = path.join(dir, 'success-secret.txt');
      let observedMode = null;
      await withPrivateTempFiles(
        ctx,
        [{ path: successFile, content: 'temporary-secret-value' }],
        async () => {
          observedMode = statSync(successFile).mode & 0o777;
        },
      );
      expect(observedMode).toBe(0o600);
      expect(existsSync(successFile)).toBe(false);

      const failureFile = path.join(dir, 'failure-secret.txt');
      await expect(
        withPrivateTempFiles(
          ctx,
          [{ path: failureFile, content: 'temporary-secret-value' }],
          async () => {
            throw new Error('simulated upload failure');
          },
        ),
      ).rejects.toThrow('simulated upload failure');
      expect(existsSync(failureFile)).toBe(false);

      const partialFile = path.join(dir, 'partial-secret.txt');
      await expect(
        withPrivateTempFiles(
          ctx,
          [
            { path: partialFile, content: 'temporary-secret-value' },
            { path: path.join(path.dirname(dir), 'outside-secret.txt'), content: 'not-written' },
          ],
          async () => {},
        ),
      ).rejects.toThrow('temporary secret file must be inside tempDir');
      expect(existsSync(partialFile)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('uses the target project default branch and distinguishes limitations from failure', async () => {
    const { resolveDefaultBranch, summarizeReportStatus } = await import(SCRIPT_URL);
    expect(resolveDefaultBranch({ default_branch: 'trunk' })).toBe('trunk');
    expect(resolveDefaultBranch({})).toBe('main');
    expect(summarizeReportStatus({ checks: [{ status: 'passed' }], limitations: [] })).toEqual({
      ok: true,
      status: 'passed',
    });
    expect(
      summarizeReportStatus({
        checks: [{ status: 'passed' }, { status: 'not_verified' }],
        limitations: [{ reason: 'real_model_call_failed' }],
      }),
    ).toEqual({ ok: true, status: 'passed_with_limitations' });
    expect(summarizeReportStatus({ checks: [{ status: 'failed' }], limitations: [] })).toEqual({
      ok: false,
      status: 'failed',
    });
    expect(summarizeReportStatus({ checks: [], limitations: [] })).toEqual({
      ok: false,
      status: 'failed',
    });
    expect(summarizeReportStatus({})).toEqual({ ok: false, status: 'failed' });
  });

  it('builds Colab subprocess code without shell expansion and propagates exit codes', async () => {
    const { buildColabExecCode } = await import(SCRIPT_URL);
    const code = buildColabExecCode('for i in 1 2; do echo COLAB_MARKER; done; exit 7');
    const result = spawnSync('python3', ['-c', code], {
      encoding: 'utf8',
      timeout: 10_000,
    });
    expect(result.status).toBe(7);
    expect(result.stdout.match(/COLAB_MARKER/g)?.length).toBe(2);
  });

  it('builds variable-presence probes that never echo variable values', async () => {
    const { renderPresenceProbe } = await import(SCRIPT_URL);
    const command = renderPresenceProbe('SMOKE_PROBE_VAR', 'PROBE_PRESENT');
    const unset = spawnSync('sh', ['-c', command], {
      env: { PATH: process.env.PATH },
      encoding: 'utf8',
    });
    expect(unset.stdout.trim()).toBe('PROBE_PRESENT=no');
    const empty = spawnSync('sh', ['-c', command], {
      env: { PATH: process.env.PATH, SMOKE_PROBE_VAR: '' },
      encoding: 'utf8',
    });
    expect(empty.stdout.trim()).toBe('PROBE_PRESENT=no');
    const present = spawnSync('sh', ['-c', command], {
      env: { PATH: process.env.PATH, SMOKE_PROBE_VAR: 'secret-value-must-not-appear' },
      encoding: 'utf8',
    });
    expect(present.stdout.trim()).toBe('PROBE_PRESENT=yes');
    expect(present.stdout).not.toContain('secret-value-must-not-appear');
  });

  it('extracts GitLab job output markers without matching echoed shell commands', async () => {
    const { jobOutputValue } = await import(SCRIPT_URL);
    const log = [
      `\x1b[32;1m2027-01-02T01:05:27.927068Z 01O $ if [ -n "\${SMOKE_PROTECTED_VAR:-}" ]; then echo "UNPROTECTED_BRANCH_PROTECTED_VAR_PRESENT=yes"; else echo "UNPROTECTED_BRANCH_PROTECTED_VAR_PRESENT=no"; fi\x1b[0;m`,
      '2027-01-02T01:05:27.927068Z 01O UNPROTECTED_BRANCH_PROTECTED_VAR_PRESENT=no',
      '\x1b[32;1m2027-01-02T01:07:37.000000Z 01O $ if git push origin HEAD; then echo "CI_JOB_TOKEN_PUSH=accepted"; else echo "CI_JOB_TOKEN_PUSH=rejected"; fi\x1b[0;m',
      '2027-01-02T01:07:37.912505Z 01O CI_JOB_TOKEN_PUSH=rejected',
      '2027-01-02T01:07:25.283262Z 01O SMOKE_PUSH_TOKEN_LEN=53',
    ].join('\n');
    expect(jobOutputValue(log, 'UNPROTECTED_BRANCH_PROTECTED_VAR_PRESENT')).toBe('no');
    expect(jobOutputValue(log, 'CI_JOB_TOKEN_PUSH')).toBe('rejected');
    expect(jobOutputValue(log, 'SMOKE_PUSH_TOKEN_LEN')).toBe('53');
    expect(jobOutputValue(log, 'MISSING_MARKER')).toBeNull();
  });

  it('classifies unsupported blocking links and selects terminal webhook pipelines fail-closed', async () => {
    const { isUnsupportedBlockingLinkResponse, selectLatestWebhookPipeline } = await import(
      SCRIPT_URL
    );
    expect(
      isUnsupportedBlockingLinkResponse({
        status: 400,
        body: { error: 'link_type does not have a valid value' },
      }),
    ).toBe(true);
    expect(isUnsupportedBlockingLinkResponse({ status: 400, message: 'glab: HTTP 400' })).toBe(
      false,
    );
    expect(
      isUnsupportedBlockingLinkResponse({
        status: 403,
        body: { error: 'link_type does not have a valid value' },
      }),
    ).toBe(false);
    expect(
      selectLatestWebhookPipeline(
        [
          { id: 10, source: 'trigger', status: 'failed' },
          { id: 9, source: 'trigger', status: 'success' },
          { id: 11, source: 'push', status: 'success' },
        ],
        9,
      ),
    ).toMatchObject({ id: 10, status: 'failed' });
  });

  it('cleans the outer workspace when an online run fails preflight', async () => {
    const { runOnlineSmoke } = await import(SCRIPT_URL);
    const dir = mkdtempSync(path.join(tmpdir(), 'bmad-online-cleanup-'));
    const runsDir = path.join(dir, 'runs');
    const binDir = path.join(dir, 'bin');
    const tokenFile = path.join(dir, 'root-token.txt');
    mkdirSync(runsDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    writeFileSync(tokenFile, 'glpat-test-value-1234567890\n', { mode: 0o600 });
    chmodSync(tokenFile, 0o600);
    const fakeGlab = path.join(binDir, 'glab');
    writeFileSync(
      fakeGlab,
      [
        '#!/usr/bin/env node',
        "const args = process.argv.slice(2).join(' ');",
        "if (args.includes('--version')) { console.log('glab 1.141.0'); process.exit(0); }",
        "if (args.includes('/version')) { console.log(JSON.stringify({version:'19.7.0',revision:'test',plan:'free'})); process.exit(0); }",
        "if (args.includes('/user')) { console.log(JSON.stringify({})); process.exit(0); }",
        "console.error('unexpected glab call: ' + args); process.exit(1);",
        '',
      ].join('\n'),
      { mode: 0o700 },
    );
    chmodSync(fakeGlab, 0o700);
    const previousPath = process.env.PATH;
    process.env.PATH = `${binDir}${path.delimiter}${previousPath}`;
    try {
      const report = await runOnlineSmoke({
        ok: true,
        enabled: true,
        host: 'gitlab.example.test',
        tokenFile,
        prefix: 'bmad-online-cleanup',
        workdirBase: runsDir,
        colabSession: '',
        colabBin: '/missing/colab',
        googleCredentials: '',
        skipModel: true,
        skipWebhook: true,
      });
      expect(report.ok).toBe(false);
      expect(report.status).toBe('failed');
      expect(report.temp_workspace_removed).toBe(true);
      expect(report.workdir).toBeNull();
      expect(report.resources.cleanup.local_temp_workspace).toBe('removed');
      expect(report.checks.find((item) => item.name === 'preflight').status).toBe('failed');
      expect(readdirSync(runsDir)).toEqual([]);
    } finally {
      process.env.PATH = previousPath;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('kills child process groups on timeout', async () => {
    const { runCommand } = await import(SCRIPT_URL);
    const dir = mkdtempSync(path.join(tmpdir(), 'bmad-online-timeout-'));
    const pidFile = path.join(dir, 'child.pid');
    try {
      const result = await runCommand('sh', ['-c', `sleep 30 & echo $! > '${pidFile}'; wait`], {
        cwd: dir,
        timeoutMs: 500,
      });
      expect(result.status).toBe(124);
      const pid = Number(readFileSync(pidFile, 'utf8').trim());
      expect(pid).toBeGreaterThan(0);
      await new Promise((resolve) => setTimeout(resolve, 200));
      let alive = true;
      try {
        process.kill(pid, 0);
      } catch {
        alive = false;
      }
      expect(alive).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed instead of downgrading developer user setup errors to limitations', async () => {
    const { runOnlineSmoke } = await import(SCRIPT_URL);
    const dir = mkdtempSync(path.join(tmpdir(), 'bmad-online-dev-fail-'));
    const runsDir = path.join(dir, 'runs');
    const binDir = path.join(dir, 'bin');
    const tokenFile = path.join(dir, 'root-token.txt');
    mkdirSync(runsDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    writeFileSync(tokenFile, 'glpat-test-value-1234567890\n', { mode: 0o600 });
    chmodSync(tokenFile, 0o600);
    const fakeGlab = path.join(binDir, 'glab');
    writeFileSync(
      fakeGlab,
      [
        '#!/usr/bin/env node',
        "const fs = require('node:fs');",
        'const args = process.argv.slice(2);',
        "if (args.includes('--version')) { console.log('glab 1.141.0'); process.exit(0); }",
        "let body = {}; try { const raw = fs.readFileSync(0, 'utf8'); if (raw.trim()) body = JSON.parse(raw); } catch {}",
        "const endpoint = args.find((arg) => arg.startsWith('/')) || '';",
        'const out = (value) => { process.stdout.write(JSON.stringify(value)); };',
        "if (endpoint === '/version') { out({ version: '19.7.0', plan: 'free' }); process.exit(0); }",
        "if (endpoint === '/user') { out({ username: 'root', is_admin: true }); process.exit(0); }",
        "if (endpoint === '/groups') { const path = body.path || 'group'; const full = path === 'planning' ? 'bmad-online-test/planning' : path === 'delivery' ? 'bmad-online-test/delivery' : 'bmad-online-test'; out({ id: path === 'planning' ? 102 : path === 'delivery' ? 103 : 101, full_path: full, web_url: 'https://gitlab.example.test/groups/' + full }); process.exit(0); }",
        "if (endpoint === '/projects') { const issue = body.path === 'issues'; out({ id: issue ? 25 : 26, path_with_namespace: issue ? 'bmad-online-test/planning/issues' : 'bmad-online-test/delivery/code', web_url: issue ? 'https://gitlab.example.test/bmad-online-test/planning/issues' : 'https://gitlab.example.test/bmad-online-test/delivery/code', default_branch: 'main' }); process.exit(0); }",
        "if (endpoint.endsWith('/labels')) { out({ id: 1, name: body.name || 'label' }); process.exit(0); }",
        "if (endpoint.endsWith('/members')) { out({ id: 1 }); process.exit(0); }",
        "if (endpoint.endsWith('/access_tokens')) { out({ id: 7, name: 'fake', token: 'glpat-fake-' + Math.random().toString(36).slice(2), scopes: body.scopes || [], access_level: body.access_level || 40, expires_at: body.expires_at || '2027-01-09' }); process.exit(0); }",
        "if (endpoint === '/users') { process.stderr.write('glab: HTTP 500\\n'); process.exit(1); }",
        "process.stderr.write('unexpected glab call: ' + args.join(' ') + '\\n'); process.exit(1);",
        '',
      ].join('\n'),
      { mode: 0o700 },
    );
    chmodSync(fakeGlab, 0o700);
    const previousPath = process.env.PATH;
    process.env.PATH = `${binDir}${path.delimiter}${previousPath}`;
    try {
      const report = await runOnlineSmoke({
        ok: true,
        enabled: true,
        host: 'gitlab.example.test',
        tokenFile,
        prefix: 'bmad-online-dev-fail',
        workdirBase: runsDir,
        colabSession: '',
        colabBin: '/missing/colab',
        googleCredentials: '',
        skipModel: true,
        skipWebhook: true,
      });
      expect(report.ok).toBe(false);
      expect(report.status).toBe('failed');
      expect(report.checks.find((item) => item.name === 'developer-user')?.status).toBe('failed');
      expect(
        report.checks.find((item) => item.name === 'developer_user_setup_failed')?.status,
      ).toBe('failed');
      expect(report.limitations.some((item) => item.name === 'developer-user')).toBe(false);
      expect(report.temp_workspace_removed).toBe(true);
    } finally {
      process.env.PATH = previousPath;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps canonical check statuses and fails closed on unexpected status values', async () => {
    const { recordCheck, recordLimitation, summarizeReportStatus } = await import(SCRIPT_URL);
    const report = { checks: [], limitations: [] };
    recordCheck(report, 'runner-sample', 'passed', {
      status: 'online',
      runner_status: 'online',
    });
    recordLimitation(report, 'limited-sample', 'environment_limit', {
      status: 'success',
      detail: 'kept',
    });
    expect(report.checks[0]).toMatchObject({
      name: 'runner-sample',
      status: 'passed',
      runner_status: 'online',
    });
    expect(report.limitations[0]).toMatchObject({
      name: 'limited-sample',
      reason: 'environment_limit',
      detail: 'kept',
    });
    expect(report.checks[1]).toMatchObject({
      name: 'limited-sample',
      status: 'not_verified',
      reason: 'environment_limit',
      detail: 'kept',
    });
    expect(summarizeReportStatus({ checks: [{ status: 'success' }], limitations: [] })).toEqual({
      ok: false,
      status: 'failed',
    });
  });

  it('publishes an opt-in npm entry point and documents the real-online boundary', () => {
    const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
    expect(pkg.scripts['test:online']).toBe('node scripts/online/gitlab-smoke.mjs');
    const readme = readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
    const testing = readFileSync(path.join(REPO_ROOT, 'docs/development/testing.md'), 'utf8');
    const matrix = readFileSync(path.join(REPO_ROOT, 'docs/capability-matrix.md'), 'utf8');
    expect(readme).toContain('scripts/online/gitlab-smoke.mjs');
    expect(readme).toContain('BMAD_ONLINE_GITLAB=1');
    expect(readme).not.toContain('本机没有真实 GitLab 项目或凭据');
    expect(testing).toContain('BMAD_ONLINE_GITLAB=1');
    expect(testing).toContain('Runner');
    expect(matrix).toContain('在线验证');
  });
});
