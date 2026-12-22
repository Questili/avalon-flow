import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

/**
 * The coding agent key a call came through, set only by the key's own endpoint around each call
 * (`tasksKey/mcp.ts`): every entry change and comment the call writes names the key.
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

/** The key a write is marked with: the writer's own, else the call's. */
export const markedKey = Effect.fnUntraced(function* (writer: {
  readonly codingAgentKey?: string | undefined;
}) {
  return writer.codingAgentKey ?? (yield* CodingAgentCall);
});

/** SQL for the name of the coding-agent key a `table` row came through; NULL when none did. */
export const CODING_AGENT_NAME = (table: "avalon_record_changes" | "avalon_record_comments") =>
  `CASE WHEN ${table}.coding_agent_key IS NULL THEN NULL
    ELSE COALESCE((SELECT k.label FROM avalon_tasks_keys k WHERE k.org_id = ${table}.org_id
      AND k.session_id = ${table}.coding_agent_key), 'Coding agent') END`;
