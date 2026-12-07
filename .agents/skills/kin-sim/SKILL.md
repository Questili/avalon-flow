---
name: kin-sim
description: Reproduce Avalon Flow states with an isolated RPC simulator; capture measured pictures and distinguish declared recipes from proven states. Use for simulator faults, tapes, catalogue accounting, or scenario work.
---

# Avalon Flow state simulator

Use the real client on a named, invented-data host. [The runbook](../../../docs/operations/kin-sim.md) has the commands, capture requirements, and surface limits.

1. Start `node scripts/kin-sim.ts --instance <name> up`. This defaults to the verified, branded web build. Use the app's web origin for sign-in and the separate, loopback control origin for the panel. Use [verify-kin](../verify-kin/SKILL.md) to drive seeded roles.
2. Match a specific RPC and person first. Rules can delay, fail, pace, replay, synthesize or hang a response. To replay, record before opening the view, then load the tape and enable a tape rule. An unmatched replay request does not silently call the live handler.
3. Put a `SimScenario` under `scripts/kin-sim/scenarios/<area>/`. Name only the state its role and route can actually show. Use the shared step and witness vocabulary, and give the intended pose an anchor that fails on the recipe's unchanged base route. A generic heading or settle label that passes on the base records an unproven pose. A setup-created chat ID uses the live Chats inbox as its pre-setup base; check `witnessControls.baseScreen` and the separate rules-off verdict.
4. Capture with `capture --surface web --only <id> --audit-host --out <new-dir>`. All four web poses are required for proof. `coverage <run-dir>` and the gallery separate catalogued, authored, executable and proven; do not use authored counts or one picture as coverage evidence. Check the manifest for unproven and unavailable poses, and the kit for measurements and design candidates. `--web-poses light-1440` is diagnostic only. `faults.chat-device-offline-nav-reload` records a known bug and is unavailable under the default headless shell; it needs full Chrome via `KIN_VERIFY_CHROME`, and its witness flips to the surviving chat once the app stops reloading.
5. Clear rules and restore clock 1 when inspecting manually. Stop the named host with `node scripts/kin-sim.ts --instance <name> down`. A reused web host must be clean and read-only; a stock host needs explicit `--unbranded` and cannot produce accepted evidence.

Use invented data and the scripted provider only. Never connect a live host, use real userdata, call paid models, or reuse someone else's device or browser session. Default to web. Desktop proof uses the branded Electron shell on an owned Xvfb display. The runbook has the build and capture commands. Phone capture requires a separate authorized device. For iPhone proof use the [branded development client](../../../scripts/kin-sim/phone/ios.md), managed branded Metro and `--audit-host`. Stock and legacy poses are diagnostic only. This does not verify the signed store binary or a web-style differential witness. Keep tapes and pictures outside the checkout.
