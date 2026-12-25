# Avalon Flow Native Mobile Property Fuzzer

A Bombadil-style property fuzzer for Avalon Flow's native iOS and Android apps, driven through
the bound `agent-device` CLI returned by `device_open`.

## Usage

```sh
mise exec node@26.14.0 -- node verification/avalon/mobile-fuzz/run.ts \
  --agent-device "<bound agent-device command>" \
  --role owner \
  --steps 60 \
  --out /tmp/avalon-mobile-fuzz-owner
```

Optional flags:

- `--role <owner|coowner|lead|member|member2|member3>` — seeded role whose privacy rules are enforced (default `owner`).
- `--steps <n>` — number of snapshot/action steps (default `60`).
- `--seed <n>` — deterministic PRNG seed for replaying a walk.
- `--bundle-id <id>` — expected foreground app bundle ID (inferred from step 0 if omitted).
- `--delay-ms <ms>` — settle delay after each action (default `550`).
- `--timeout-ms <ms>` — timeout per `agent-device` call (default `30000`).
- `-- <target-args...>` — optional extra `agent-device` target flags appended after `--agent-device`.

## Invariants checked on every screen

Reuses `FORBIDDEN` from `verification/avalon/ui/roles.ts` so web and native mobile enforce identical
role-privacy rules:

| Property              | Meaning                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------- |
| `privacyMoney`        | Members see only money their Space roles allow. Private invoices and quotes stay hidden.    |
| `privacyOwnerPrivate` | Lead and members never see `CANARY-PRIVATE` or `CANARY-PRIVATE-CHAT-SECRET`.                |
| `privacyContact`      | Members without Clients never see private contact email or phone numbers.                   |
| `noBrokenValues`      | No `undefined`, `NaN`, `[object Object]`, or `null` rendered on screen.                     |
| `noInternalWords`     | No internal jargon (`widget`, `wake`, `deferral`, `L0-L3`, `lead agent`, `pulse`, `floor`). |
| `noRawIds`            | No `kin-default`, raw UUIDs, or `person_`/`agent_` IDs rendered on screen.                  |
| `noErrorScreen`       | No JS/native error screens or Avalon Flow load-failure notices.                             |
| `appStillRunning`     | App stays in the foreground and never crashes to SpringBoard or Android Launcher.           |

## Safe exploration & outputs

- Never types into text fields and excludes destructive/mutating buttons (`Delete`, `Sign out`,
  `Retire`, `Confirm`, `Send`, `Decline`, `Pay`, `Clear chat`, `Revoke`, `Dismiss`, etc.).
- Prefers unvisited interactive controls (`weight = 1 / (1 + visits * 2)`), mixing taps, scrolls,
  and back navigation.
- Writes `<out>/trace.jsonl` (one record per step) and `<out>/summary.json`.
- Exit codes match Bombadil: `0` clean, `2` invariant violation found, `1` runner/device error or no successful actions.
