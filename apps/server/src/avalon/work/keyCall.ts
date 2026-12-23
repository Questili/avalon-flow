import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

/**
 * The coding agent key a call came through, set only by the key's own endpoint around each call
 * (`tasksKey/mcp.ts`): every doc change the call writes names the key.
 */
export const CodingAgentCall = Context.Reference<string | undefined>(
  "t3/avalon/work/keyCall/CodingAgentCall",
  { defaultValue: () => undefined },
);

/** Only around the app's act method for an opted-in key. Direct keyed writes never get this. */
export const CodingAgentTap = Context.Reference<
  { readonly sessionId: string; readonly label: string } | undefined
>("t3/avalon/work/keyCall/CodingAgentTap", { defaultValue: () => undefined });

export const tapper = Effect.fnUntraced(function* (name: string) {
  const key = yield* CodingAgentTap;
  return key === undefined
    ? { name }
    : {
        name: `${name.slice(0, 100)}'s coding agent “${key.label}”`,
        codingAgent: true as const,
      };
});
