import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../fixtures/gitlab-fixture.mjs';

const README = path.join(REPO_ROOT, 'README.md');

function markdownTargets(text) {
  return [...text.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)].map((match) => match[1]);
}

describe('documentation completeness and links', () => {
  it('keeps README concise while listing all 13 skills and key boundaries', () => {
    const text = readFileSync(README, 'utf8');
    expect(text).toContain('13 个 skill');
    expect(text).toContain('BMAD v7.2.1+');
    expect(text).toContain('TEA 4.10.3');
    expect(text).toContain('auto_merge = false');
    expect(text).toContain('scripts/online/gitlab-smoke.mjs');
    expect(text).toContain('BMAD_ONLINE_GITLAB=1');
    for (const id of [
      'bmad-glab-story-init',
      'bmad-glab-story-build',
      'bmad-glab-story-open-mr',
      'bmad-glab-story-review',
      'bmad-glab-story-mr-check',
      'bmad-glab-story-sync-content',
      'bmad-glab-story-sync',
      'bmad-glab-gitlab-ops',
      'bmad-glab-story-setup-ci',
      'bmad-glab-story-context',
      'bmad-glab-feedback-intake',
      'bmad-glab-autopilot',
      'bmad-glab-story-setup-autopilot',
    ]) {
      expect(text, id).toContain(id);
    }
  });

  it('resolves every relative markdown link in README and docs', () => {
    const docFiles = [
      'docs/README.md',
      'docs/architecture.md',
      'docs/capability-matrix.md',
      'docs/glossary.md',
      'docs/guides/getting-started.md',
      'docs/guides/ticket-tree.md',
      'docs/guides/bmad-scenarios.md',
      'docs/reference/autopilot.md',
      'docs/reference/configuration.md',
      'docs/development/development.md',
      'docs/development/testing.md',
      'docs/development/review.md',
    ].map((file) => path.join(REPO_ROOT, file));
    for (const file of [README, ...docFiles]) {
      const text = readFileSync(file, 'utf8');
      for (const target of markdownTargets(text)) {
        if (/^(?:https?:|mailto:|#)/.test(target)) continue;
        const clean = target.split('#')[0];
        if (!clean) continue;
        expect(existsSync(path.resolve(path.dirname(file), clean)), `${file} -> ${target}`).toBe(
          true,
        );
      }
    }
  });

  it('documents GitLab semantics, security defaults and verification limits across the suite', () => {
    const combined = [
      'docs/architecture.md',
      'docs/capability-matrix.md',
      'docs/guides/ticket-tree.md',
      'docs/reference/autopilot.md',
      'docs/reference/configuration.md',
      'docs/development/testing.md',
    ]
      .map((file) => readFileSync(path.join(REPO_ROOT, file), 'utf8'))
      .join('\n');
    for (const phrase of [
      'Issue Links',
      'is_blocked_by',
      'no-checks',
      'auto_merge = false',
      'BMAD_GITLAB_ISSUE_TOKEN',
      'TEA 4.10.3',
      '真实 GitLab',
      '未在线验证',
    ]) {
      expect(combined, phrase).toContain(phrase);
    }
  });
});
