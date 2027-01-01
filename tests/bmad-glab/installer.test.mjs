import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { installAutopilot } from '../../skills/bmad-glab-story-setup-autopilot/scripts/install-autopilot.mjs';
import { installCi } from '../../skills/bmad-glab-story-setup-ci/scripts/install-ci.mjs';
import { REPO_ROOT } from '../fixtures/gitlab-fixture.mjs';

function tempRoot() {
  const root = mkdtempSync(path.join(tmpdir(), 'bmad-glab-install-'));
  mkdirSync(path.join(root, '_bmad/custom'), { recursive: true });
  return root;
}

describe('default Autopilot installer', () => {
  it('installs policy, CI template, relay and byte-identical runtime skill copies', async () => {
    const root = tempRoot();
    const first = await installAutopilot({ projectRoot: root });
    expect(first.ok).toBe(true);
    expect(first.mode).toBe('installed');
    expect(readFileSync(path.join(root, '_bmad/custom/glab-intake.toml'), 'utf8')).toBe(
      readFileSync(
        path.join(REPO_ROOT, 'skills/bmad-glab-autopilot/assets/glab-intake.toml'),
        'utf8',
      ),
    );
    expect(existsSync(path.join(root, '.gitlab-ci.yml'))).toBe(true);
    const source = path.join(REPO_ROOT, 'skills/bmad-glab-autopilot/scripts/autopilot.mjs');
    const copy = path.join(
      root,
      '.gitlab/bmad-glab/skills/bmad-glab-autopilot/scripts/autopilot.mjs',
    );
    expect(readFileSync(copy, 'utf8')).toBe(readFileSync(source, 'utf8'));

    const second = await installAutopilot({ projectRoot: root });
    expect(second.ok).toBe(true);
    expect(second.conflicts).toEqual([]);
    expect(second.policy.action).toBe('unchanged');
  });

  it('preserves drift unless --force, supports disable/enable, and rejects symlinks', async () => {
    const root = tempRoot();
    await installAutopilot({ projectRoot: root });
    const policyPath = path.join(root, '_bmad/custom/glab-intake.toml');
    const custom = readFileSync(policyPath, 'utf8').replace(
      'max_changed_files = 40',
      'max_changed_files = 39',
    );
    writeFileSync(policyPath, custom);
    const kept = await installAutopilot({ projectRoot: root });
    expect(kept.policy.action).toBe('unchanged');
    expect(readFileSync(policyPath, 'utf8')).toContain('max_changed_files = 39');
    await installAutopilot({ projectRoot: root, force: true });
    expect(readFileSync(policyPath, 'utf8')).toContain('max_changed_files = 39');

    const disabled = await installAutopilot({ projectRoot: root, disabled: true });
    expect(disabled.mode).toBe('disabled');
    expect(readFileSync(policyPath, 'utf8')).toMatch(/^enabled = false$/m);
    const enabled = await installAutopilot({ projectRoot: root, enable: true });
    expect(enabled.mode).toBe('installed');
    expect(readFileSync(policyPath, 'utf8')).toMatch(/^enabled = true$/m);

    const escaped = tempRoot();
    const outside = mkdtempSync(path.join(tmpdir(), 'bmad-glab-outside-'));
    symlinkSync(outside, path.join(escaped, '.gitlab'));
    await expect(installAutopilot({ projectRoot: escaped })).rejects.toMatchObject({
      code: 'unsafe_path',
    });
  });

  it('checks customized enabled and disabled policy states without false drift', async () => {
    const root = tempRoot();
    await installAutopilot({ projectRoot: root });
    const policyPath = path.join(root, '_bmad/custom/glab-intake.toml');
    writeFileSync(
      policyPath,
      readFileSync(policyPath, 'utf8').replace('max_changed_files = 40', 'max_changed_files = 17'),
    );
    const custom = await installAutopilot({ projectRoot: root, check: true });
    expect(custom.ok, JSON.stringify(custom.conflicts)).toBe(true);
    expect(custom.conflicts).toEqual([]);

    await installAutopilot({ projectRoot: root, disabled: true });
    const disabled = await installAutopilot({ projectRoot: root, check: true });
    expect(disabled.ok, JSON.stringify(disabled.conflicts)).toBe(true);
    expect(disabled.disabled).toBe(true);

    const disabledRoot = tempRoot();
    await installAutopilot({ projectRoot: disabledRoot, disabled: true });
    const freshDisabled = await installAutopilot({ projectRoot: disabledRoot, check: true });
    expect(freshDisabled.ok, JSON.stringify(freshDisabled.conflicts)).toBe(true);
    expect(freshDisabled.disabled).toBe(true);
  });

  it('reports manual include instead of overwriting a custom root .gitlab-ci.yml', async () => {
    const root = tempRoot();
    writeFileSync(
      path.join(root, '.gitlab-ci.yml'),
      'stages: [lint]\nlint:\n  script: [echo ok]\n',
    );
    const report = await installAutopilot({ projectRoot: root });
    expect(report.root_ci.action).toBe('manual_include_required');
    expect(readFileSync(path.join(root, '.gitlab-ci.yml'), 'utf8')).toContain('stages: [lint]');
    expect(report.conflicts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: '.gitlab-ci.yml', reason: 'missing_include' }),
      ]),
    );
  });
});

describe('Story Setup CI installer', () => {
  it('installs the sync fragment and runtime copies without enabling consume', async () => {
    const root = tempRoot();
    const report = await installCi({ projectRoot: root });
    expect(report.ok).toBe(true);
    expect(report.ci_template.action).toBe('created');
    expect(report.relay.action).toBe('created');
    expect(existsSync(path.join(root, '.gitlab/bmad-glab/ci/bmad-glab-sync.yml'))).toBe(true);
    expect(readFileSync(path.join(root, '.gitlab-ci.yml'), 'utf8')).toContain(
      '.gitlab/bmad-glab/ci/bmad-glab-sync.yml',
    );
    expect(existsSync(path.join(root, '.gitlab/bmad-glab/scripts/webhook-relay.mjs'))).toBe(true);
  });

  it('reports CI runtime drift in --check and passes after explicit force repair', async () => {
    const root = tempRoot();
    await installCi({ projectRoot: root });
    const healthy = await installCi({ projectRoot: root, check: true });
    expect(healthy.ok, JSON.stringify(healthy.conflicts)).toBe(true);

    writeFileSync(path.join(root, '.gitlab/bmad-glab/ci/bmad-glab-sync.yml'), '# drifted\n');
    const drifted = await installCi({ projectRoot: root, check: true });
    expect(drifted.ok).toBe(false);
    expect(drifted.conflicts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: '.gitlab/bmad-glab/ci/bmad-glab-sync.yml' }),
      ]),
    );
    await installCi({ projectRoot: root, force: true });
    expect((await installCi({ projectRoot: root, check: true })).ok).toBe(true);
  });

  it('reuses the full Autopilot CI template instead of adding a duplicate sync include', async () => {
    const root = tempRoot();
    await installAutopilot({ projectRoot: root });
    const combined = await installCi({ projectRoot: root });
    expect(combined.ok, JSON.stringify(combined.conflicts)).toBe(true);
    expect(combined.ci_template).toMatchObject({
      path: '.gitlab/bmad-glab/ci/bmad-glab.yml',
      provided_by_autopilot: true,
    });
    const checked = await installCi({ projectRoot: root, check: true });
    expect(checked.ok, JSON.stringify(checked.conflicts)).toBe(true);
    const rootCi = readFileSync(path.join(root, '.gitlab-ci.yml'), 'utf8');
    expect(rootCi).toContain('bmad-glab.yml');
    expect(rootCi).not.toContain('bmad-glab-sync.yml');
    writeFileSync(path.join(root, '.gitlab/bmad-glab/ci/bmad-glab.yml'), '# tampered\n');
    const drifted = await installCi({ projectRoot: root, check: true });
    expect(drifted.ok).toBe(false);
    expect(drifted.conflicts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: '.gitlab/bmad-glab/ci/bmad-glab.yml' }),
      ]),
    );
  });
});
