import * as Layer from "effect/Layer";

import * as SpaceBuild from "./build/layer.ts";
import * as SpaceFeeds from "./feeds/SpaceFeeds.ts";
import * as SpaceFiles from "./files/SpaceFiles.ts";
import * as SpaceMany from "./many/SpaceMany.ts";
import * as SpaceNotes from "./notes/SpaceNotes.ts";
import * as SpacePrints from "./prints/SpacePrints.ts";
import * as SpaceSearch from "./search/SpaceSearch.ts";
import * as SpaceEngine from "./service/SpaceEngine.ts";
import * as SpaceRecords from "./service/SpaceRecords.ts";
import * as SpaceTransfer from "./transfer/SpaceTransfer.ts";
import * as SpaceTriggers from "./triggers/SpaceTriggers.ts";
import * as SpaceWaits from "./waits/service.ts";
import * as SpaceLive from "./live/SpaceLive.ts";
import * as SpaceOutside from "./outside/SpaceOutside.ts";
import * as SpaceViews from "./views/SpaceViews.ts";

/** Everything Spaces do on their own. */
export const layer = Layer.mergeAll(
  SpaceBuild.layer,
  SpaceSearch.layer,
  SpaceTransfer.layer,
  SpaceMany.layer,
  SpaceLive.layer,
).pipe(
  Layer.provideMerge(SpaceViews.layer),
  Layer.provideMerge(SpaceEngine.layer),
  Layer.provideMerge(SpaceRecords.layer),
);

/** What Spaces do with the chats, on top of a host that has them. */
export const chatLayer = Layer.mergeAll(
  SpaceNotes.layer,
  SpaceFiles.layer,
  SpacePrints.layer,
  SpaceWaits.layer,
  SpaceTriggers.layer,
  SpaceFeeds.layer,
  SpaceOutside.layer,
);
