#!/usr/bin/env node
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const autopilot = path.resolve(scriptDir, 'autopilot.mjs');
const args = ['migrate', ...process.argv.slice(2)];
const child = spawn(process.execPath, [autopilot, ...args], { stdio: 'inherit' });
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});
