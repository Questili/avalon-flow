# Agent prompts, MCP tool catalog, and eval gates Loop

This document records the approved workspace Loop definition for monitoring Avalon Flow's model-facing prompts, MCP tool catalog, and offline eval gates.

## Loop configuration

- **Title:** Agent prompts, MCP tool catalog, and eval gates
- **Objective:** Keep Avalon Flow's agent instructions, MCP tool descriptions, and eval gates complete, accurate, and aligned with baselines.
- **Description:** Periodically audit model-facing prompt files in `apps/server/src/kin/lead/`, MCP tool schemas in `apps/server/src/kin/mcp/agentContextBudget.json`, and all eval suites in `evals/`. Flag eval gate script omissions, stale `evals/README.md` inventories, `REVIEWED_RUNNER` hash drift in `evals/mcp-tool-use/changed/surface.ts`, excessive context budget increases, and overdue paid baseline runs.
- **Autonomy level:** `CREATE_SUGGESTIONS` (produce insights and proposals for owner review without spending paid model credits automatically).
- **Cadence:** Weekly.
- **In-scope paths:**
  - `apps/server/src/kin/lead/instructions.ts`
  - `apps/server/src/kin/lead/toolCatalog.ts`
  - `apps/server/src/kin/lead/characterDefaults.ts`
  - `apps/server/src/kin/lead/characters.ts`
  - `apps/server/src/kin/lead/LeadPrompt.ts`
  - `apps/server/src/kin/lead/mcp/`
  - `apps/server/src/kin/mcp/agentContextBudget.json`
  - `evals/`
  - `.github/workflows/agent-context-budget.yml`
  - `.github/workflows/kin.yml`
  - `docs/kin/PLAN.md`

## Starter metrics

| Metric ID                       | Unit    | Direction | Target | Baseline                   | Definition                                                                                                                                                                       |
| ------------------------------- | ------- | --------- | ------ | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `eval-gate-case-coverage`       | `%`     | `UP`      | `100`  | `82.6%` (791 of 958 cases) | Share of `evals/mcp-tool-use/cases/kin*.ndjson` cases included in `kin:baseline`, `kin:candidate`, and `kin:changed` in `evals/package.json` via `evals/scripts/kin-cases.json`. |
| `eval-readme-file-coverage`     | `%`     | `UP`      | `100`  | `42.3%` (11 of 26 files)   | Share of active `kin*.ndjson` files documented in `evals/README.md` (Avalon Flow baseline).                                                                                      |
| `haiku-unstable-case-share`     | `%`     | `DOWN`    | —      | `25.6%` (62 of 242 cases)  | Share of evaluated Avalon Flow cases passing 2 to 6 of 8 samples on Haiku, updated after each paid baseline run (per `evals/README.md`).                                         |
| `prompt-commits-since-baseline` | `count` | `DOWN`    | —      | —                          | Count of commits touching `apps/server/src/kin/lead/instructions.ts` or `apps/server/src/kin/mcp/agentContextBudget.json` since the last recorded paid baseline run.             |

## Repository investigation signals

In addition to the weekly cadence, trigger an investigation when any of these four repository signals occur:

1. **Instruction version bump:** Any increment to `instructionVersion` in `apps/server/src/kin/lead/instructions.ts` (baseline: `134`).
2. **Context budget increase:** Any pull request carrying the `agent-context-increase` label in `.github/workflows/agent-context-budget.yml`.
3. **Eval suite change:** Any new or modified `*.ndjson` file under `evals/mcp-tool-use/cases/`.
4. **Runner or grader hash drift:** Any change to `evals/mcp-tool-use/run.ts` or graders that invalidates `REVIEWED_RUNNER` in `evals/mcp-tool-use/changed/surface.ts`.

## Offline CI checks and guardrails

- **Zero paid API calls in CI:** `.github/workflows/kin.yml` runs `pnpm --filter @t3tools/evals kin:manifest:check` and `pnpm --filter @t3tools/evals kin:dry` on pull requests touching `evals/` or `apps/server/src/kin/` (and on pushes to `main`). Neither check calls paid model APIs or requires provider API keys.
- **Single authoritative manifest:** `evals/scripts/kin-cases.json` is the single source of truth for `kin:dry`, `kin:baseline`, `kin:candidate`, `kin:surface`, `kin:changed`, and `kin:baseline:all`. Any `kin*.ndjson` file omitted from `"cases"` must be listed under `"excluded"` with an explicit reason, or `evals/scripts/check-kin-manifest.ts` fails.
- **Existing fast PR gates remain untouched:** Byte-budget enforcement in `.github/workflows/agent-context-budget.yml` and `instructionVersion` checks in `scripts/kin-branch-checks.ts` stay active as fast pull request gates.
- **Owner-controlled paid runs:** Automated paid eval execution in CI is out of scope. The owner retains full control over when `pnpm kin:baseline` and `pnpm kin:candidate` runs execute (including clearing pending paid runs in `docs/kin/PLAN.md`).
