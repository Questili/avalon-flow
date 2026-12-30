import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import * as TestProviderHost from "@t3tools/provider-testing/TestProviderHost";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import {
  antigravitySeatProfile,
  antigravityProfiles,
} from "../../avalon/lead/turn/providers/antigravitySeatProfile.ts";
import { resolveAntigravityInstanceDirectories } from "../antigravityAuthSupport.ts";
import * as AntigravityUsage from "./AntigravityUsage.ts";

const platform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);

it.layer(
  AntigravityUsage.layer.pipe(
    Layer.provideMerge(TestProviderHost.layer().pipe(Layer.provide(platform))),
    Layer.provideMerge(platform),
  ),
)("Antigravity usage and company seats", (it) => {
  it.effect("counts an allowed instance's seat profile and leaves an off instance's unread", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const host = yield* ProviderHost.ProviderHost;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-ag-usage-home-" });
      const profileOf = (id: string) =>
        resolveAntigravityInstanceDirectories(
          host.paths.stateDir,
          ProviderInstanceId.make(id),
        ).pipe(Effect.map((directories) => directories.profile));
      const on = yield* profileOf("antigravity-on");
      const off = yield* profileOf("antigravity-off");
      for (const profile of [on, off].flatMap(antigravityProfiles))
        for (const directory of [profile, antigravitySeatProfile(profile)])
          yield* fs.makeDirectory(path.join(directory, "antigravity-acp", "conversations"), {
            recursive: true,
          });
      // The scan reports real paths, and a Mac's temp folder is behind a link.
      const [realOn, realOff] = [yield* fs.realPath(on), yield* fs.realPath(off)];
      const scanned = yield* (yield* AntigravityUsage.AntigravityUsage).scan({
        instances: [
          {
            instanceId: ProviderInstanceId.make("antigravity-on"),
            config: undefined,
            environment: { ANTIGRAVITY_DATA_DIR: path.join(home, "none") },
            configured: true,
          },
        ],
        unreadInstanceIds: [ProviderInstanceId.make("antigravity-off")],
        windowStartMs: 0,
        retentionCutoffMs: 0,
      });
      const read = (profile: string) =>
        scanned.some((scan) => scan.dir.startsWith(`${profile}${path.sep}`));
      for (const profile of antigravityProfiles(realOn))
        expect([read(profile), read(antigravitySeatProfile(profile))]).toEqual([true, true]);
      for (const profile of antigravityProfiles(realOff))
        expect([read(profile), read(antigravitySeatProfile(profile))]).toEqual([false, false]);
    }),
  );
});
