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

This opens one headless browser for the hosted web brand review. It captures two
widths, audits every PNG for the machine name before writing it, and closes the
browser. Run `kin-sim down --instance NAME` when done. The sweep kit has brand
evidence only. Ordinary web captures also run the existing design kit.

The brand audit scans paint-visible DOM text, browser accessibility names,
browser title, and rendered image regions against upstream logos/icons. Image
matches are template candidates with coordinates/similarity, not an OCR verdict.
The sweep checks the bootstrap icon links and PWA manifest separately from the
page raster. It does not claim to inspect text painted inside arbitrary canvas
content, offscreen content, clipped images, browser/OS chrome pixels, or embedded
cross-origin frames. Legacy entries without provenance show “Brand unknown” in
the gallery; phone entries only claim a JS brand when Metro provenance is known.

## Desktop and phone

`node scripts/kin-sim/brand/copy.ts desktop` or `… copy.ts phone` prints the
full-brand copy and its provenance. Both use the unscoped, full rewrite. For
desktop packaging, use that copy's existing
`node scripts/build-desktop-artifact.ts --platform mac --target dir --arch arm64
--output-dir /absolute/output`. Inspect the application without launching it.
Electron Builder rejects shell-special characters in the staging path: give
`TMPDIR` a shell-safe path (a short local symlink to the external temp folder
works), not a path containing `&`.

For phone, follow the [existing phone recipe](../phone/README.md), but replace
its Metro command with this managed launcher (from the source checkout):

```sh
# Both terminals use these values, plus the normal bound device arguments.
export KIN_SIM_APP_ID=com.t3tools.t3code.dev
export KIN_SIM_PHONE_SCHEME=t3code-dev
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
