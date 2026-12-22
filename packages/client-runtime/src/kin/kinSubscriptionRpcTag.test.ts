import type { KinSubscriptionRpcTag } from "@t3tools/contracts";
import { expectTypeOf, it } from "vite-plus/test";

import type { EnvironmentSubscriptionRpcTag } from "../rpc/client.ts";

type ExpectedKinSubscriptionRpcTag =
  | "kin.chats.subscribe"
  | "kin.chat.subscribe"
  | "kin.work.subscribe"
  | "kin.refreshes.subscribe"
  | "kin.pulse.subscribe"
  | "kin.money.subscribe"
  | "kin.open.subscribe"
  | "kin.ui.subscribe"
  | "kin.files.subscribe"
  | "kin.spaces.subscribe"
  | "kin.engine.changes"
  | "kin.engine.live"
  | "kin.engine.check"
  | "kin.engine.build.watch"
  | "kin.push.watch"
  | "kin.push.desktopNotices";

it("pins Avalon Flow subscription RPC tags", () => {
  expectTypeOf<KinSubscriptionRpcTag>().toEqualTypeOf<ExpectedKinSubscriptionRpcTag>();
  expectTypeOf<KinSubscriptionRpcTag>().toExtend<EnvironmentSubscriptionRpcTag>();
});
