# Test Automation Evidence: Story 4.3

**Run key:** story-4.3
**Source commit:** 40d0e7bc1d73e87998e9d1fd417e8cfbc14d85fa
**Status:** Completed

## Automated Execution

| Check | Result |
| --- | --- |
| `npx vitest run tests/bmad-glab/ci-workflow.test.mjs` | RED on `f49f780`: 3/4 tests failed (uv order, host adapter, pinned BMAD validation); GREEN after fix: 5/5 passed including pinned TEA checkout/env |
| `npm test` | 16 test files passed, 126 tests passed |
| `npm run check` | Biome check passed over 50 files |
| `npm run test:host-compat` | passed: Codex, OpenCode v2, BMAD module |
| `npm run test:host-adapter` | passed: 14 skill directories discovered, 0 skipped |
| Pinned TEA v4.10.3 checkout | `.bmad-tea` pinned to `c54253c304c812c7e6ac8a313378a526b019c73d`, moved to `$RUNNER_TEMP/bmad-tea`; `BMAD_TEA_ROOT` configured; TEA 4.10.3 gate PASS |
| Pinned BMAD v7.2.1 validators | manifest validator passed (13 skills, 1 module, 1 knowledge doc); strict skill validator passed all 14 skill directories |
| `npm run test:opencode-v2` | passed with installed OpenCode v2.6.7 |
| JS syntax check | all `skills/`, `scripts/`, `tests/` `.mjs` files passed `node --check` |
| Shell syntax check | `bash -n commit-sync.sh` passed |
| BMAD config check | `resolve_config.py --check` passed |
| Ticket tree check | `tickets.py status/trace` returned 16 tickets (15 done + 4.4 in-progress) with clean trace |
| Autopilot policy check | strict v2 check passed with zero errors |
| bmad-gh issue-first audit | strict audit checked 20 tickets/containers with 0 violations |
| Packaging dry-run | `npm pack --dry-run` produced bmad-glab@0.1.0 with 74 files |

## Test Boundary

GitLab behavior remains verified against fake `glab`, temporary Git repositories, real local Git commands and contract tests. No real GitLab project or credential was used. GitHub Actions results are recorded separately in the delivery result and are not inferred from local tests.
