import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { formatAvalonWhen, AVALON_TEXT_LOCALE } from "@t3tools/contracts/avalonWhen";
import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { matchName } from "../work/nameMatch.ts";

export const WorkControl = Schema.Struct({
  action: Schema.Literals(["pause", "resume", "runNow"]),
  target: TrimmedNonEmptyString,
});

const encodeChoices = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
export const chooseWork = Effect.fn("AvalonWorkControl.choose")(function* <
  T extends { id: string; name: string; by: string | undefined },
>(target: string, items: readonly T[]) {
  const exact = items.find((item) => item.id === target);
  if (exact) return exact;
  const match = matchName(target, items, "wordPrefix");
  if (match._tag === "found") return match.item;
  if (match._tag === "none")
    return yield* new AvalonChatError({
      reason: "not_found",
      message: "I couldn't find that here.",
    });
  const choices = match.items.map(({ id, name, by }) => ({ id, name, by }));
  return yield* new AvalonChatError({
    reason: "invalid_state",
    message: "Ask which one they mean before changing anything: " + (yield* encodeChoices(choices)),
  });
});

export function workStarted(verb: "turned on" | "set", who: string, at: number, zone: string) {
  return `${verb} by ${who}, ${formatAvalonWhen(at, "dayTime", { zone, locale: AVALON_TEXT_LOCALE })}`;
}

export function workReceipt(
  action: typeof WorkControl.Type.action,
  name: string,
  other?: string,
  place?: string,
  turnedOn?: string,
) {
  switch (action) {
    case "pause":
      return `Paused “${name}”${place ? " in " + place : ""} (${turnedOn ?? "it was on"}). ${other ? `${other} can resume it.` : "Say “start it again” in chat."}`;
    case "resume":
      return `Resumed “${name}”.`;
    case "runNow":
      return `Requested a run of “${name}”.`;
  }
}
