# Paired web captures

Run against the disposable `w5races` lifecycle instance, not a personal or shared host.
Tesseract and the headless Chromium used by `kin-verify` must be installed. The output
parent must already exist. Use a fresh path each time.

```sh
node scripts/kin-sim.ts up --instance w5races
trap 'node scripts/kin-sim.ts down --instance w5races' EXIT
node scripts/kin-sim.ts --instance w5races multi --out /absolute/path/to/new-run
# Add --only edit-task,edit-deal or --width 390 to iterate.
```

The runner requires the checkout's branded web build, the invented simulator host label,
and the two distinct browser-session cookies. It opens one Chromium with two isolated
contexts per pose. A fresh browser session can be issued before navigating any document,
so the cold recipe starts with authentication but no application cache.

Recipes live in [`scenarios/_multi/`](../scenarios/_multi/). Each phase is a sync point:
optional preparation, actor A and actor B's ordered action lists (run concurrently),
an optional post-action barrier, then both witnesses and images. Use `different` to check
the same positive anchor before the causative action and at the named result. A missing
anchor beforehand is a neighbouring-state control, not a replay of the entire journey
with an actor removed.

Use the wire gate only to order two real writes. It queues one outbound request, forwards
the other traffic unchanged and releases that request only at the declared barrier. Do
not replace a result to simulate a winner. Keep run receipts small; never record cookies,
headers or full frames in `note`. The recovery recipes use the simulator's own down/up
commands and keep both browser contexts open.

Each `<scenario>/<width>/<phase>/{a,b}.png` has passed host-name OCR. Read that pose's
`run.json` first: a failed witness can leave diagnostic pictures, but it does not accept
the pose. These paired light-mode images are not four-pose catalogue or design-kit coverage.
