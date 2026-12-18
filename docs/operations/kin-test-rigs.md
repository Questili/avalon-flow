# Which test rig for which question

Avalon Flow keeps one rig per question. Broad every-screen-state sweeps are retired on `main`; use the first-time worker and targeted audits instead.

| Rig                                         | Question it answers                                                        | Command                                                              | What it cannot do                                                 |
| ------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------- |
| **Test instance** (`scripts/kin-verify.ts`) | Does this change work for each role end to end without paying for a model? | `node scripts/kin-verify.ts up --instance <name> --seed lifecycle`   | Does not measure layout/motion or simulate wire faults.           |
| **T3 scenarios** (`scripts/scenarios/`)     | Did this bug fix fail before and pass after in the real app?               | `vp run scenarios:prove scripts/scenarios/<name>.e2e.ts --base main` | Does not cover desktop IPC, Android, or provider-specific quirks. |
| **Flow models (TLA+)**                      | Is the riskiest state logic sound in every ordering?                       | See `.agents/skills/verify-kin-models/SKILL.md`                      | Checks the model, not UI rendering or network glue.               |
| **Evals** (`evals/`)                        | Do real models follow our instructions and tool descriptions?              | See `evals/README.md`                                                | Requires live model calls; does not test UI.                      |
| **Replay**                                  | What happened in a real conversation that went wrong?                      | See [kin-replay.md](kin-replay.md)                                   | Sealed to local copy; never exports real data.                    |
| **Developer panel**                         | Why did the live host reply, stay silent, or block something?              | In the app: Settings → Developer (owner only)                        | Read-only diagnostics for one host; not an automated test.        |

## Rules

- Invented data only everywhere except Replay and the Developer panel.
