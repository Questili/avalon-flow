import type { AvalonSubscriptionRpcTag } from "@t3tools/contracts";
import { expectTypeOf, it } from "vite-plus/test";

import type { EnvironmentSubscriptionRpcTag } from "../rpc/client.ts";

type ExpectedAvalonSubscriptionRpcTag =
  | "avalon.chats.subscribe"
  | "avalon.chat.subscribe"
  | "avalon.work.subscribe"
  | "avalon.refreshes.subscribe"
  | "avalon.pulse.subscribe"
  | "avalon.money.subscribe"
  | "avalon.open.subscribe"
  | "avalon.ui.subscribe"
  | "avalon.files.subscribe"
  | "avalon.spaces.subscribe"
  | "avalon.engine.live"
  | "avalon.engine.check"
  | "avalon.engine.build.watch"
  | "avalon.push.watch"
  | "avalon.push.desktopNotices";

it("pins Avalon Flow subscription RPC tags", () => {
  expectTypeOf<AvalonSubscriptionRpcTag>().toEqualTypeOf<ExpectedAvalonSubscriptionRpcTag>();
  expectTypeOf<AvalonSubscriptionRpcTag>().toExtend<EnvironmentSubscriptionRpcTag>();
});
