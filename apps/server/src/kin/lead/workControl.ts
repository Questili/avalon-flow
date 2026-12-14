import { KinChatError, TrimmedNonEmptyString } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { titleKey } from "../work/nameMatch.ts";

export const WorkControl = Schema.Struct({
  action: Schema.Literals(["pause", "resume", "runNow"]),
  target: TrimmedNonEmptyString,
});

const encodeChoices = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
export const chooseWork = Effect.fn("KinWorkControl.choose")(function* <
  T extends { id: string; name: string; by: string | undefined },
>(target: string, items: readonly T[]) {
  const exact = items.find((item) => item.id === target);
  if (exact) return exact;
  const matches = items.filter((item) => titleKey(item.name).includes(titleKey(target)));
  if (matches.length === 1) return matches[0]!;
  if (!matches.length)
    return yield* new KinChatError({ reason: "not_found", message: "I couldn't find that here." });
  const choices = matches.map(({ id, name, by }) => ({ id, name, by }));
  return yield* new KinChatError({
    reason: "invalid_state",
    message: "Ask which one they mean before changing anything: " + (yield* encodeChoices(choices)),
  });
});

export function workReceipt(
  action: typeof WorkControl.Type.action,
  name: string,
  other?: string,
  place?: string,
) {
  switch (action) {
    case "pause":
      return `Paused “${name}”${place ? " in " + place : ""}. ${other ? `${other} can resume it.` : "Say “start it again” in chat."}`;
    case "resume":
      return `Resumed “${name}”.`;
    case "runNow":
      return `Requested a run of “${name}”.`;
  }
}
