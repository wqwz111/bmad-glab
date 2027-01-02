import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../..');
const WORKFLOW_PATH = join(ROOT, '.github/workflows/ci.yml');
const PINNED_BMAD_V721 = '5b9138e610fb5f9d16e302b4be3f5f031f440864';
const PINNED_TEA_V4103 = 'c54253c304c812c7e6ac8a313378a526b019c73d';

function yamlScalar(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed.replace(/\s+#.*$/, '').trim();
}

function parseJobSteps(source, jobName = 'test') {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const jobsStart = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  expect(jobsStart, 'workflow must define jobs').toBeGreaterThanOrEqual(0);
  const jobsBlock = lines.slice(jobsStart + 1);
  const jobStart = jobsBlock.indexOf(`  ${jobName}:`);
  expect(jobStart, `workflow must define job ${jobName}`).toBeGreaterThanOrEqual(0);
  const jobTail = jobsBlock.slice(jobStart + 1);
  const nextJob = jobTail.findIndex((line) => /^ {2}[A-Za-z0-9_-]+:\s*$/.test(line));
  const jobLines = nextJob === -1 ? jobTail : jobTail.slice(0, nextJob);
  const stepsStart = jobLines.findIndex((line) => /^ {4}steps:\s*$/.test(line));
  expect(stepsStart, `job ${jobName} must define steps`).toBeGreaterThanOrEqual(0);

  const steps = [];
  let current = null;
  const applyProperty = (step, content) => {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(content);
    if (!match) return;
    const [, key, value] = match;
    if (key === 'uses') step.uses = yamlScalar(value);
    else if (key === 'run') step.run = value.trim() === '|' ? '' : value.trim();
    else if (key === 'with') step.with = {};
    else if (key === 'env') step.env = {};
    step.section = ['with', 'env'].includes(key) ? key : null;
  };
  for (const line of jobLines.slice(stepsStart + 1)) {
    if (/^ {6}- /.test(line)) {
      if (current) steps.push(current);
      current = { lines: [line.slice(8)], uses: '', run: '', with: {}, env: {}, section: null };
      applyProperty(current, line.slice(8));
      continue;
    }
    if (!current) continue;
    if (/^ {8}[A-Za-z0-9_-]+:/.test(line)) {
      const content = line.slice(8);
      current.lines.push(content);
      applyProperty(current, content);
      continue;
    }
    if (/^ {10}[A-Za-z0-9_-]+:/.test(line) && current.section) {
      const match = /^ {10}([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
      if (match) current[current.section][match[1]] = yamlScalar(match[2]);
      continue;
    }
    if (/^ {10}/.test(line)) {
      current.lines.push(line.trim());
      current.run += `${current.run ? '\n' : ''}${line.trim()}`;
    }
  }
  if (current) steps.push(current);
  return steps;
}

describe('GitHub Actions CI workflow', () => {
  const source = readFileSync(WORKFLOW_PATH, 'utf8');
  const steps = parseJobSteps(source);

  const stepIndex = (predicate) => steps.findIndex(predicate);
  const usesStep = (action) => stepIndex((step) => step.uses.startsWith(`${action}@`));
  const runStep = (command) =>
    stepIndex((step) => step.run.split('\n').some((line) => line.trim() === command));

  it('installs uv before any test or release check that can invoke BMAD scripts', () => {
    const setupUv = usesStep('astral-sh/setup-uv');
    const npmTest = runStep('npm test');
    const releaseCheck = stepIndex((step) =>
      /(?:npm run release:check|node scripts\/release-check\.mjs)/.test(step.run),
    );

    expect(setupUv, 'must install uv').toBeGreaterThanOrEqual(0);
    expect(npmTest, 'must run the full test suite').toBeGreaterThanOrEqual(0);
    expect(releaseCheck, 'must run the read-only release check').toBeGreaterThanOrEqual(0);
    expect(setupUv, 'uv must be available before npm test').toBeLessThan(npmTest);
    expect(setupUv, 'uv must be available before release check').toBeLessThan(releaseCheck);
    const checkout = usesStep('actions/checkout');
    expect(checkout, 'must check out the repository').toBeGreaterThanOrEqual(0);
    expect(
      steps[checkout].with['fetch-depth'],
      'checkout must keep history for TEA source SHA validation',
    ).toBe('0');
  });

  it('runs lint, full tests, both host gates, and BMAD project checks', () => {
    expect(runStep('npm run check'), 'lint must run in CI').toBeGreaterThanOrEqual(0);
    expect(runStep('npm test'), 'full Vitest suite must run in CI').toBeGreaterThanOrEqual(0);
    expect(
      runStep('npm run test:host-compat'),
      'host compatibility gate must run in CI',
    ).toBeGreaterThanOrEqual(0);
    expect(
      runStep('npm run test:host-adapter'),
      'host adapter contract must run in CI',
    ).toBeGreaterThanOrEqual(0);
    expect(
      runStep('uv run _bmad/scripts/resolve_config.py --project-root . --check'),
      'BMAD config validation must run in CI',
    ).toBeGreaterThanOrEqual(0);
    expect(
      runStep(
        'uv run _bmad/method/scripts/tickets.py --project-root . status _bmad-output/initiative-bmad-glab',
      ),
      'ticket tree validation must run in CI',
    ).toBeGreaterThanOrEqual(0);
    const ticketStep =
      steps[
        runStep(
          'uv run _bmad/method/scripts/tickets.py --project-root . status _bmad-output/initiative-bmad-glab',
        )
      ];
    expect(ticketStep.run).toContain('node scripts/ticket-trace-check.mjs');
  });

  it('validates the module and every skill with pinned BMAD v7.2.1', () => {
    const bmadCheckout = stepIndex(
      (step) =>
        step.uses.startsWith('actions/checkout@') &&
        step.with.repository === 'bmad-code-org/BMAD-METHOD',
    );
    const releaseCheck = stepIndex((step) =>
      /(?:npm run release:check|node scripts\/release-check\.mjs)/.test(step.run),
    );
    expect(bmadCheckout, 'must check out the BMAD reference repository').toBeGreaterThanOrEqual(0);
    expect(steps[bmadCheckout].with.ref, 'BMAD reference must be pinned to v7.2.1').toBe(
      PINNED_BMAD_V721,
    );
    expect(steps[bmadCheckout].with.path, 'BMAD reference must live under .bmad-method').toBe(
      '.bmad-method',
    );
    expect(releaseCheck, 'release check must run while the checkout is still clean').toBeLessThan(
      bmadCheckout,
    );

    const validation = stepIndex((step) =>
      step.run.includes('.bmad-method/skills/core-tools/bmad/scripts/validate_manifests.py'),
    );
    expect(validation, 'must run the BMAD manifest validator').toBeGreaterThanOrEqual(0);
    expect(steps[validation].run).toContain('--project-root .');
    expect(steps[validation].run).toContain('.bmad-method/tools/validate_skills.py --strict');
    expect(steps[validation].run).toContain('for skill in skills/*/; do');
  });

  it('uses a read-only release check without publishing or tagging', () => {
    const releaseCheck = steps.find((step) =>
      /(?:npm run release:check|node scripts\/release-check\.mjs)/.test(step.run),
    );
    expect(releaseCheck).toBeDefined();
    const commands = releaseCheck.run
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    expect(
      commands.some(
        (command) =>
          command === 'npm run release:check' || command === 'node scripts/release-check.mjs',
      ),
      'release check must run in full mode',
    ).toBe(true);
    expect(releaseCheck.run).not.toContain('--skip-commands');
    expect(releaseCheck.run).not.toMatch(/\b(?:npm publish|git tag|gh release)\b/);
  });

  it('checks out pinned TEA 4.10.3 and exposes it to the release gate', () => {
    const teaCheckout = stepIndex(
      (step) =>
        step.uses.startsWith('actions/checkout@') &&
        step.with.repository === 'bmad-code-org/bmad-method-test-architecture-enterprise',
    );
    const releaseCheck = stepIndex((step) =>
      /(?:npm run release:check|node scripts\/release-check\.mjs)/.test(step.run),
    );
    expect(teaCheckout, 'must check out the TEA reference repository').toBeGreaterThanOrEqual(0);
    expect(steps[teaCheckout].with.ref, 'TEA reference must be pinned to v4.10.3').toBe(
      PINNED_TEA_V4103,
    );
    expect(steps[teaCheckout].with.path, 'TEA reference must live under .bmad-tea').toBe(
      '.bmad-tea',
    );
    const relocateTea = stepIndex(
      (step) => step.run.includes('mv .bmad-tea') && step.run.includes('$RUNNER_TEMP/bmad-tea'),
    );
    expect(relocateTea, 'TEA must be moved outside the test workspace').toBeGreaterThanOrEqual(0);
    expect(teaCheckout, 'TEA checkout must precede relocation').toBeLessThan(relocateTea);
    expect(relocateTea, 'TEA relocation must precede the release check').toBeLessThan(releaseCheck);
    expect(steps[releaseCheck].env.BMAD_TEA_ROOT).toBe(
      ['$', '{{ runner.temp }}/bmad-tea/skills'].join(''),
    );
    expect(readFileSync(join(ROOT, '.gitignore'), 'utf8').split(/\r?\n/)).toContain('.bmad-tea/');
  });
});
