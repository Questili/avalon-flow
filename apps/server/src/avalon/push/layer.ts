import * as Layer from "effect/Layer";

import * as Bell from "../bell/AvalonBell.ts";
import * as Cache from "../memory/MemoryCache.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as DevPushCapture from "./DevPushCapture.ts";
import * as DesktopNotices from "./AvalonDesktopNotices.ts";
import * as Devices from "./AvalonPushDevices.ts";
import * as Dispatch from "./AvalonPushDispatch.ts";
import * as Presence from "./AvalonPushPresence.ts";
import * as Sender from "./AvalonPushSender.ts";

export const layer = Layer.mergeAll(Dispatch.layer, Sender.recoverLayer, Bell.layer).pipe(
  Layer.provideMerge(Sender.layer),
  Layer.provideMerge(
    Layer.mergeAll(Devices.layer, Presence.layer, DevPushCapture.layer, DesktopNotices.layer),
  ),
  Layer.provide(Cache.layer),
  Layer.provide(AvalonPersistence.layer),
);
