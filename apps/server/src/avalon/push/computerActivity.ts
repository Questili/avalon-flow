import type { ClientActivityReportInput } from "@t3tools/contracts/background";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonPushPresence } from "./AvalonPushPresence.ts";

/** Someone using Avalon Flow on a computer: recent input there, in a window they can see. */
const inUse = (report: ClientActivityReportInput) =>
  (report.clientKind === "web" || report.clientKind === "desktop-renderer") &&
  report.visible &&
  report.recentlyInteracted;

/**
 * Hears one connection's activity reports until its scope closes. The web and desktop apps send
 * them to every host already, for T3's background work, so this adds no traffic.
 */
export const hearComputerActivity = Effect.fn("AvalonPush.hearComputerActivity")(function* (
  session: AuthenticatedSession | undefined,
) {
  const services = Option.flatMap(
    yield* Effect.serviceOption(AvalonServer),
    (avalon) => avalon.services,
  );
  if (session === undefined || Option.isNone(services))
    return (_report: ClientActivityReportInput): Effect.Effect<void> => Effect.void;
  const identity = Context.get(services.value, AvalonIdentity);
  const mark = yield* Context.get(services.value, AvalonPushPresence).computer;
  return Effect.fn("AvalonPush.noteComputerActivity")(function* (
    report: ClientActivityReportInput,
  ) {
    yield* mark(inUse(report) ? yield* identity.resolve(session) : []);
  });
});
