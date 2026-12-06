---
name: kin-sim
description: Reproduce Avalon Flow screen and connection states with the isolated RPC simulator; capture screenshots, measure them and compare runs. Use for simulator rules, tapes, catalogue coverage and scenario work.
---

# Avalon Flow state simulator

The app is unchanged. A named, invented-data verify-kin host can answer normally or delay, fail, pace, drop, record, replay, or synthesize RPCs. Use [verify-kin](../verify-kin/SKILL.md) for the real client's driver and role setup.

## Run

1. Pick a fresh instance name or use the one assigned. Run `node scripts/kin-sim.ts --instance <name> up`. Keep the three printed origins separate. The control port is loopback only.
2. Run `node scripts/kin-sim.ts --instance <name> panel` to get the control page. Start with an exact RPC method and role; a first-match wildcard can shadow every other rule.
3. Drive the seeded client with `node scripts/kin-verify.ts --instance <name> as <person> web …`. Pairing and sign-in are still real. For capture and gallery commands see [the runbook](../../../docs/operations/kin-sim.md).
4. Record before opening the view whose streams need replay. Load the tape and enable a tape rule explicitly. An unmatched replay request does not silently call the real handler.
5. Clear rules and restore clock 1 when done inspecting. Always stop the named host with `node scripts/kin-sim.ts --instance <name> down`.

## Add a scenario

Use the shared `SimScenario` in `scripts/kin-sim/types.ts`. Put a default export under `scripts/kin-sim/scenarios/<area>/`. Only claim catalogue IDs actually shown by its role and state. Use seeded identities, `sim.rpc` and the scripted agent in setup. Pick a visible settle condition when a screen is not reliably idle.

## Fences

Use invented data and the scripted provider. Never use live hosts, real userdata, paid providers, or shared device sessions. Pass `--surface web` for browser-only capture; native work needs a separately authorized and bound device. Keep tapes and screenshots outside the checkout. Prove screen claims with the real client; a populated rule or fixture file proves only setup.
