# Simulator build identity

Run `node scripts/kin-sim.ts up --instance NAME` from the source checkout.
The host runs from a disposable Avalon Flow copy prepared by the same
`kin-brand.ts --scope web --scope host` rules as the source-built host. The
web bundle is a production-mode build with `VITE_KIN_WEB_ONLY=1`, checked by
`kin-served-brand.ts`. Vite Preview serves those bytes, not transformed source,
and reuses the isolated dev host's API/WebSocket proxy. The server still uses
verify-kin's scripted agents, fake integrations, isolated memory and test
clock. No production server, desktop app or native client is started by `up`.

`up --unbranded` serves the original coding-enabled development build. The web
capture runner defaults to the branded host; `capture --surface web
--unbranded` makes its own unbranded hosts. For a reused instance, the manifest
records that instance's actual variant. Stop an instance before changing its
variant. Resume does not credit captures from the other web build or from an
older source commit or branding-input digest.

The cache lives under `/Volumes/Files & Device Backups/kin-work/brand-cache/`.
A source commit, branding bytes, scopes, Node runtime and platform identify one
copy. A new key builds into private staging and only publishes after install and
validation. A killed build can leave a `.building` lock: only after confirming
its recorded PID is gone, remove that lock and rerun. Do not edit finished build
copies or put credentials in them. No cache is committed.

## Brand review

```sh
node scripts/kin-sim/brand/sweep.ts NAME /absolute/new/output-directory
```

This opens one headless browser for the scoped host web brand review. It captures two
widths, audits every PNG for the machine name before writing it, and closes the
browser. Run `kin-sim down --instance NAME` when done. The sweep kit has brand
evidence only. Ordinary web captures also run the existing design kit.

The brand audit scans paint-visible DOM text, accessibility names, link targets,
the document title, screenshot pixels (local Tesseract), and rendered regions
for known upstream logos and icons. Link receipts omit query and fragment.
Tesseract also guards the saved PNGs against the machine name: the sweep reuses
that transcript and stores only matched brand terms, not the full OCR output.
OCR can miss small or low-contrast type; logo matches are template candidates.
The sweep separately checks the bootstrap icon links and PWA manifest. It does
not scan offscreen content or browser/OS chrome.

Pass a comma-separated list of IDs, for example
`profile-devices,stored-device-labels,computer-appearance,connection-diagnosis,boot-failure`.
The deep scenarios in [scenarios/_brand](../scenarios/_brand/) require an
Avalon Flow host build. They drill into Profile and This computer settings, use
an isolated teammate browser session, and exercise hosted-server or
browser-level faults. See each pose's `kit.json` for source (DOM, OCR, link,
title, image) and state evidence. Some cases use explicitly labelled fixtures,
including stored device labels and the scoped provider callback renderer; they
do not prove real phone binaries, OAuth, or relay services. The exploratory
`sidebar-disk` and `provider-disabled` probes are opt-in until their
controls are reproducible. The
synthetic connection diagnosis runs at 390 only; the wide client's saved row
did not expose the same Details control.

Legacy entries without provenance show “Brand unknown” in the gallery; phone
entries only claim a JS brand when Metro provenance is known.

## Desktop and phone

`node scripts/kin-sim/brand/copy.ts desktop` or `… copy.ts phone` prints the
full-brand copy and its provenance. Both use the unscoped, full rewrite. For
desktop packaging, use that copy's existing
`node scripts/build-desktop-artifact.ts --platform mac --target dir --arch arm64
--output-dir /absolute/output`. Inspect the application without launching it.
Electron Builder rejects shell-special characters in the staging path: give
`TMPDIR` a shell-safe path (a short local symlink to the external temp folder
works), not a path containing `&`.

For iPhone proof, use the [branded native build and managed Metro](../phone/ios.md).
To diagnose differences with stock native assets, follow the [phone recipe](../phone/README.md)
and replace its Metro command with this managed launcher (from the source checkout):

```sh
# Both terminals use these values, plus the normal bound device arguments.
export KIN_SIM_PHONE_BUILD=unbranded
export KIN_SIM_METRO_PORT=18176
export KIN_SIM_METRO_RECEIPT=/absolute/new/path-for-metro.json
node scripts/kin-sim/brand/metro.ts
```

Then use the existing manifest adapter if needed and the usual connection and
capture commands. Stop Metro with Ctrl-C in its terminal. `metro.ts --unbranded`
is the stock-JS variant. The capture records the Metro build's brand and
`EXPO_PUBLIC_KIN_ONLY` when the declared managed Metro session is live. That is
JS bundle provenance, not proof of what native assets the installed app has.

Metro changes the JS copy, marks, JS assets and Kin-only routes. The installed
development client's bundle id and scheme do not change. Its launcher icon,
home-screen name, native launch screen, signing and entitlements only change
with a separately built and installed branded native app. Do not substitute
the branded bundle id or scheme in the device command for a stock dev client.
