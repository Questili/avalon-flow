import type { AvalonChatId } from "@t3tools/contracts/avalonChat";
import { AVALON_PUSH_WS_METHODS } from "@t3tools/contracts/avalonPush";
import * as Stream from "effect/Stream";

import { subscribe } from "./rpc/client.ts";

/**
 * Run while an Avalon chat is on screen, and stop when it leaves the screen or the app the
 * foreground: until then the host skips this device's pushes for the chat.
 * @public MOB-11's chat screen, on the mobile stack, is its first caller.
 */
export const watchAvalonChatForPush = (chatId: AvalonChatId) =>
  subscribe(AVALON_PUSH_WS_METHODS.watch, { chatId }).pipe(Stream.runDrain);
