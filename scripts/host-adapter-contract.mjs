#!/usr/bin/env node
import path from 'node:path';
import { loadSkills, registerSkills } from '../host-adapter-contract.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const skills = loadSkills(path.join(root, 'skills'));
const registered = [];
const result = registerSkills({
  skillsRoot: path.join(root, 'skills'),
  register(entry) {
    registered.push(entry);
  },
});
const problems = [];
if (result.skipped.length > 0) problems.push('skill_parse_skips');
if (registered.length !== skills.length) problems.push('registration_count_mismatch');
if (!registered.some((entry) => entry.id === 'bmod-bmad-glab')) {
  problems.push('bmod_record_missing');
}
const report = {
  schemaVersion: 1,
  status: problems.length === 0 ? 'passed' : 'failed',
  skills: registered.map((entry) => entry.id).sort(),
  skipped: result.skipped,
  problems,
};
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
process.exitCode = report.status === 'passed' ? 0 : 1;
