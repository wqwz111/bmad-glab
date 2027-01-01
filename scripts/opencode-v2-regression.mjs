#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

function parseVersion(text) {
  const match = String(text ?? '').match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    raw: match[0],
  };
}

export async function runOpenCodeV2Regression({
  binary = process.env.OPENCODE_BIN || 'opencode',
} = {}) {
  return await new Promise((resolve) => {
    const child = spawn(binary, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.once('error', (error) => {
      resolve({
        ok: false,
        status: 'blocked',
        reason: 'opencode_unavailable',
        message: String(error.message || error),
      });
    });
    child.once('close', (code) => {
      if (code !== 0) {
        resolve({
          ok: false,
          status: 'blocked',
          reason: 'opencode_version_failed',
          message: (stderr || stdout).trim(),
        });
        return;
      }
      const version = parseVersion(stdout + stderr);
      if (!version) {
        resolve({ ok: false, status: 'failed', reason: 'version_unparseable' });
      } else if (version.major !== 2) {
        resolve({ ok: false, status: 'failed', reason: 'opencode_v2_required', version });
      } else {
        resolve({ ok: true, status: 'passed', version });
      }
    });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const report = await runOpenCodeV2Regression({
    binary: process.argv[2] || process.env.OPENCODE_BIN || 'opencode',
  });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exitCode = report.status === 'passed' ? 0 : report.status === 'blocked' ? 2 : 1;
}
