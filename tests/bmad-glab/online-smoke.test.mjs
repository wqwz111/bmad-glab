import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
