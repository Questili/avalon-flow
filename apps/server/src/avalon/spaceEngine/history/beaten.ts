import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { textLocale } from "../../work/companyProfile.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import type { C } from "../lang.ts";
import { stageLabels } from "../service/shapes.ts";
import { partLabel, readable } from "../service/words.ts";
import { peopleNames } from "../store/titles.ts";
import type { Cmd, Refusal, SpaceStore, Who } from "../types.ts";
import { goneField } from "./goneField.ts";

/**
 * What to say when somebody else got there first. A field that was taken out of the Space is named.
 * For a record it is where that is now, who took it there and when,
 * and whom it names since. Only as far as the asker may read it; otherwise the engine's own words.
 */
export const beaten = Effect.fn("SpaceHistory.beaten")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly store: SpaceStore;
  readonly who: Who;
  readonly c: C;
  readonly commands: ReadonlyArray<Cmd>;
  readonly outcome: Refusal;
}) {
  const { orgId, store, who, c, commands, outcome } = input;
  const cmd = commands[outcome.step];
  const gone = yield* goneField(input);
  if (gone !== undefined) return `This Space no longer has “${gone}”.`;
  if (!["from", "rev"].includes(outcome.rule) || !cmd || cmd.do === "add") return outcome.no;
  const row = yield* store.record(orgId, who, cmd.id);
  const kind = c.kinds[row?.kind ?? ""];
  if (row === undefined || kind === undefined) return outcome.no;
  const stage = row.stage === null ? undefined : row.stage;
  const at =
    stage === undefined
      ? undefined
      : `“${stageLabels(kind).find((one) => one.id === stage)?.label ?? readable(stage)}”`;
  const changes = ((yield* store.history(orgId, who, cmd.id)) ?? []).toSorted(
    (a, b) => a.seq - b.seq,
  );
  // A change with nothing in it they may read is not theirs to hear of.
  const last = changes.findLast(({ was, became, op, rev }) =>
    outcome.rule === "from"
      ? stage !== undefined && became.stage === stage && was.stage !== stage
      : rev === row.rev && op !== "add" && Object.keys(became).length > 0,
  );
  // Each store keeps a change's fields in its own order.
  const names = Object.entries(last?.op === "add" ? {} : (last?.became ?? {}))
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([name, value]) =>
      kind.fields[name]?.ty.t === "person" && typeof value === "string" && value !== last?.was[name]
        ? [{ name, value }]
        : [],
    );
  const people = yield* peopleNames(orgId, [
    ...(last === undefined ? [] : [last.by]),
    ...names.map((one) => one.value),
  ]);
  const called = (id: string) => (id === who.id ? "you" : (people.get(id) ?? "someone"));
  const by = last === undefined ? undefined : called(last.by);
  const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
  const has = names
    .map(({ name, value }) => ` ${partLabel(kind, name)}: ${called(value)}.`)
    .join("");
  if (outcome.rule === "rev") {
    if (by === undefined) return outcome.no;
    const moved = at !== undefined && last?.became.stage !== undefined;
    return `${capital(by)} changed this since you opened it.${moved ? ` It is at ${at} now.` : ""}${has}`;
  }
  if (at === undefined) return outcome.no;
  if (last === undefined || by === undefined || last.op === "add")
    return `It is at ${at}, where that can't happen.`;
  const zone = yield* ownerZone(orgId);
  const today = timeIn(yield* Clock.currentTimeMillis, zone).slice(0, 10);
  const when = timeIn(last.at, zone);
  const locale = yield* textLocale(orgId);
  const said =
    when.slice(0, 10) === today
      ? `at ${formatAvalonWhen(last.at, "time", { zone, locale })}`
      : `on ${formatAvalonWhen(last.at, "date", { zone, locale })}`;
  return `It is at ${at} now: ${by} moved it there ${said}.${has}`;
});
