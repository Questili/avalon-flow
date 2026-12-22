import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { ClientStoryState } from "../../testkit/story/Runner.ts";
import * as Story from "../../testkit/story/Story.ts";
import * as EnvironmentSupervisor from "./supervisor.ts";

const { Connection } = Story;

describe("EnvironmentRegistry registrations (Avalon Flow)", () => {
  // Avalon Flow keeps a screen's answers while the supervisor stays, and reads afresh on a new one.
  it.effect(
    "keeps one supervisor through everyday events; only a new registration replaces it",
    () => {
      const lan = "http://192.168.1.70:3773";
      const tailnet = "http://100.101.102.70:3773";
      const box = Story.Host.define("env-avalon-registration", {
        label: "Studio Mac",
        httpBaseUrl: lan,
        aliasOrigins: [tailnet],
        // Every session's config advertises both addresses, as a real host does after a restart.
        serverConfig: {
          directEndpoints: [
            { kind: "lan", httpBaseUrl: lan },
            { kind: "tailnet", httpBaseUrl: tailnet },
          ],
        },
      });
      const supervisorOf = (state: ClientStoryState) =>
        state.registry().run(box.environmentId, EnvironmentSupervisor.EnvironmentSupervisor);
      let first: EnvironmentSupervisor.EnvironmentSupervisor["Service"] | undefined;
      const rows: Array<readonly [string, boolean]> = [];
      const row = (event: string) =>
        Story.do(`record the supervisor after: ${event}`, (state) =>
          supervisorOf(state).pipe(
            Effect.map((current) => {
              rows.push([event, current === first]);
            }),
          ),
        );

      return Story.make({ name: "avalon-one-supervisor-per-registration", hosts: [box] })(
        Story.Client.registerBearer(box, { bearerToken: "first-person" }),
        Story.Client.awaitConnected(box, { minGeneration: 1 }),
        Story.do("remember the first supervisor", (state) =>
          supervisorOf(state).pipe(
            Effect.map((supervisor) => {
              first = supervisor;
            }),
          ),
        ),

        Story.do("await the route learned from the first session", (state) =>
          SubscriptionRef.changes(state.registry().entries).pipe(
            Stream.filter(
              (entries) => (entries.get(box.environmentId)?.alternateRoutes?.length ?? 0) > 0,
            ),
            Stream.runHead,
            Effect.asVoid,
          ),
        ),
        Connection.expectEntry(box, { hasLearnedBearerRoute: true }),
        row("a route learned on the first connection"),

        Story.Client.reconnect(box),
        row("the server restarts and the same routes are advertised again"),

        Story.Network.setStatus("offline"),
        Story.Host.dropSockets(box),
        Story.Client.awaitPhase(box, "offline"),
        Story.Network.setStatus("online"),
        Story.Client.awaitConnected(box),
        row("the network drops and returns"),

        Story.Client.setEnabled(box, false),
        Story.Client.awaitPhase(box, "available"),
        Story.Client.setEnabled(box, true),
        Story.Client.awaitConnected(box),
        row("switched off and on"),

        Connection.setCompatibility(box, { reason: "unsupported", detail: "Too old." }),
        Story.Client.awaitPhase(box, "available"),
        Connection.setCompatibility(box, null),
        Story.Client.awaitConnected(box),
        row("refused as incompatible, then cleared"),

        Story.Client.registerBearer(box, { bearerToken: "another-person" }),
        Story.Client.awaitConnected(box, { minGeneration: 1 }),
        row("paired again, maybe by another person"),

        Story.do("only the new registration replaced the supervisor", () => {
          expect(rows).toEqual([
            ["a route learned on the first connection", true],
            ["the server restarts and the same routes are advertised again", true],
            ["the network drops and returns", true],
            ["switched off and on", true],
            ["refused as incompatible, then cleared", true],
            ["paired again, maybe by another person", false],
          ]);
        }),
      );
    },
  );
});
