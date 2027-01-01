import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSkills } from '../../host-adapter-contract.mjs';
import { REPO_ROOT } from '../fixtures/gitlab-fixture.mjs';

const MEMBERS = [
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

describe('GitLab skill source of truth', () => {
  it('declares all 13 member skills plus the BMOD record with valid metadata', () => {
    const skills = loadSkills(path.join(REPO_ROOT, 'skills'));
    expect(skills.map((skill) => skill.id).sort()).toEqual([...MEMBERS, 'bmod-bmad-glab'].sort());
    for (const id of [...MEMBERS, 'bmod-bmad-glab']) {
      expect(existsSync(path.join(REPO_ROOT, 'skills', id, 'bmod.toml'))).toBe(true);
      const bmod = readFileSync(path.join(REPO_ROOT, 'skills', id, 'bmod.toml'), 'utf8');
      expect(bmod, id).toContain(id === 'bmod-bmad-glab' ? 'code = "bmad-glab"' : 'bmod-bmad-glab');
    }
  });

  it('ships the required executable scripts and assets for every capability', () => {
    const required = [
      'skills/bmad-glab-gitlab-ops/scripts/gitlab-core.mjs',
      'skills/bmad-glab-gitlab-ops/scripts/gitlab-ops.mjs',
      'skills/bmad-glab-story-context/scripts/resolve-repo.mjs',
      'skills/bmad-glab-story-context/scripts/validate-tea-gate.mjs',
      'skills/bmad-glab-story-init/scripts/story-init.mjs',
      'skills/bmad-glab-story-init/assets/ticketing-store-config.toml',
      'skills/bmad-glab-story-build/scripts/admission-guard.mjs',
      'skills/bmad-glab-story-build/scripts/feedback-guard.mjs',
      'skills/bmad-glab-story-build/scripts/story-handoff.mjs',
      'skills/bmad-glab-story-open-mr/scripts/open-mr.mjs',
      'skills/bmad-glab-story-mr-check/scripts/mr-check.mjs',
      'skills/bmad-glab-story-sync/scripts/sync-gitlab-status.mjs',
      'skills/bmad-glab-story-sync-content/scripts/sync-issue-content.mjs',
      'skills/bmad-glab-story-setup-ci/scripts/install-ci.mjs',
      'skills/bmad-glab-story-setup-ci/assets/webhook-relay.mjs',
      'skills/bmad-glab-story-setup-autopilot/scripts/install-autopilot.mjs',
      'skills/bmad-glab-story-setup-autopilot/assets/bmad-glab.gitlab-ci.yml',
      'skills/bmad-glab-autopilot/scripts/autopilot.mjs',
      'skills/bmad-glab-autopilot/scripts/intake-core.mjs',
      'skills/bmad-glab-autopilot/scripts/intake-reducer.mjs',
      'skills/bmad-glab-autopilot/scripts/intake-migrate.mjs',
      'skills/bmad-glab-autopilot/scripts/triage-pipeline.mjs',
      'skills/bmad-glab-autopilot/assets/glab-intake.toml',
      'skills/bmad-glab-feedback-intake/scripts/feedback-core.mjs',
      'skills/bmad-glab-feedback-intake/scripts/feedback-proposal.mjs',
      'skills/bmad-glab-feedback-intake/scripts/feedback-analysis.mjs',
      'skills/bmad-glab-feedback-intake/scripts/feedback-pipeline.mjs',
      'skills/bmad-glab-feedback-intake/scripts/feedback-acceptance.mjs',
    ];
    for (const relative of required) {
      expect(existsSync(path.join(REPO_ROOT, relative)), relative).toBe(true);
    }
  });

  it('ships four GitLab Markdown feedback templates with required headings', () => {
    const templates = {
      bug: ['复现步骤', '预期行为', '实际行为', '环境 / 版本', '日志 / 堆栈', '严重程度提示'],
      feature: ['问题', '建议方案', '预期价值', '替代方案'],
      spike: ['问题', '目标', '时间盒', '决策问题'],
      other: ['问题', '补充信息'],
    };
    for (const [name, headings] of Object.entries(templates)) {
      const file = path.join(
        REPO_ROOT,
        'skills/bmad-glab-feedback-intake/assets/issue_templates',
        `${name}.md`,
      );
      const text = readFileSync(file, 'utf8');
      for (const heading of headings) {
        expect(text).toContain(`## ${heading}`);
      }
    }
  });

  it('uses GitLab CI triggers and keeps product scripts free of gh commands', () => {
    const ci = readFileSync(
      path.join(REPO_ROOT, 'skills/bmad-glab-story-setup-autopilot/assets/bmad-glab.gitlab-ci.yml'),
      'utf8',
    );
    for (const marker of [
      'merge_request_event',
      'schedule',
      'trigger',
      'resource_group',
      'env -i',
      'TRIAGE_API_KEY',
      'EXTERNAL_FEEDBACK_API_KEY',
    ]) {
      expect(ci).toContain(marker);
    }
    expect(ci).not.toContain('GITHUB_TOKEN');
    const scriptRoot = path.join(REPO_ROOT, 'skills');
    const stack = [scriptRoot];
    while (stack.length > 0) {
      const dir = stack.pop();
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const target = path.join(dir, entry.name);
        if (entry.isDirectory()) stack.push(target);
        else if (entry.name.endsWith('.mjs') || entry.name.endsWith('.sh')) {
          const text = readFileSync(target, 'utf8');
          expect(text, target).not.toMatch(/\bgh\s+(?:issue|api|pr)\b/);
        }
      }
    }
  });
});
