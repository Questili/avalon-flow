# Run the Avalon Flow simulator on Android

Use OpenJDK 21, Gradle 9.4.1 from the Expo wrapper, and an x86_64 KVM host. The debug client compiles against Android 37 with Build Tools 37.0.0 and NDK 27.1.12297006. The emulator can run Android 36. The example uses the existing Google APIs image, which needs no account.

Run these commands from the source checkout in Bash.

```bash
source_checkout=$PWD
branded_checkout="${source_checkout}-kin"
android_run="$source_checkout/.t3/simandroid"
export ANDROID_HOME=/root/Android/Sdk
export ANDROID_USER_HOME="$android_run/android-user"
export ANDROID_AVD_HOME=/root/.android/avd
export GRADLE_USER_HOME="$android_run/gradle"
export KIN_SIM_BRAND_CACHE=/root/kin-work/sim-android-brand-cache
export EXPO_NO_DOTENV=1 EXPO_NO_TELEMETRY=1 APP_VARIANT=development EXPO_PUBLIC_KIN_ONLY=1
# An invented value for Expo Observe's embedded Android manifest check.
export KIN_EAS_PROJECT_ID=00000000-0000-4000-8000-000000000001
unset KIN_EXPO_OWNER KIN_UPDATES_URL KIN_UPDATES_CODE_SIGNING_CERT T3CODE_RELAY_URL
mkdir -p "$ANDROID_USER_HOME" "$ANDROID_AVD_HOME"
sdkmanager="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
avdmanager="$ANDROID_HOME/cmdline-tools/latest/bin/avdmanager"
emulator="$ANDROID_HOME/emulator/emulator"
adb="$ANDROID_HOME/platform-tools/adb"
serial=emulator-5562

# On a fresh SDK. On a shared SDK pass only the package names you are missing.
"$sdkmanager" --sdk_root="$ANDROID_HOME" 'platforms;android-37.0' \
  'build-tools;37.0.0' 'ndk;27.1.12297006' 'cmake;3.22.1' \
  'system-images;android-36;google_apis;x86_64' 'emulator' 'platform-tools'
"$emulator" -accel-check
printf 'no\n' | "$avdmanager" create avd --name Kin_Sim_Android \
  --package 'system-images;android-36;google_apis;x86_64' --device pixel_6

free -m
cat /proc/pressure/memory
vp i --frozen-lockfile
node scripts/kin-brand.ts --target "$branded_checkout"
cd "$branded_checkout"
vp i --frozen-lockfile
cd apps/mobile
EXPO_NO_GIT_STATUS=1 node node_modules/expo/bin/cli prebuild --clean --platform android --no-install
cd android
free -m
cat /proc/pressure/memory
CMAKE_BUILD_PARALLEL_LEVEL=4 ./gradlew :app:assembleDebug --console=plain --max-workers=4 \
  -Dorg.gradle.jvmargs=-Xmx4g -Pkotlin.compiler.execution.strategy=in-process \
  -PreactNativeArchitectures=x86_64
./gradlew --stop
```

Wait if `some avg60` exceeds 20. Finish the APK build before booting. Check that ports 5562 and 5563 are available. Use one emulator and keep its terminal open. If port 5037 has no adb server, start `"$adb" nodaemon server` in an owned terminal and record its PID.

```bash
free -m
cat /proc/pressure/memory
printf '%s\n' "$$" > "$android_run/emulator.pid"
date +%s > "$android_run/emulator.started"
exec env -u DISPLAY -u WAYLAND_DISPLAY "$emulator" -avd Kin_Sim_Android \
  -port 5562 -accel on -memory 4096 -cores 4 -gpu swiftshader \
  -no-window -no-audio -no-boot-anim -no-snapshot
```

Open a second terminal and set the same variables.

```bash
"$adb" -s "$serial" wait-for-device
until [ "$("$adb" -s "$serial" shell getprop sys.boot_completed | tr -d '\r')" = 1 ]; do
  sleep 1
done
printf 'Boot completed in %ss\n' "$(( $(date +%s) - $(cat "$android_run/emulator.started") ))"
"$adb" -s "$serial" install -r \
  "$branded_checkout/apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk"
cd "$source_checkout"
T3CODE_ENVIRONMENT_LABEL='Ambermill Studio test host' \
  node scripts/kin-sim.ts --instance simandroid up --seed lifecycle
```

Start Metro from the branded app directory in another owned terminal. Reuse the environment above and use an unused port.

```bash
cd "$branded_checkout/apps/mobile"
export EXPO_NO_METRO_LAZY=1 CI=1
export EXPO_METRO_CACHE_OUTPUT_DIR="$(mktemp -d "$android_run/metro-cache.XXXXXX")"
printf '%s\n' "$$" > "$android_run/metro.pid"
exec node node_modules/expo/bin/cli start --dev-client --scheme kin-dev --localhost --port 18186 --max-workers 3
```

Open the booted emulator with the T3 Device panel using `device_list` and `device_open`. Set `device` to a Bash array containing the exact `agentDevice.command`. If `quickStart` identifies it as a bound launcher, the path already pins the target. Otherwise include the returned target arguments. Use the same array for launch, taps, screenshots and session teardown.

```bash
"$adb" -s "$serial" reverse tcp:18186 tcp:18186
"${device[@]}" open com.gldroger.kin.dev \
  'kin-dev://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A18186&disableAutoLaunch=1&disableFab=1&disableOnboarding=1' \
  --no-test-ime
"${device[@]}" wait text 'Avalon Flow' 90000
cd "$source_checkout"
pair_output=$(node scripts/kin-verify.ts --instance simandroid phone pair --android --as owner)
IFS= read -r pairing_link <<< "$pair_output"
"${device[@]}" open com.gldroger.kin.dev "kin-dev:${pairing_link#*:}" --no-test-ime
unset pairing_link pair_output
"${device[@]}" wait text 'Chief of staff' 35000
```

Wait for Metro to load the app before opening the pairing link. The owner link uses `10.0.2.2` to reach the fixture server. Check for seeded Chats and an owner phone connection in `kin-sim state` before capturing. If the emulator is missing from `device_list`, record the discovery result and stop the walk.

Expo Observe reads the project ID from the APK's embedded `assets/app.config`. Supplying the invented UUID only to Metro leaves an already built APK unable to start. The branded config's default Observe endpoint is `https://observe.invalid`, and updates stay disabled without the signing certificate.

## Run existing phone recipes

Use a dedicated output directory for each renderer. Install Tesseract for `--audit-host` and NumPy and Pillow for the measuring kit. Run the Metro command below in place of the direct Expo command above when you want the runner to write a brand receipt. Keep the same local UUID and build environment.

```bash
export KIN_SIM_PHONE_PLATFORM=android KIN_SIM_PHONE_METRO_HOST=127.0.0.1
export KIN_SIM_APP_ID=com.gldroger.kin.dev KIN_SIM_PHONE_SCHEME=kin-dev KIN_SIM_METRO_PORT=18186
export KIN_SIM_ANDROID_RENDERER=SwiftShader
export KIN_SIM_METRO_RECEIPT="$KIN_SIM_BRAND_CACHE/android-metro-receipt.json"
node scripts/kin-sim/brand/metro.ts
```

In a second terminal, use the same environment and a JSON array for `KIN_SIM_AGENT_DEVICE`. A launcher that Device panel identifies as bound needs only the path in that array.

```bash
export KIN_SIM_AGENT_DEVICE='["/absolute/bound/agent-device"]'
node scripts/kin-sim.ts capture phone connect --name simandroid --cold
node scripts/kin-sim.ts capture --surface phone --reuse-instance simandroid \
  --out /absolute/external/captures --resume --audit-host --no-gallery \
  --poses light-normal,dark-normal --only chat-messages.attachments-documents
node scripts/kin-sim.ts capture phone disconnect --name simandroid
```

The phone runner uses Android's host alias for pairing and the adb reverse address for Metro. Android screenshots retain their device pixel size. The measuring kit converts native accessibility rectangles to the same units as React Native and checks the rendered safe area, theme and font multiplier. The plan reports a refusal when a recipe requires inaccessible iOS-specific state, such as an expanded AX value, a Compose tab badge identifier, or an iOS Alert role.

Sign out of the disposable connection and close the Device panel session. Stop the simulator using `node scripts/kin-sim.ts --instance simandroid down`. Remove the Metro reverse mapping with `"$adb" -s "$serial" reverse --remove tcp:18186`. Stop the captured Metro and emulator PIDs and the adb server PID only if you started it.
