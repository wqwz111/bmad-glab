import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../..');
const EXPECTED = [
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
  'bmod-bmad-glab',
];

describe('host adapter contract', () => {
  it('discovers every skill from skills/ and parses frontmatter', async () => {
    const contract = await import(pathToFileURL(join(ROOT, 'host-adapter-contract.mjs')).href);
    const skills = contract.loadSkills(join(ROOT, 'skills'));
    expect(skills.map((skill) => skill.id).sort()).toEqual(EXPECTED.sort());
    for (const skill of skills) {
      expect(skill.description.length, skill.id).toBeGreaterThan(20);
      expect(skill.name, skill.id).toBe(skill.id.replace(/^bmod-/, 'bmod-'));
    }
  });

  it('registers the package through the OpenCode v2 plugin and isolates a bad skill', async () => {
    const pluginModule = await import(
      pathToFileURL(join(ROOT, '.opencode/plugins/bmad-glab.js')).href
    );
    const plugin = pluginModule.default;
    expect(plugin.id).toBe('bmad-glab');

    const root = mkdtempSync(join(tmpdir(), 'bmad-glab-host-'));
    mkdirSync(join(root, 'good'));
    mkdirSync(join(root, 'bad'));
    writeFileSync(
      join(root, 'good/SKILL.md'),
      '---\nname: good\ndescription: A valid skill description.\n---\nbody\n',
    );
    writeFileSync(join(root, 'bad/SKILL.md'), '# missing frontmatter\n');
    const { registered, skipped } = pluginModule.registerSkills({
      skillsRoot: root,
      register() {},
    });
    expect(registered.map((entry) => entry.id)).toEqual(['good']);
    expect(skipped.map((entry) => entry.id)).toEqual(['bad']);
  });

  it('registers all 14 directories when setup runs against the real skills root', async () => {
    const pluginModule = await import(
      pathToFileURL(join(ROOT, '.opencode/plugins/bmad-glab.js')).href
    );
    const entries = [];
    await pluginModule.default.setup({
      skill: {
        transform(callback) {
          return callback({
            add(entry) {
              entries.push(entry);
            },
          });
        },
      },
    });
    expect(entries.map((entry) => entry.id).sort()).toEqual(EXPECTED.sort());
  });
});
