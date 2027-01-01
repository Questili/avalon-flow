import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import type * as HttpClient from "effect/http/HttpClient";

import type { ServerConfig } from "../../config.ts";
import type { AvalonMailDigester } from "../arrivals/mailDigest.ts";
import type { OwnMailSorter } from "../arrivals/ownMailWatch.ts";
import type { BillCandidateReader } from "../bills/billMail/readBillCandidate.ts";
import type { MailReader } from "../spaceEngine/feeds/readMeaning.ts";
import type { AvalonConnections } from "./ConnectionsService.ts";
import * as EgressGuard from "./EgressGuard.ts";
import * as Marking from "./marking.ts";

type Needs = ServerConfig | Path.Path | FileSystem.FileSystem;

/** Fake vendors in front of Avalon's connections: the fake mailbox, tool server and decision model. */
export interface AvalonDevFakesShape {
  readonly egress: Layer.Layer<HttpClient.HttpClient, never, Needs>;
  /** Absent: the host's own small model judges tools, as without fakes. */
  readonly decisionModel?: Layer.Layer<Marking.AvalonDecisionModel, never, Needs> | undefined;
  /** Absent: the host's own small model writes the hourly mail digest. */
  readonly mailDigester?: AvalonMailDigester["Service"] | undefined;
  /** Absent: the host's own small model says which own mail its person asked to hear about. */
  readonly ownMailSorter?: OwnMailSorter["Service"] | undefined;
  readonly billCandidateReader?: BillCandidateReader | undefined;
  /** Absent: the host's own small model reads a Space's mail by meaning. */
  readonly mailReader?: MailReader | undefined;
  readonly connect: (owner: {
    readonly orgId: AvalonOrgId;
    readonly personId: AvalonPersonId;
  }) => Effect.Effect<void, never, AvalonConnections | Needs>;
}

let installed: AvalonDevFakesShape | undefined;

/**
 * Only code running in this process sets the fakes: a test's layer, or the avalon-verify rig's own
 * server entry (`apps/server/scripts/avalon-verify-server.ts`). The shipped server never imports a
 * fake, and no flag, variable or build channel can add one.
 */
export const installAvalonDevFakes = (fakes: AvalonDevFakesShape) => {
  installed = fakes;
};

export const AvalonDevFakes = Context.Reference<AvalonDevFakesShape | undefined>(
  "t3/avalon/connections/AvalonDevFakes",
  { defaultValue: () => installed },
);

/** The connections' way out: the egress guard, or the fakes beneath it when a rig set them. */
export const egress = Layer.unwrap(
  Effect.map(AvalonDevFakes, (fakes) => fakes?.egress ?? EgressGuard.layer),
);

/** The host's small model, or the fake that judges the fake vendor's tools. */
export const decisionModel = Layer.unwrap(
  Effect.map(
    AvalonDevFakes,
    (
      fakes,
    ): Layer.Layer<
      Marking.AvalonDecisionModel,
      never,
      Needs | Layer.Services<typeof Marking.smallModelLayer>
    > => fakes?.decisionModel ?? Marking.smallModelLayer,
  ),
);

/** Signs the owner in to the fake mail accounts, when a rig set them. */
export const connectFakeAccounts = (owner: {
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
}) => Effect.flatMap(AvalonDevFakes, (fakes) => fakes?.connect(owner) ?? Effect.void);
