#!/usr/bin/env node
// Dev only: one test push through the server's own APNs transport. From apps/server, with the
// AVALON_APNS_* variables set:
// node scripts/avalon-push-test.ts <device token hex> <host environment id> [development|production]
// The mobile spec's "Test push" step has the full runbook.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { AvalonChatId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import {
  AvalonApsEnvironment,
  AvalonPushData,
  AvalonPushToken,
} from "@t3tools/contracts/avalonPush";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { AvalonApnsTransport, layer } from "../src/avalon/push/Apns.ts";
import { avalonPushDeviceId } from "../src/avalon/push/AvalonPushDevices.ts";
import { avalonPushChatLink } from "../src/avalon/push/AvalonPushSender.ts";

class AvalonPushTestError extends Schema.TaggedError<AvalonPushTestError>()("AvalonPushTestError", {
  message: Schema.String,
}) {}

const decodeToken = Schema.decodeUnknownEffect(AvalonPushToken);
const decodeEnvironment = Schema.decodeUnknownEffect(AvalonApsEnvironment);
const decodeEnvironmentId = Schema.decodeUnknownEffect(EnvironmentId);
const decodeData = Schema.decodeEffect(AvalonPushData);

const program = Effect.gen(function* () {
  const [rawToken, rawEnvironmentId, rawEnvironment = "development"] = process.argv.slice(2);
  if (rawEnvironmentId === "development" || rawEnvironmentId === "production")
    return yield* new AvalonPushTestError({
      message: "The second argument is the host environment id; the APNs environment is third.",
    });
  const token = yield* decodeToken(rawToken?.toLowerCase());
  const environmentId = yield* decodeEnvironmentId(rawEnvironmentId);
  const environment = yield* decodeEnvironment(rawEnvironment);
  const apns = yield* AvalonApnsTransport;
  if (apns.status === "unconfigured")
    return yield* new AvalonPushTestError({ message: "APNs isn't configured; see the log above." });
  const orgId = AvalonOrgId.make(STORED_ID.defaultOrg);
  const body = yield* decodeData({
    kin: 1,
    orgId,
    deepLink: avalonPushChatLink(environmentId, orgId, AvalonChatId.make("test")),
  });
  const result = yield* apns.send({
    token,
    environment,
    payload: {
      aps: {
        alert: { title: "Avalon Flow", body: "Test push from the Avalon Flow host" },
        category: "kin.message",
        sound: "default",
      },
      body,
    },
  });
  yield* Effect.log("APNs answered.", { deviceId: avalonPushDeviceId(token), ...result });
  if (result.status !== 200)
    return yield* new AvalonPushTestError({ message: "APNs refused the push." });
});

program.pipe(Effect.provide(layer), Effect.scoped, NodeRuntime.runMain);
