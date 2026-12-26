import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { agentFenceSwitchedOn } from "./switch.ts";

// Installers can finish together. Only the host's checkout, home and system tools
// are trusted for the copy, never a provider's launch environment.
export const makeFenceToolSync = Effect.gen(function* () {
  const host = yield* HostProcess.Environment;
  if ((yield* HostProcess.Platform) !== "linux" || !agentFenceSwitchedOn(host)) {
    return Effect.succeed(true);
  }
  const path = yield* Path.Path;
  const checkout = host.AVALON_CHECKOUT;
  if (!checkout || !path.isAbsolute(checkout)) return Effect.succeed(false);
  const home = yield* HostProcess.HomeDirectory;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const gate = yield* Semaphore.make(1);
  const command = ChildProcess.make(
    "/bin/bash",
    [path.join(checkout, "ops", "avalon", "host", "update.sh"), "--sync-tools"],
    {
      cwd: home,
      env: { HOME: home, PATH: "/usr/bin:/bin" },
      extendEnv: false,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    },
  );
  return gate.withPermit(
    spawner.exitCode(command).pipe(
      Effect.map((code) => Number(code) === 0),
      Effect.timeout("2 minutes"),
      Effect.orElseSucceed(() => false),
    ),
  );
});
