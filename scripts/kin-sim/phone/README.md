# Capture the native Avalon Flow development client

For proof, use the [branded iPhone simulator build](ios.md). Stock iOS captures
are diagnostic only, even with a branded Metro bundle. For Android, see
[the Android recipe](android.md).

On a dedicated iOS Simulator, open the device in the T3 Device panel. Export
the **exact** command from `device_open` as an array, not a shell command. A
bound launcher needs only its path. These are the stock-client settings:

```sh
export KIN_SIM_AGENT_DEVICE='["/absolute/bound/agent-device","--platform","ios","--udid","…","--config","…","--session","…"]'
export KIN_SIM_PHONE_BUILD=unbranded
export KIN_SIM_METRO_PORT=18176
export KIN_SIM_PHONE_MANIFEST_PORT=18177
KIN_VERIFY_HEADLESS=1 node scripts/kin-sim.ts --instance simphone up
```

In a terminal you own, start Metro **from `apps/mobile`**. The relative
Uniwind entry resolves from the process working directory, not the Expo project
argument. Use an unused port and record the PID. The separate transform cache
doesn't clear the cache owned by other Metro processes.

```sh
cd apps/mobile
export APP_VARIANT=development EXPO_PUBLIC_KIN_ONLY=1 EXPO_NO_DOTENV=1 EXPO_NO_TELEMETRY=1
export EXPO_NO_METRO_LAZY=1 CI=1
export EXPO_METRO_CACHE_OUTPUT_DIR="$(mktemp -d /private/tmp/simphone-metro.XXXXXX)"
echo "Metro PID $$, port $KIN_SIM_METRO_PORT"
exec node node_modules/expo/bin/cli start --dev-client --scheme t3code-dev \
  --localhost --port "$KIN_SIM_METRO_PORT"
```

In a second terminal, run the loopback manifest adapter. If the stock Expo
manifest produces a working native screen, omit the adapter and unset
`KIN_SIM_PHONE_MANIFEST_PORT`. With the installed iOS development client and
Expo SDK 58.0.26 seen in this pass, the bytecode bundle loaded the app with an
empty Uniwind stylesheet. The adapter leaves the bundle on the same Metro,
keeps its other options, and requests JavaScript instead of Hermes bytecode.
It never proxies Avalon Flow pairing or API traffic.

```sh
node scripts/kin-sim/phone/metro-manifest.ts "$KIN_SIM_METRO_PORT" "$KIN_SIM_PHONE_MANIFEST_PORT"
```

From the checkout root:

```sh
node scripts/kin-sim.ts capture phone connect --name simphone --cold
node scripts/kin-sim.ts capture phone connect --name simphone --as teammate
node scripts/kin-sim.ts capture phone prove --name simphone --out /absolute/outside-checkout/powers
node scripts/kin-sim.ts --instance simphone capture --surface phone \
  --reuse-instance simphone --out /absolute/outside-checkout/run --resume
```

The connect command pairs over the real app, then checks the fixture's
reported phone socket and seeded role. Use `--as owner|co-owner|lead|teammate`
to change roles. During sign-out it gives the fixture team its own invented
name through an isolated directory rule. This keeps other saved fixture
connections to the default team name out of the sign-out group. It only
confirms when the app names the single fixture host, never when it lists other
computers; the directory rule is removed afterward. During a first cold bundle
allow time for Metro; a blank screen is not a successful UI check. The capture
runner uses a named, disposable simulator; rules are reset between poses, but
stateful setups can leave records in that simulator. Start a fresh fixture if
a case needs pristine data. The device cannot run poses concurrently.

A native scenario needs a real deep link and a visible settle text, or an
explicit override. Recipes can resolve an invented fixture's identifier after
setup, drive a native long press, then trigger a simulator fault after the UI
steps. Prefer visible state-specific text; a native spinner or other AX-hidden
host can use a rendered witness alongside the route anchor. If an on-screen
state also occurs without the intended fault, name the required simulator
rule hit in the recipe. Prose isn't executable, and an idle screen isn't evidence.
Capture writes each accepted native pose only after the witness, requested
appearance and text size, and measuring kit have passed. Branded iPhone poses
also require the managed branded Metro receipt, the installed app's identity
from iOS, and `--audit-host`. Each new pose records the native build variant
separately from Metro's JavaScript provenance. Motion scenarios include
phone-kit analysis. `--resume` skips validated poses and retains other
surfaces; use a new directory to switch native builds or Metro sources. Specify `--surface phone` independently of web so that
the serial device is not tied to the browser hosts. `--only` accepts a
comma-separated list of scenario IDs. To walk the default pose first, add
`--poses light-normal`; omit it on the resume command to fill all other poses.
Generate the per-scenario ledger with
`node scripts/kin-sim.ts capture phone report --out /absolute/outside-checkout/run`.

Before closing the device, remove only the fixture connection:

```sh
node scripts/kin-sim.ts capture phone disconnect --name simphone
node scripts/kin-sim.ts --instance simphone down
```

Restore any device settings you changed with the bound launcher. Stop the
Metro and manifest processes you started, then call `device_close`. Do not
reset the simulator, delete its keychain, or remove an unrelated saved host.
Keep screenshots, measurements, recordings and tapes outside the repository.
