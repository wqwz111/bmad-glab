import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..');
const VERSION = '0.1.0';
const SKILLS = [
  'bmad-glab-autopilot',
  'bmad-glab-feedback-intake',
  'bmad-glab-gitlab-ops',
  'bmad-glab-story-build',
  'bmad-glab-story-context',
  'bmad-glab-story-init',
  'bmad-glab-story-mr-check',
  'bmad-glab-story-open-mr',
  'bmad-glab-story-review',
  'bmad-glab-story-setup-autopilot',
  'bmad-glab-story-setup-ci',
  'bmad-glab-story-sync',
  'bmad-glab-story-sync-content',
];

function readJson(relativePath) {
  return JSON.parse(readFileSync(join(ROOT, relativePath), 'utf8'));
}

describe('package and host manifests', () => {
  it('keeps the five version declarations aligned at 0.1.0', () => {
    const pkg = readJson('package.json');
    const plugin = readJson('.codex-plugin/plugin.json');
    const marketplace = readJson('.agents/plugins/marketplace.json');
    const lock = readJson('package-lock.json');
    const bmod = readFileSync(join(ROOT, 'skills/bmod-bmad-glab/bmod.toml'), 'utf8');

    expect(pkg.version).toBe(VERSION);
    expect(plugin.version).toBe(VERSION);
    expect(marketplace.plugins[0].version).toBe(VERSION);
    expect(lock.version).toBe(VERSION);
    expect(lock.packages[''].version).toBe(VERSION);
    expect(bmod).toMatch(/^version\s*=\s*"0\.1\.0"$/m);
  });

  it('declares Codex, OpenCode v2 and BMAD module entry points from skills/', () => {
    const pkg = readJson('package.json');
    const plugin = readJson('.codex-plugin/plugin.json');
    const marketplace = readJson('.agents/plugins/marketplace.json');

    expect(pkg.name).toBe('bmad-glab');
    expect(pkg.main).toBe('./.opencode/plugins/bmad-glab.js');
    expect(pkg.exports).toEqual({ '.': './.opencode/plugins/bmad-glab.js' });
    expect(plugin.name).toBe('bmad-glab');
    expect(plugin.skills).toBe('./skills/');
    expect(marketplace.name).toBe('bmad-glab');
    expect(marketplace.plugins[0].name).toBe('bmad-glab');
  });

  it('ships the 13 member skills and BMOD record in the npm tarball', () => {
    const output = execFileSync('npm', ['pack', '--json', '--dry-run'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    const parsed = JSON.parse(output);
    const report = Array.isArray(parsed) ? parsed[0] : Object.values(parsed)[0];
    const files = new Set(report.files.map((entry) => entry.path));
    for (const skill of SKILLS) {
      expect(files.has(`skills/${skill}/SKILL.md`)).toBe(true);
      expect(files.has(`skills/${skill}/bmod.toml`)).toBe(true);
    }
    expect(files.has('skills/bmod-bmad-glab/bmod.toml')).toBe(true);
    expect(files.has('skills/bmod-bmad-glab/help/routing.toml')).toBe(true);
    expect(files.has('.opencode/plugins/bmad-glab.js')).toBe(true);
    expect(files.has('.codex-plugin/plugin.json')).toBe(true);
    expect(files.has('.agents/plugins/marketplace.json')).toBe(true);
    expect(files.has('index.js')).toBe(true);
  });

  it('has the expected top-level host artifacts', () => {
    for (const rel of [
      '.codex-plugin/plugin.json',
      '.agents/plugins/marketplace.json',
      '.opencode/plugins/bmad-glab.js',
      'index.js',
      'host-adapter-contract.mjs',
      'skills/bmod-bmad-glab/bmod.toml',
      'skills/bmod-bmad-glab/help/routing.toml',
    ]) {
      expect(existsSync(join(ROOT, rel)), rel).toBe(true);
    }
  });
});
