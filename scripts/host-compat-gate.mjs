#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadSkills, registerSkills } from '../host-adapter-contract.mjs';
import { parseToml } from '../skills/bmad-glab-gitlab-ops/scripts/gitlab-core.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const EXPECTED_VERSION = '0.1.0';
const EXPECTED_MEMBERS = [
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

function _readJson(relativePath) {
  return JSON.parse(readFileSync(path.join(ROOT, relativePath), 'utf8'));
}

export async function runHostCompatGate({ repoRoot = ROOT } = {}) {
  const errors = [];
  const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const plugin = JSON.parse(readFileSync(path.join(repoRoot, '.codex-plugin/plugin.json'), 'utf8'));
  const marketplace = JSON.parse(
    readFileSync(path.join(repoRoot, '.agents/plugins/marketplace.json'), 'utf8'),
  );
  if (pkg.version !== EXPECTED_VERSION) errors.push('package_version_mismatch');
  if (plugin.version !== EXPECTED_VERSION) errors.push('codex_plugin_version_mismatch');
  if (marketplace.plugins?.[0]?.version !== EXPECTED_VERSION) {
    errors.push('marketplace_version_mismatch');
  }
  if (plugin.skills !== './skills/') errors.push('codex_skills_root_invalid');
  const skills = loadSkills(path.join(repoRoot, 'skills'));
  const ids = skills.map((skill) => skill.id);
  for (const id of [...EXPECTED_MEMBERS, 'bmod-bmad-glab']) {
    if (!ids.includes(id)) errors.push(`missing_skill:${id}`);
  }
  const routingPath = path.join(repoRoot, 'skills/bmod-bmad-glab/help/routing.toml');
  try {
    const routing = parseToml(readFileSync(routingPath, 'utf8'));
    if (!routing.module?.role || !routing.module?.rules?.length) {
      errors.push('bmod_routing_module_missing');
    }
    const routed = new Set((routing.routes ?? []).map((route) => route.recommend));
    for (const id of EXPECTED_MEMBERS) {
      if (!routed.has(id)) {
        errors.push(`missing_bmod_route:${id}`);
      }
    }
    if (
      !(routing.slots ?? []).some(
        (slot) => slot.module === 'method' && slot.recommend === 'bmad-glab-story-build',
      )
    ) {
      errors.push('missing_method_slot_route');
    }
  } catch (error) {
    errors.push(`bmod_routing_invalid:${error.message}`);
  }
  const pluginModule = await import(
    pathToFileURL(path.join(repoRoot, '.opencode/plugins/bmad-glab.js')).href
  );
  const registered = [];
  await pluginModule.default.setup({
    skill: {
      async transform(callback) {
        callback({
          add(entry) {
            registered.push(entry.id);
          },
        });
      },
    },
  });
  if (registered.length !== skills.length) errors.push('opencode_registration_count_mismatch');
  const result = registerSkills({
    skillsRoot: path.join(repoRoot, 'skills'),
    register() {},
  });
  if (result.skipped.length > 0) errors.push(`skill_parse_failures:${result.skipped.length}`);
  return {
    ok: errors.length === 0,
    gate: 'host-compat',
    status: errors.length === 0 ? 'passed' : 'failed',
    version: pkg.version,
    hosts: {
      codex: { manifest: '.codex-plugin/plugin.json', skills_root: './skills/', status: 'passed' },
      opencode_v2: {
        plugin: '.opencode/plugins/bmad-glab.js',
        registered: registered.length,
        status: registered.length === skills.length ? 'passed' : 'failed',
      },
      bmad_module: {
        record: 'skills/bmod-bmad-glab/bmod.toml',
        member_skills: EXPECTED_MEMBERS.length,
        status: EXPECTED_MEMBERS.every((id) => ids.includes(id)) ? 'passed' : 'failed',
      },
    },
    errors,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const report = await runHostCompatGate();
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exitCode = report.ok ? 0 : 1;
}
