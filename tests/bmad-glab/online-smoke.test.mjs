import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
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
