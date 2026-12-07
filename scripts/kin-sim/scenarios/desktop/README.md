# Branded desktop capture

List recipes and explicit exclusions without a simulator, desktop session, or files:

```sh
node scripts/kin-sim.ts capture --surface desktop --plan
```

The development launcher is **offscreen only**. Its brand is the Avalon Flow teammate shell
(`kin-desktop:on`), not the stock T3 Code shell. The product connects to a named, seeded simulator
using its normal URLs, credentials, and Electron preload. Renderer captures use the same
viewport witnesses and measuring kit as web. The capture also requires the state-specific text
in the PNG itself. Native chrome, OS dialogs, menus, and notifications do not become screenshots
by being listed or by reading their Electron data.

## On a dedicated GUI desktop, when cleared to launch Electron

Run these commands from the checkout. Do not add the execution flag to a run on a shared desktop.
The offscreen launch was tested with a stub after foreground launch was revoked; its real compositor
and capture path still need this smoke run.

```sh
export TMPDIR="/Volumes/Files & Device Backups/kin-work/tmp/DESKTOP"
mkdir -p "$TMPDIR"
build_root="$(mktemp -d "$TMPDIR/avalon-build-XXXXXX")"
brand_copy="$build_root/source"
node scripts/kin-brand.ts --target "$brand_copy"
(cd "$brand_copy" && vp i)
(cd "$brand_copy/apps/desktop" && vp pack)
node apps/desktop/scripts/ensure-electron-runtime.mjs
node scripts/kin-sim.ts up --instance hdesk --seed lifecycle
trap 'node scripts/kin-sim.ts down --instance hdesk' EXIT
node scripts/kin-sim.ts --instance hdesk capture --surface desktop \
  --execute-on-isolated-desktop --scratch "$TMPDIR" --brand-copy "$brand_copy" \
  --out "$TMPDIR/desktop-smoke" --only desktop.kin-shell.join --pose light-1120
```

Check that the application did not appear or activate before continuing. Verify the witness,
screenshot and kit in the manifest. The launcher checks shell requirements, not a build receipt.
Desktop captures omit brand provenance and the gallery labels it unknown. For a serial four-pose run, repeat capture with a new
output directory and without `--only` or `--pose`. Run `down` once finished (the shell trap is a
backstop). `tesseract` is required; PNGs that fail either the machine-name check or the state
witness are never promoted from staging into the run.

The branding step is the repository's full source-copy transform, as used for an Avalon Flow
artifact; `vp pack` stops before packaging, signing, publishing, or installing a desktop product.
The brand cache can share the **full** transformed source by commit, then build the desktop
bundle there in a serialized phase. A web-only scoped copy cannot replace this input:
`brandedDesktop` rejects it. Do not share Chromium homes, profiles, or saved settings.
