---
runScope: epic
runKey: epic-4
workflowStatus: completed
totalSteps: 5
stepsCompleted:
  - step-01-detect-mode
  - step-02-load-context
  - step-03-risk-and-testability
  - step-04-coverage-plan
  - step-05-generate-output
lastStep: step-05-generate-output
nextStep: ''
lastSaved: '2027-01-01'
---

# Test Design: Epic 4 — 文档、宿主兼容、验证与 v0.1.0 交付

**Date:** 2027-01-01  
**Author:** BMAD TEA / bmad-glab delivery  
**Status:** Approved

## Executive Summary

**Scope:** Epic-level test design for bmad-glab documentation, three-host packaging, full BMAD/TEA validation, independent review and dogfood delivery.

Epic 4 proves that the GitLab product described in Epics 1–3 is installable, discoverable by Codex CLI, OpenCode v2 and BMAD v7 modules, documented in Simplified Chinese, and validated with real local Git, BMAD ticket tooling, fake `glab` contracts, host gates and release-readiness checks.

## Risk Summary

| Risk ID | Risk | Score | Priority | Mitigation / Test |
| --- | --- | --- | --- | --- |
| R-4-1 | Documentation claims behavior not implemented | 9 | P0 | `tests/bmad-glab/docs.test.mjs`, capability matrix and command-level contract assertions |
| R-4-2 | Host manifests or skill registration drift | 8 | P0 | `scripts/host-compat-gate.mjs`, `tests/bmad-glab/host-adapter.test.mjs`, `npm pack --dry-run` |
| R-4-3 | TEA or BMAD gate bypass | 9 | P0 | `validate-tea-gate.mjs`, schema/hash checks, symlink containment, `tests/bmad-glab/init-tea.test.mjs`, hardening tests |
| R-4-4 | Release check mutates repository or version declarations drift | 7 | P1 | `tests/bmad-glab/webhook-release.test.mjs`, read-only `scripts/release-check.mjs` |
| R-4-5 | Dogfood tracking state diverges from implementation | 8 | P0 | GitHub milestones/issues plus `_bmad-output/initiative-bmad-glab` status/trace validation |
| R-4-6 | Real GitLab behavior is overstated | 6 | P1 | Explicit NOT VERIFIED boundary in README, docs, result and final report |
| R-4-7 | Clean CI runner lacks `uv` or TEA, shallow checkout hides TEA source history, TEA fixtures leak into Vitest discovery, or quality gates run out of order | 10 | P0 | `tests/bmad-glab/ci-workflow.test.mjs`; `setup-uv` before tests; `fetch-depth: 0`; host adapter, pinned TEA v4.10.3 moved outside workspace, pinned BMAD v7.2.1 and full release check |

## Test Approach

- **Unit and contract tests:** Node ESM Vitest suites for GitLab reference parsing, issue state, links, MR proof, Pipeline five-state evaluation, policy validation, schedule windows, path guardrails and TEA gate.
- **Repository-boundary tests:** Temporary Git repositories, bare remotes, real `uv`/`tickets.py`, real branch/worktree/commit/push and fake `glab` state recording.
- **Negative tests:** Cross-host/project mismatch, missing tokens, forged proposals, duplicate trackers, stale or expired leases, forbidden paths, dirty worktrees, stale MR heads, old merged MR proof, symlink escape and untrusted prompt delimiters.
- **Host/package tests:** Codex manifest, OpenCode v2 transform and BMAD module routing/13 member skills; npm tarball contents and version alignment.
- **Release and CI checks:** Read-only version/tag/worktree checker plus full `npm test`, `npm run check`, host gates, BMAD validators and TEA gate; workflow contract test enforces clean-runner ordering, complete history and pinned tooling.

## Acceptance Plan

| Requirement | Verification |
| --- | --- |
| E04-REQ-01/02 docs and governance | `tests/bmad-glab/docs.test.mjs`, `tests/packaging.test.mjs`, `npm run check` |
| E04-REQ-03 host packaging/release | host compatibility gate, adapter smoke, OpenCode v2.6.7 regression, `npm pack --dry-run` |
| E04-REQ-04 full validation | `npm test`, `npm run check`, host compat/adapter, pinned BMAD validators, `ci-workflow.test.mjs`, BMAD resolve/tickets checks |
| E04-REQ-05 TEA/BMAD/review gates | this trace run, `validate-tea-gate.mjs`, full `release:check`, independent review records in result |
| E04-REQ-06 dogfood delivery | GitHub milestones/issues, accepted unmerged-close audit, real Actions run and final clean remote `main` state |

Verify: 运行 `npm run check`、`npm test`、`npm run test:host-compat`、`npm run test:host-adapter`、`npm run test:opencode-v2`、pinned TEA v4.10.3/BMAD v7.2.1 validators 与 `npm run release:check`。
