import * as Layer from "effect/Layer";
import * as Budget from "../lead/AvalonBudget.ts";
import * as Queue from "../lead/AvalonEventQueue.ts";
import * as Stop from "../lead/AvalonStop.ts";
import * as OwnerTimeZone from "../triggers/ownerTimeZone.ts";
import * as Cache from "../memory/MemoryCache.ts";
import * as LevelGate from "../lead/LevelGate.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as Repository from "./AvalonChatRepository.ts";
import * as Hub from "./AvalonChatHub.ts";
import * as RefreshHub from "./AvalonRefreshHub.ts";
import * as Pins from "./pins.ts";
import * as Presence from "../reply/AvalonPresence.ts";
import * as Service from "./AvalonChatService.ts";
import * as Groups from "./AvalonGroups.ts";
import * as VisualHosts from "./AvalonVisualHosts.ts";
import * as Records from "../work/AvalonRecords.ts";
import { AvalonIdentity, AvalonIdentityConfig } from "./AvalonIdentity.ts";

const identities = AvalonIdentity.layer.pipe(Layer.provide(AvalonIdentityConfig.layer));
const stop = Stop.layer.pipe(Layer.provide(Presence.layer), Layer.provideMerge(Queue.layer));

const service = Layer.mergeAll(
  Pins.layer,
  // A clear stops the turns answering what it deleted, through the same fan-out as a join.
  LevelGate.layer.pipe(
    Layer.provideMerge(Service.layer),
    Layer.provide(stop),
    Layer.provideMerge(Presence.layer),
  ),
  Layer.mergeAll(
    Budget.layer.pipe(Layer.provide(Cache.layer)),
    OwnerTimeZone.layer,
    VisualHosts.layer,
  ).pipe(Layer.provideMerge(stop)),
  // A join stops the turns it aborts (`AvalonGroups.shareWith`) through the stop switch's fan-out.
  Groups.layer.pipe(Layer.provide(Presence.layer), Layer.provide(stop)),
).pipe(Layer.provideMerge(identities));

const storage = Layer.merge(Hub.layer, RefreshHub.layer).pipe(
  Layer.provideMerge(Repository.layer),
  Layer.provide(AvalonPersistence.layer),
);

export const layer = service.pipe(Layer.provideMerge(storage));

export const layerWithWork = service.pipe(
  Layer.provideMerge(Records.layer.pipe(Layer.provideMerge(Queue.layer))),
  Layer.provideMerge(storage),
);
