# Inspect Avalon Flow states with kin-sim

The simulator is an isolated, seeded verify-kin host. The real app pairs and signs in normally. The simulator can change what the host sends: for example, make Tasks load slowly, close a socket after one item, or replay a chat from a tape.

From the repository root:

```sh
sim() { node scripts/kin-sim.ts --instance screen-review "$@"; }
sim up --seed lifecycle
sim panel
```

Open the panel at the printed loopback URL. Open the app on the separate web address. For seeded roles and browser steps, use `node scripts/kin-verify.ts --instance screen-review as <person> web …`.

| Command                                                                                                 | What it does                                                                  |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `up [--seed lifecycle]`                                                                                 | Start the named host and print its app and control addresses.                 |
| `down`                                                                                                  | Stop only that instance.                                                      |
| `panel`                                                                                                 | Print the control page URL.                                                   |
| `rules set <file.json>` / `rules clear`                                                                 | Replace or clear the ordered rules. The first match wins.                     |
| `tape record <new-path>` / `tape stop` / `tape load <path>`                                             | Record and load encoded RPC traffic. Choose a tape rule to replay it.         |
| `clock <scale>`                                                                                         | Change wire speed. 0 pauses; 0.1 makes gaps ten times longer.                 |
| `offline <ms>` / `online` / `drop`                                                                      | Refuse upgrades temporarily, bring them back, or close current sockets.       |
| `scenario list` / `scenario apply <id>`                                                                 | List authored scenarios or prepare one and print its route and steps.         |
| `coverage`                                                                                              | Count catalogue states covered by authored scenarios, without a running host. |
| `capture --surface web [--only ids] [--out dir]` / `gallery <run dir> [--against <run dir>] [--sheets]` | Capture scenarios and build a gallery, or compare existing runs.              |

`state` and `methods` show the live rule state and actual method contracts. To generate the static fault checklist, run `node scripts/kin-sim/faults/generate.ts`; output goes into the ignored `.generated/kin-sim/faults/` directory. Add `--check` to check a previously generated copy.

## Add a scenario

Create `scripts/kin-sim/scenarios/<area>/<name>.ts` with a default export typed as `SimScenario`. Give it an ID, title, seeded role, route, and a settle condition. Name only the catalogue entries it actually shows in `covers`. Setup runs before fault rules; use `sim.rpc` and the scripted `sim.agentSay` to prepare invented data. To test a tape, record before opening the relevant page, then load that tape and specify the methods to replay.

Capture normally owns its own disposable instances. Pass `--reuse-instance <name>` with `--surface web` to use an already running, unshaped simulator for the read-only examples or compatible scenarios. You still own its teardown. Use a fresh output directory. The run has one manifest and one versioned kit format; phone boxes are in points and web boxes in CSS pixels, both measured from the image's top left.

## Safety

Keep the control server on loopback. Use the served panel by default. To open a file, use `sim panel --file <new-path.html>`: it contains a local capability for this launch, so do not share it, and regenerate it after a restart. Use invented test data, no paid models, and never a live host or real userdata. The host advertises an invented label; set `T3CODE_ENVIRONMENT_LABEL` at launch to use a different invented label. Capture rejects hosts without a verified launch label. Native capture requires an authorized bound device launcher; `--surface web` does not drive a device. Stop the named instance when finished.
