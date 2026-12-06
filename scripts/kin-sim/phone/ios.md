# Run the branded Avalon Flow development client on iPhone

Use an authorized, dedicated iOS Simulator. This builds **Avalon Flow Dev**
(`com.gldroger.kin.dev`, `kin-dev`) with the Avalon Flow development icon. It
installs beside stock T3 Code without an Apple signing identity, an Expo
account, or updates. The simulator's default ad hoc signature carries the
Keychain entitlement. Turning signing off entirely lets the app boot but
breaks secure storage and pairing. This does not install or verify the signed
store app.

## Build once

Run from the source checkout in Bash. Keep the copy, dependencies, Pods,
DerivedData and temporary files on an external drive. On this Mac, keep more
than 15 GiB free on the system disk; check before and during the build. Run one
build at a time, with no more than six Xcode jobs. Retry with fewer jobs if
memory pressure kills the build.

```bash
source_checkout=$PWD
work='/Volumes/Files & Device Backups/kin-work/iphone-branded'
export PATH="$HOME/.local/share/vite-plus/js_runtime/node/26.13.1/bin:$HOME/.local/share/vite-plus/fallback-bin:$PATH"
export TMPDIR='/Volumes/Files & Device Backups/kin-work/tmp/iphone-branded'
export KIN_SIM_BRAND_CACHE="$work/brand-cache"
export CP_HOME_DIR="$work/cocoapods" CP_CACHE_DIR="$work/cocoapods/cache"
export XDG_CACHE_HOME="$work/xdg-cache" EXPO_HOME="$work/expo"
mkdir -p "$work" "$TMPDIR"
# This UUID is local fixture data for Expo Observe, not an Expo project you own.
if [[ ! -s "$work/expo-project-id" ]]; then uuidgen | tr A-Z a-z > "$work/expo-project-id"; fi
export KIN_EAS_PROJECT_ID="$(cat "$work/expo-project-id")"
export APP_VARIANT=development EXPO_PUBLIC_KIN_ONLY=1 EXPO_NO_DOTENV=1 EXPO_NO_TELEMETRY=1
export EXPO_OFFLINE=1 EXPO_NO_GIT_STATUS=1 EXPO_PUBLIC_OTLP_TRACES_URL=https://traces.invalid CI=1
unset KIN_APPLE_TEAM_ID KIN_EXPO_OWNER KIN_UPDATES_URL KIN_UPDATES_CODE_SIGNING_CERT
unset T3CODE_RELAY_URL VITE_T3CODE_RELAY_URL T3CODE_IOS_PERSONAL_TEAM
df -g /System/Volumes/Data "$work"

# This runs kin-brand.ts on a copy and installs that copy's locked dependencies.
branded_checkout="$(node scripts/kin-sim/brand/copy.ts phone | jq -er .root)"
cd "$branded_checkout/apps/mobile"
node node_modules/expo/bin/cli prebuild --clean --platform ios --no-install

# The existing rewrite replaces the release icons, but development still selects
# T3's blue icon and splash. Restage the existing Avalon Flow assets in the
# generated project only; don't change app.config.ts, the stock assets, or the
# branding rules. Build 9100 marks this simulator build for the capture gate.
native=ios/AvalonFlowDev
stock_assets="$(mktemp -d "$work/prebuild-stock.XXXXXX")"
mv "$native/app-icon.icon" "$stock_assets/"
ditto "$branded_checkout/assets/prod/app-icon.icon" "$native/app-icon.icon"
splash="$native/Images.xcassets/SplashScreenLogo.imageset"
for file in "$splash/"*.png; do
  pixels="$(sips -g pixelWidth "$file" | awk '/pixelWidth/{ print $2 }')"
  sips -z "$pixels" "$pixels" "$branded_checkout/assets/prod/black-ios-1024.png" --out "$file"
done
plutil -replace CFBundleVersion -string 9100 "$native/Info.plist"

cd ios
pod install
xcodebuild -workspace AvalonFlowDev.xcworkspace -scheme AvalonFlowDev \
  -configuration Debug -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$work/derived" -jobs 6 ARCHS=arm64 ONLY_ACTIVE_ARCH=NO \
  CODE_SIGNING_ALLOWED=YES COMPILER_INDEX_STORE_ENABLE=NO build
```

Reuse `$work/derived/Build/Products/Debug-iphonesimulator/AvalonFlowDev.app`
with the same native inputs. Do not rebuild just to take new pictures. After
`device_list` and `device_open` for the authorized iPhone, the bound
`agent-device apps` shows whether `com.gldroger.kin.dev` is already installed.
If needed, use `xcrun simctl install "$device_id" "$app_path"` with the device ID
returned by Device panel. All launches, settings changes and screenshots go
through the bound launcher, not simctl.

## Pair, capture, and sign out

Before capturing, inspect the installed launcher icon and verify that About
shows build 9100. Use the same invented Expo project ID and offline, no-dotenv
environment for Metro. From the source checkout, start the fixture and one managed Metro using
unused ports. The managed launcher serves the branded JavaScript from its own
copy and records a live receipt. Do not reuse a stock Metro process.

```bash
cd "$source_checkout"
export KIN_SIM_PHONE_BUILD=avalon-flow-ios-dev
export KIN_SIM_METRO_PORT=18586
export KIN_SIM_METRO_RECEIPT="$work/metro-18586.json"
export KIN_SIM_AGENT_DEVICE='["/absolute/bound/agent-device"]'
T3CODE_ENVIRONMENT_LABEL='Ambermill Studio test host' \
  KIN_VERIFY_HEADLESS=1 node scripts/kin-sim.ts --instance simbrand up
# In an owned terminal with the same environment; stop with Ctrl-C when done:
node scripts/kin-sim/brand/metro.ts
```

If the native app boots with an empty stylesheet, use the existing [JavaScript
manifest adapter](README.md) on a second unused loopback port. In the capture
terminal, point `KIN_SIM_PHONE_MANIFEST_PORT` to that port, not to another
Metro server.

```bash
node scripts/kin-sim.ts capture phone connect --name simbrand --cold
node scripts/kin-sim.ts capture --surface phone --reuse-instance simbrand \
  --only settings.phone-about --resume --audit-host --out /absolute/external/run
node scripts/kin-sim.ts coverage /absolute/external/run
node scripts/kin-sim.ts capture phone disconnect --name simbrand
node scripts/kin-sim.ts --instance simbrand down
```

On the first cold launch, iOS may ask to open “Avalon Flow Dev” before Metro
can load. Accept that confirmation with the bound launcher's `alert accept`,
wait for the branded shell, then run `capture phone connect --name simbrand`.

Use the bound launcher to restore light appearance and Large (normal) text,
then close this Device panel session. Stop your Metro and, if used, manifest
adapter. The branded app can stay installed. Keep pictures outside the repo
and run the host-name audit before retaining any extra pictures.
