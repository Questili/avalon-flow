import * as Context from "effect/Context";

import type { AvalonChatServiceShape } from "./AvalonChatService.ts";

export type {
  ChoiceAheadHandler,
  ChoiceAnswerHandler,
  ChoiceDismissHandler,
  ChoiceRefusedHandler,
  ServiceError,
} from "./AvalonChatService.ts";

/** Key only, so importers that only yield the service skip the 5k-line chat module. */
export class AvalonChatService extends Context.Service<AvalonChatService, AvalonChatServiceShape>()(
  "t3/avalon/chat/AvalonChatServiceKey/AvalonChatService",
) {}
