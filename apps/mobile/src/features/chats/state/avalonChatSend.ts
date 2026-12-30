import * as AsyncResult from "effect/reactivity/AsyncResult";

/**
 * What the chat picker shows: a list still on its way, one that couldn't be read, or the chats,
 * `stale` when a later read failed or the host is away.
 */
export function avalonSendChats<Chat>(
  read: AsyncResult.AsyncResult<unknown, unknown>,
  chats: ReadonlyArray<Chat> | null,
  offline: boolean,
):
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed"; readonly cause: unknown }
  | { readonly _tag: "ready"; readonly chats: ReadonlyArray<Chat>; readonly stale: boolean } {
  const failed = AsyncResult.isFailure(read);
  if (chats !== null) return { _tag: "ready", chats, stale: failed || offline };
  if (failed) return { _tag: "failed", cause: read.cause };
  return offline ? { _tag: "failed", cause: null } : { _tag: "loading" };
}

/**
 * One send at a time from a sheet that can close at any moment. `run` answers null when there is
 * nothing to say: another send is under way, or this one was ended. A send that throws is `failed`.
 */
export function createAvalonChatSend() {
  let sending: AbortController | null = null;
  return {
    /** Asked before a tap marks its row, so a second tap can't free the rows the first one holds. */
    busy: () => sending !== null,
    async run<Outcome>(
      send: (signal: AbortSignal) => Promise<Outcome>,
      failed: Outcome,
    ): Promise<Outcome | null> {
      if (sending !== null) return null;
      const mine = new AbortController();
      sending = mine;
      try {
        const outcome = await send(mine.signal);
        return mine.signal.aborted ? null : outcome;
      } catch {
        return mine.signal.aborted ? null : failed;
      } finally {
        sending = null;
      }
    },
    /** Cancels the send under way, its download included. */
    end: () => sending?.abort(),
  };
}
