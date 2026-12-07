// @effect-diagnostics nodeBuiltinImport:off -- reads only the authored scenario's ephemeral fixture tape.
import * as NodeFSP from "node:fs/promises";
import { KinChatStreamEvent } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle, SimScenario, TapeEntry } from "../../../types.ts";
import { resetChatBacklog } from "./reset.ts";

const event = Schema.toCodecJson(KinChatStreamEvent);
const decode = Schema.decodeUnknownSync(event);
const encode = Schema.encodeSync(event);
const method = "kin.chat.subscribe";

type MailTimeline = {
  readonly chatId: string;
  readonly baseline: unknown;
  readonly revision: unknown;
};

export function mailTimeline(source: string): MailTimeline {
  const [header, ...entries] = source.trim().split("\n");
  if (!header || (JSON.parse(header) as { tape?: number }).tape !== 1 || entries.length !== 3)
    throw new Error("Expected one authored mail subscription and its two tape items");
  const [request, initial, update] = entries.map((line) => JSON.parse(line) as TapeEntry);
  if (
    request?.kind !== "request" ||
    request.method !== method ||
    initial?.kind !== "item" ||
    initial.t !== request.t ||
    update?.kind !== "item" ||
    update.t <= initial.t ||
    initial.id !== request.id ||
    update.id !== request.id ||
    initial.conn !== request.conn ||
    update.conn !== request.conn
  )
    throw new Error("Invalid mail revision timeline");
  const baseline = decode(initial.payload);
  const revision = decode(update.payload);
  if (
    baseline._tag !== "backlog" ||
    revision._tag !== "widget" ||
    revision.widget.type !== "choice" ||
    !baseline.widgets.some(
      (widget) =>
        widget.type === "choice" &&
        widget.revision < revision.widget.revision &&
        widget.widgetId === revision.widget.widgetId &&
        widget.chatId === revision.widget.chatId,
    )
  )
    throw new Error("Mail revision does not match the staged card");
  return {
    chatId: revision.widget.chatId,
    baseline: encode(baseline),
    revision: encode(revision),
  };
}

export function nativeMailRevision(authored: NonNullable<SimScenario["setup"]>) {
  let timeline: MailTimeline | undefined;
  return {
    setup: async (sim: SimHandle) => {
      timeline = undefined;
      await authored({
        ...sim,
        loadTape: async (file) => {
          timeline = mailTimeline(await NodeFSP.readFile(file, "utf8"));
        },
        setRules: (rules) =>
          sim.setRules(
            rules.map((rule) =>
              timeline && rule.match.method === method && rule.action.kind === "tape"
                ? resetChatBacklog({
                    ...rule,
                    action: { kind: "replace", value: timeline.baseline },
                  })
                : rule,
            ),
          ),
      });
      if (!timeline) throw new Error("The authored mail fixture did not supply a revision");
    },
    afterSteps: async (sim: SimHandle) => {
      if (!timeline) throw new Error("No staged mail fixture revision");
      const streams = await sim.inject(method, timeline.revision, { chatId: timeline.chatId });
      if (streams !== 1) throw new Error("The mail revision needs one active fixture chat stream");
    },
  };
}
