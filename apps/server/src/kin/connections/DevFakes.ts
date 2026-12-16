import type { KinOrgId, KinPersonId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import type * as HttpClient from "effect/http/HttpClient";

import type { ServerConfig } from "../../config.ts";
import type { KinMailDigester } from "../arrivals/mailDigest.ts";
import type { KinConnections } from "./ConnectionsService.ts";
import * as EgressGuard from "./EgressGuard.ts";
import * as Marking from "./marking.ts";

type Needs = ServerConfig | Path.Path | FileSystem.FileSystem;

/** Fake vendors in front of Kin's connections: the fake mailbox, tool server and decision model. */
export interface KinDevFakesShape {
  readonly egress: Layer.Layer<HttpClient.HttpClient, never, Needs>;
  /** Absent: the host's own small model judges tools, as without fakes. */
  readonly decisionModel?: Layer.Layer<Marking.KinDecisionModel, never, Needs> | undefined;
  /** Absent: the host's own small model writes the hourly mail digest. */
  readonly mailDigester?: KinMailDigester["Service"] | undefined;
  readonly connect: (owner: {
    readonly orgId: KinOrgId;
    readonly personId: KinPersonId;
  }) => Effect.Effect<void, never, KinConnections | Needs>;
}

let installed: KinDevFakesShape | undefined;

/**
 * Only code running in this process sets the fakes: a test's layer, or the kin-verify rig's own
 * server entry (`apps/server/scripts/kin-verify-server.ts`). The shipped server never imports a
 * fake, and no flag, variable or build channel can add one.
 */
export const installKinDevFakes = (fakes: KinDevFakesShape) => {
  installed = fakes;
};

export const KinDevFakes = Context.Reference<KinDevFakesShape | undefined>(
  "t3/kin/connections/KinDevFakes",
  { defaultValue: () => installed },
);

/** The connections' way out: the egress guard, or the fakes beneath it when a rig set them. */
export const egress = Layer.unwrap(
  Effect.map(KinDevFakes, (fakes) => fakes?.egress ?? EgressGuard.layer),
);

/** The host's small model, or the fake that judges the fake vendor's tools. */
export const decisionModel = Layer.unwrap(
  Effect.map(
    KinDevFakes,
    (
      fakes,
    ): Layer.Layer<
      Marking.KinDecisionModel,
      never,
      Needs | Layer.Services<typeof Marking.smallModelLayer>
    > => fakes?.decisionModel ?? Marking.smallModelLayer,
  ),
);

/** Signs the owner in to the fake mail accounts, when a rig set them. */
export const connectFakeAccounts = (owner: {
  readonly orgId: KinOrgId;
  readonly personId: KinPersonId;
}) => Effect.flatMap(KinDevFakes, (fakes) => fakes?.connect(owner) ?? Effect.void);
