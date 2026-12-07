import { chartTool, fixtureTools } from "./prompts.ts";
import type { Generation, ModelCall } from "./provider.ts";
import type { Timeline } from "./bridge.ts";

function parseCall(call: ModelCall) {
  try {
    return JSON.parse(call.arguments) as unknown;
  } catch {
    return undefined;
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function hasExtraKeys(value: unknown, schema: Record<string, unknown>): boolean {
  if (Array.isArray(value)) {
    const item = record(schema.items);
    return item === undefined ? false : value.some((entry) => hasExtraKeys(entry, item));
  }
  const props = record(schema.properties);
  const actual = record(value);
  if (props === undefined || actual === undefined) return false;
  return Object.entries(actual).some(([name, entry]) => {
    if (!Object.hasOwn(props, name)) return true;
    const child = record(props[name]);
    return child !== undefined && hasExtraKeys(entry, child);
  });
}

export function plan(generation: Generation) {
  const rejected: Array<{ call: ModelCall; reason: string }> = [];
  const calls = generation.calls.flatMap((call) => {
    const args = record(parseCall(call));
    const schema = [...fixtureTools, chartTool].find((tool) => tool.name === call.name)?.parameters;
    let reason: string | undefined;
    if (schema === undefined) reason = "unknown/disallowed tool";
    else if (args === undefined) reason = "malformed arguments";
    // verify-kin interprets fixture substitutions; don't let model output invoke them.
    else if (/\$(?:task|event|chat|from:|message|key)/i.test(call.arguments))
      reason = "fixture substitution";
    else if (call.name === "kin_connection_call") {
      const details = record(args.arguments);
      if (
        args.connection !== "hello@ambermill.example" ||
        args.tool !== "mail_send" ||
        !details ||
        Object.keys(details).some((key) => !["to", "subject", "body"].includes(key)) ||
        !Array.isArray(details.to) ||
        details.to.length === 0 ||
        details.to.length > 3 ||
        details.to.some(
          (address: unknown) =>
            typeof address !== "string" || !/^[a-z0-9._+-]+@[a-z0-9.-]+\.example$/i.test(address),
        )
      ) {
        reason = "not a fixture-only mail draft";
      }
    }
    if (reason === undefined && schema !== undefined && hasExtraKeys(args, schema))
      reason = "unadvertised arguments";
    if (reason !== undefined) {
      rejected.push({ call, reason });
      return [];
    }
    return [{ name: call.name, arguments: args }];
  });

  const firstTool = generation.calls[0]?.atMs;
  const pre =
    firstTool === undefined ? [] : generation.chunks.filter((chunk) => chunk.atMs < firstTool);
  const post =
    firstTool === undefined
      ? generation.chunks
      : generation.chunks.filter((chunk) => chunk.atMs >= firstTool);
  const timeline: Timeline = { beforeTools: pre, afterTools: post };
  return { calls, rejected, timeline };
}
