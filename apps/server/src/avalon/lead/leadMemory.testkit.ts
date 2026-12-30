import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { Services as AvalonServices } from "../AvalonServer.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import { MemoryConfig } from "../memory/MemoryConfig.ts";
import * as SecretScan from "../memory/secretScan.ts";
import * as Memory from "../memory/Memory.ts";
import * as MemoryWriter from "../memory/MemoryWriter.ts";
import * as BlobStore from "../storage/BlobStore.ts";
import * as ScopedMarkdownMemory from "../storage/ScopedMarkdownMemory.ts";
import * as ScopedMemoryStore from "../storage/ScopedMemoryStore.ts";
import type { SaveInput } from "../triggers/avalonSchedules.ts";
import { recordingSchedules } from "../triggers/avalonSchedules.testkit.ts";
import * as LeadMemory from "./LeadMemory.ts";

/** `LeadMemory` and its writer as `lead/layer.ts` builds them, over an empty store in `root`. */
export const emptyLeadMemory = (input: {
  readonly orgId: AvalonOrgId;
  readonly root: string;
  readonly services: Context.Context<AvalonServices>;
  /** Every schedule saved; the host's own task for it isn't made. */
  readonly saves: SaveInput[];
}) =>
  LeadMemory.layer.pipe(
    Layer.provide(recordingSchedules(input.saves, [])),
    Layer.provide(MemoryWriter.layer),
    Layer.provide(LeadMemory.authority),
    Layer.provide(SecretScan.layer),
    Layer.provide(Layer.succeed(MemoryWriter.MemoryWriterHooks, { notify: () => Effect.void })),
    Layer.provide(Memory.layer),
    Layer.provide(MemoryCache.layer),
    Layer.provide(Layer.succeed(Memory.MemoryRecoveryHooks, { notify: () => Effect.void })),
    Layer.provide(ScopedMemoryStore.layer),
    Layer.provide(ScopedMarkdownMemory.layer),
    Layer.provide(BlobStore.layer(`${input.root}/blobs`)),
    Layer.provide(
      Layer.succeed(MemoryConfig, {
        baseDirectory: input.root,
        repositories: [{ orgId: input.orgId, path: "memory", repoUrl: "unused" }],
      }),
    ),
    Layer.provide(Layer.succeedContext(input.services)),
    Layer.provide(NodeCrypto.layer),
  );
