import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { ownerLevel } from "../../people/AvalonAccess.ts";
import { cutText } from "../../text.ts";
import type { CardPlan, OwnAmounts } from "../../widgets/cardPlans.ts";
import { systemWho } from "./chatRefs.ts";
import { rightsOf } from "./rights.ts";
import { SpaceRecords, spaceStore } from "./SpaceRecords.ts";

type OwnAmount = OwnAmounts["amounts"][number];

// Private-use characters, so a marker never reads as a word or a figure.
const MARK = /\uE000(\d+)\uE001/g;

/**
 * Words a Space card is written with, each amount marked with the field it is from. Every text goes
 * out through `say`, which keeps it a second time without its amounts, so that a reader's right to
 * the amounts and to the rest are decided apart: a figure an agent wrote in a note is not a field's.
 */
export const amountMarks = () => {
  const marked: Array<{ readonly text: string; readonly from: OwnAmount }> = [];
  const known = new Map<string, string>();
  const said = new Map<string, string>();
  const full = (text: string) => text.replace(MARK, (_, at) => marked[Number(at)]?.text ?? "");
  return {
    mark: (from: OwnAmount, text: string) => {
      const key = JSON.stringify([from, text]);
      const had = known.get(key);
      if (had !== undefined) return had;
      const mark = `\uE000${marked.push({ text, from }) - 1}\uE001`;
      known.set(key, mark);
      return mark;
    },
    full,
    say: (text: string, most = Infinity) => {
      const shown = cutText(full(text), most);
      const words = text.replace(MARK, "");
      if (words !== shown && text !== words) said.set(shown, words);
      return shown;
    },
    /** What to seal on a card made for this one person; undefined when it shows no amount. */
    sealed: (person: AvalonPersonId): OwnAmounts | undefined =>
      marked.length === 0
        ? undefined
        : {
            person,
            amounts: marked.map((one) => one.from),
            said: [...said].map(([text, words]) => ({ text, words })),
          },
  };
};
export type AmountMarks = ReturnType<typeof amountMarks>;

/** Whether this is one person's own chat with an agent, the only place a card says its amounts. */
export const isOwnChat = Effect.fn("SpaceOwnAmounts.isOwnChat")(function* (
  orgId: AvalonOrgId,
  chatId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql`SELECT 1 FROM avalon_chats
    WHERE org_id = ${orgId} AND chat_id = ${chatId} AND kind = 'direct'`;
  return found.length > 0;
});

/** What a tap adds after a card's own words (`runActPlan`). */
const SAVED = /^(?:\.| \(\d+ records saved\)\.)$/;

/**
 * For the one person a Space card was made for: whether each amount on it is, right now, in a field
 * their role gives them or lets them fill, and its words with those amounts taken out, which are
 * judged as any card's are. Undefined for anyone else and any other card.
 */
export const ownAmounts = Effect.fn("SpaceOwnAmounts.read")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  plans: ReadonlyArray<CardPlan>,
) {
  const own = plans.flatMap((plan) =>
    (plan.kind === "space_act" || plan.kind === "space_import") && plan.own?.person === personId
      ? [plan.own]
      : [],
  );
  if (own.length === 0 || own.length < plans.length) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const here = yield* sql`SELECT 1 FROM avalon_people WHERE org_id = ${orgId}
    AND person_id = ${personId} AND removed_at IS NULL`;
  if (here.length === 0) return undefined;
  const given = yield* Effect.serviceOption(SpaceRecords);
  const store = Option.isSome(given) ? given.value : yield* spaceStore();
  const { c } = yield* store.company(orgId);
  const who = yield* store.who(orgId, {
    id: personId,
    owner: yield* ownerLevel(orgId, personId),
  });
  const rights = rightsOf(c, who);
  const mayRead = Effect.fnUntraced(function* ({ kind, field, id, set = [] }: OwnAmount) {
    if (c.kinds[kind] === undefined) return false;
    if (set.some((act) => rights.fills(kind, act, field))) return true;
    if (!rights.reads(kind, field)) return false;
    if (id === undefined) return true;
    const row = yield* store.record(orgId, who, id);
    if (row !== undefined) return Object.hasOwn(row.cells, field);
    // One that was removed is open to nobody; one that is only hidden from them is still there.
    return (yield* store.record(orgId, systemWho(), id)) === undefined;
  });
  const words = new Map(own.flatMap((one) => one.said.map(({ text, words }) => [text, words])));
  return {
    open: yield* Effect.forEach(
      own.flatMap((one) => one.amounts),
      mayRead,
    ).pipe(Effect.map((all) => all.every(Boolean))),
    without: (text: string) => {
      const exact = words.get(text);
      if (exact !== undefined) return exact;
      for (const [said, rest] of words)
        if (text.startsWith(said) && SAVED.test(text.slice(said.length))) return rest;
      return text;
    },
  };
});
