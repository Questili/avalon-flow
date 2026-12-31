import { AVALON_ASK_BLOCKS_VERSION } from "@t3tools/contracts/avalonAsk";
import {
  AVALON_CHOICE_CARD_TTL_MS,
  AvalonAgentId,
  AvalonChatError,
  type AvalonOrgId,
  AvalonPersonId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import { AVALON_COMPANY_FILE_PLACES } from "@t3tools/contracts/avalonCompanyFile";
import type { AvalonCompanyProfile } from "@t3tools/contracts/avalonFinance";
import { AvalonConnectionId } from "@t3tools/contracts/avalonConnections";
import type { AvalonHandoverThing } from "@t3tools/contracts/avalonHandovers";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { tellOwners } from "../bell/bell.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { iso } from "../dayText.ts";
import { DAY_MS } from "../durations.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../lead/orgLeads.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { setCompanyZone } from "../triggers/routines.ts";
import { cutText } from "../text.ts";
import type { CompanyChangePlan } from "../widgets/cardPlans.ts";
import { type ChangedLine, type CompanyFacts, factsOf, PROFILE_KEY } from "./companyFacts.ts";
import {
  type CompanyChanger,
  changedCompany,
  changingCompany,
  decodeLines,
  IsChanging,
  settleHistory,
} from "./companyHistory.ts";
import {
  changeLines,
  type ProfilePatch,
  readProfile,
  setProfile,
  waitingOnCountry,
} from "./companyProfile.ts";
import { wakeRefused } from "./countryWake.ts";
import { ownerZone } from "./recordRows.ts";

/**
 * Changes to how the company is set up: what waits for an owner, the card that asks one, and
 * putting back what an earlier change did. Each value is saved by the writer that always saved it.
 */

/** One value as it should be, as stored; nothing clears it. */
export interface Change {
  readonly key: string;
  readonly to?: unknown;
}
export const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});

export const placeOf = (at: string) =>
  AVALON_COMPANY_FILE_PLACES.find((place) => at === place.at || at.startsWith(`${place.at}.`));

/** Who may change a place besides the owners, by what they hold. */
const CHANGERS: ReadonlyArray<readonly [string, AvalonHandoverThing]> = [
  ["details.", "company"],
  ["time.", "company"],
  ["money.", "company"],
  ["tax.", "company"],
  ["bank.", "company"],
  ["agents.daily_limit.", "company"],
  ["agents.answers_for_the_team", "agents"],
  ["services.", "connections"],
  ["kept_apart.", "people"],
];
export const changerOf = (at: string) => CHANGERS.find(([place]) => at.startsWith(place))?.[1];

/** What a teammate's change waits for an owner with. A new country's days off go with the country. */
export const waitingIn = (lines: ReadonlyArray<ChangedLine>) => {
  const moves = lines.some(({ at }) => at === "details.country");
  return lines.filter(
    ({ at }) => placeOf(at)?.tap === "always" || (moves && at === "time.days_off"),
  );
};

// A country without state taxes hides these itself, and keeps them for a move back.
const STATE_TAX = ["gstin", "pan", "placeOfSupply", "sac", "lutNumber", "lutDate"];
/** The details among these changes as one patch, so a country and what follows it save together. */
const patchOf = (current: AvalonCompanyProfile, changes: ReadonlyArray<Change>): ProfilePatch => {
  const patch: Record<string, unknown> = {};
  const moves = changes.some(({ key }) => key === `${PROFILE_KEY}country`);
  for (const { key, to } of changes) {
    if (!key.startsWith(PROFILE_KEY)) continue;
    const [name = "", leaf] = key.slice(PROFILE_KEY.length).split("/");
    if (moves && to === undefined && STATE_TAX.includes(name)) continue;
    if (name === "holidays") {
      const had = (patch.holidays ?? current.holidays ?? []) as NonNullable<
        AvalonCompanyProfile["holidays"]
      >;
      const others = had.filter(({ day }) => day !== leaf);
      patch.holidays = to === undefined ? others : [...others, { day: leaf, name: to }];
    } else if (leaf === undefined) patch[name] = to ?? null;
    else
      patch[name] = {
        ...((patch[name] ?? (name === "tax" ? current.tax : undefined)) as object | undefined),
        [leaf]: to ?? null,
      };
  }
  // A tax without a name is none.
  if (patch.tax !== undefined && Reflect.get(patch.tax as object, "name") === null)
    patch.tax = null;
  return patch as ProfilePatch;
};

/** The company's details, saved, with each agent that waited for its first country woken. */
export const saveDetails = Effect.fn("AvalonCompanyChange.saveDetails")(function* (
  orgId: AvalonOrgId,
  personId: string,
  patch: ProfilePatch,
) {
  const before = yield* waitingOnCountry(orgId);
  const saved = yield* setProfile(orgId, { _tag: "person", personId }, patch, undefined);
  if (before.pending && saved.country !== null)
    yield* wakeRefused(orgId, before.waiting, saved.country, saved.homeCurrency);
  return saved;
});

/** Saves details, the time zone, services and who is kept apart, as this person. */
export const saveChanges = Effect.fn("AvalonCompanyChange.save")(function* (
  orgId: AvalonOrgId,
  personId: string,
  changes: ReadonlyArray<Change>,
) {
  const by = AvalonPersonId.make(personId);
  if (changes.some(({ key }) => key.startsWith(PROFILE_KEY)))
    yield* saveDetails(orgId, personId, patchOf(yield* readProfile(orgId), changes));
  for (const { key, to } of changes) {
    const [what, kind, a = "", b = ""] = key.split("/");
    if (what === "zone" && typeof to === "string")
      yield* setCompanyZone(orgId, to).pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("Avalon time zone not saved", { orgId, cause }),
        ),
        Effect.mapError(
          () =>
            new AvalonChatError({
              reason: "unavailable",
              message: "The time zone couldn't be saved, so nothing was changed. Try again.",
            }),
        ),
      );
    // Both import much of Avalon, so they are read at the call: at load, a cycle.
    if (what === "services") {
      const { AvalonConnections } = yield* Effect.promise(
        () => import("../connections/ConnectionsService.ts"),
      );
      const connections = yield* Effect.serviceOption(AvalonConnections);
      if (Option.isNone(connections)) return yield* unavailable;
      yield* connections.value.setTeammatesAllowed([{ _tag: "person", orgId, personId: by }], {
        orgId,
        connectionId: AvalonConnectionId.make(kind ?? ""),
        teammatesAllowed: to === "everyone",
      });
    }
    if (what === "apart") {
      const { reachSet } = yield* Effect.promise(() => import("../lead/AvalonLeadProvision.ts"));
      yield* reachSet({
        editor: { _tag: "person", personId: by },
        orgId,
        a:
          kind === "people"
            ? { kind: "person", personId: AvalonPersonId.make(a) }
            : { kind: "agent", agentId: AvalonAgentId.make(a) },
        b: { kind: "person", personId: AvalonPersonId.make(b) },
        restricted: to === true,
      }).pipe(
        Effect.catchTags({
          AvalonLeadProvisionError: ({ message }) =>
            Effect.fail(new AvalonChatError({ reason: "invalid_state", message })),
        }),
      );
    }
  }
});

export const toNow = (lines: ReadonlyArray<ChangedLine>): ReadonlyArray<Change> =>
  lines.map(({ key, to }) => ({ key, to }));

/** What the lines say to an owner, old beside new. */
export const linesSaid = Effect.fn("AvalonCompanyChange.said")(function* (
  orgId: AvalonOrgId,
  lines: ReadonlyArray<ChangedLine>,
) {
  const zone = lines.find(({ key }) => key === "zone")?.to;
  const current = yield* readProfile(orgId);
  const details = changeLines(
    { ...current, timeZone: yield* ownerZone(orgId) },
    {
      ...patchOf(current, toNow(lines)),
      ...(typeof zone === "string" ? { timeZone: zone } : {}),
    },
  );
  const others = lines.flatMap(({ at, names, was, now }) =>
    at === "services.*.open_to"
      ? [`${names[0]}: open to ${was ?? "nobody"} → ${now ?? "nobody"}`]
      : at.startsWith("kept_apart.")
        ? [`${names.join(" and ")}: ${now === true ? "kept apart" : "can message each other"}`]
        : [],
  );
  return [...details, ...others];
});

/** The longest a host ask may live (`AvalonAsks.open`); asking again after it is a new card. */
const ASK_LIFE_MS = 30 * DAY_MS;
const PlanLines = Schema.Struct({ widgetId: Schema.String, json: Schema.String });
const decodeAsked = Schema.decodeUnknownEffect(PlanLines);

/** This asker's own cards that still take a tap, newest first: a newer ask takes their place and carries them along. */
export const openCompanyAsks = Effect.fn("AvalonCompanyChange.openAsks")(function* (
  orgId: AvalonOrgId,
  by: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const rows = yield* sql`SELECT p.widget_id AS "widgetId",
      json_extract(p.plan_json, '$.lines') AS json
    FROM avalon_card_plans p JOIN avalon_widgets w ON w.org_id = p.org_id
      AND w.widget_id = p.widget_id AND w.closed_at IS NULL
    WHERE p.org_id = ${orgId} AND json_extract(p.plan_json, '$.kind') = 'company_change'
      AND json_extract(p.plan_json, '$.apply') = 1 AND json_extract(p.plan_json, '$.by') = ${by}
      AND (w.updated_at > ${iso(now - AVALON_CHOICE_CARD_TTL_MS)} OR EXISTS (SELECT 1
        FROM avalon_asks a WHERE a.org_id = w.org_id AND a.widget_id = w.widget_id
          AND a.ending IS NULL AND a.expires_at > ${now}))
    ORDER BY p.created_at DESC, p.widget_id`;
  return yield* Effect.forEach(rows, (row) =>
    Effect.gen(function* () {
      const { widgetId, json } = yield* decodeAsked(row);
      return { widgetId: AvalonWidgetId.make(widgetId), lines: yield* decodeLines(json) };
    }),
  );
});

export const nameOf = Effect.fn("AvalonCompanyChange.nameOf")(function* (
  orgId: AvalonOrgId,
  id: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
      WHERE org_id = ${orgId} AND person_id = ${id}
    UNION ALL SELECT display_name AS name FROM avalon_agents
      WHERE org_id = ${orgId} AND agent_id = ${id}`;
  return row?.name ?? "Someone";
});

export const companyPlans = (
  asker: { readonly by: string; readonly byName: string },
  lines: ReadonlyArray<ChangedLine>,
  more?: true,
): readonly [CompanyChangePlan, CompanyChangePlan] => {
  const about = { kind: "company_change", ...asker, ...(more ? { more } : {}) } as const;
  return [
    { ...about, apply: true, lines },
    { ...about, apply: false, lines: [] },
  ];
};

/** One card for the owners, whoever of them answers first. */
const askOwners = Effect.fn("AvalonCompanyChange.askOwners")(function* (
  orgId: AvalonOrgId,
  by: string,
  asked: ReadonlyArray<ChangedLine>,
) {
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* AvalonChatService;
  const earlier = yield* openCompanyAsks(orgId, by);
  const keys = new Set(asked.map(({ key }) => key));
  const lines = [...asked, ...(earlier[0]?.lines ?? []).filter(({ key }) => !keys.has(key))];
  const byName = yield* nameOf(orgId, by);
  const says = yield* linesSaid(orgId, lines);
  const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
  const now = yield* Clock.currentTimeMillis;
  const about = `company-change:${by}`;
  if (lead === undefined)
    return yield* tellOwners({
      orgId,
      coOwners: true,
      news: {
        id: `${about}:${now}`,
        title: cutText(`${byName} asks to change company settings`, 120),
        line: cutText(says.join(", "), 200),
        to: { _tag: "person", personId: AvalonPersonId.make(by) },
      },
    });
  for (const { widgetId } of earlier)
    yield* chat.closeReplaced({
      orgId,
      widgetId,
      outcome: { title: "Replaced", text: "A newer card asks for this and what came since." },
    });
  const plans = companyPlans({ by, byName }, lines);
  yield* chat.openHostAsk({
    source: "host",
    orgId,
    agentId: AvalonAgentId.make(lead.agentId),
    to: { level: "owner" },
    about: [about],
    clientId: `${about}:${now}`,
    expiresAt: now + ASK_LIFE_MS,
    render: () => ({
      question: cutText(`${byName} asks to change company settings. Change them?`, 240),
      detail: says.join("\n"),
      // What an ask draws: its detail alone is for the bell and older phones.
      blocks: {
        v: AVALON_ASK_BLOCKS_VERSION,
        show: [{ type: "text", text: says.join("\n"), fallback: cutText(says.join("\n"), 600) }],
        ask: [],
        buttons: plans.map((plan, i) => ({
          id: `option-${i + 1}`,
          label: companyChangeShown(plan).button,
          does: "answer" as const,
        })),
      },
      options: [
        { label: "Change", kind: "yes" as const },
        { label: "No", kind: "no" as const },
      ],
      plans: plans
        .map((plan) => ({ plan, ...companyChangeShown(plan) }))
        .map(({ button, ...one }) => ({
          ...one,
          label: button,
        })),
    }),
  });
});
export const companyChangeShown = ({ apply }: CompanyChangePlan) => ({
  button: apply ? "Change" : "No",
  line: "",
});

class Waits extends Schema.TaggedError<Waits>()("AvalonCompanyChangeWaits", {
  lines: Schema.Array(Schema.Unknown),
}) {}

/**
 * Runs a change as this person. An owner's is saved. Of a teammate's, what needs an owner is not:
 * the owners get a card with it, and the rest is saved. `waiting` counts what they were asked for.
 */
export const askingOwner = Effect.fn("AvalonCompanyChange.asking")(function* <A, E, R, E2, R2>(
  who: Omit<CompanyChanger, "by"> & { readonly by: AvalonPersonId },
  change: Effect.Effect<A, E, R>,
  /** Saves the part that needs no owner. */
  save: (changes: ReadonlyArray<Change>) => Effect.Effect<void, E2, R2>,
) {
  const { orgId, by } = who;
  // Part of a change under way, as one line of an Undo: whoever began that asks for all of it.
  if (yield* IsChanging) return { result: Option.some(yield* change), waiting: 0 };
  if (yield* ownerLevel(orgId, by))
    return { result: Option.some(yield* changingCompany(who, change)), waiting: 0 };
  const sql = yield* SqlClient.SqlClient;
  let lines: ReadonlyArray<ChangedLine> = [];
  const isDone = yield* sql
    .withTransaction(
      Effect.gen(function* () {
        const done = yield* changedCompany(who, change);
        // What it changes can't be told, so neither can whether it waits.
        if (done.lines === undefined) return yield* unavailable;
        lines = done.lines;
        // Taken back, and asked for instead.
        if (waitingIn(lines).length > 0) return yield* new Waits({ lines: [] });
        return Option.some(done.result);
      }),
    )
    .pipe(Effect.catchIf(Schema.is(Waits), () => Effect.succeed(Option.none<A>())));
  if (Option.isSome(isDone)) return { result: isDone, waiting: 0 };
  const waiting = waitingIn(lines);
  const rest = lines.filter((line) => !waiting.includes(line));
  yield* sql.withTransaction(
    Effect.gen(function* () {
      if (rest.length > 0) yield* changingCompany(who, save(toNow(rest)));
      yield* askOwners(orgId, by, waiting);
    }),
  );
  return { result: Option.none<A>(), waiting: waiting.length };
});

class NotKept extends Schema.TaggedError<NotKept>()("AvalonCompanyChangeNotKept", {}) {}
/** What a change would change, with nothing kept of it. */
export const wouldChange = Effect.fn("AvalonCompanyChange.would")(function* <A, E, R>(
  orgId: AvalonOrgId,
  change: Effect.Effect<A, E, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  let lines: ReadonlyArray<ChangedLine> | undefined;
  yield* sql
    .withTransaction(
      Effect.gen(function* () {
        lines = (yield* changedCompany({ orgId, by: null }, change)).lines;
        return yield* new NotKept();
      }),
    )
    .pipe(Effect.catchIf(Schema.is(NotKept), () => Effect.void));
  return lines ?? (yield* unavailable);
});

export const nowIs = (facts: CompanyFacts, key: string, raw: unknown) =>
  Equal.equals(facts.get(key)?.raw, raw);

/** A tap on a card that asks for a change of the company. */
export const runCompanyChange = Effect.fn("AvalonCompanyChange.run")(function* (
  tap: { readonly orgId: AvalonOrgId; readonly personId: AvalonPersonId },
  plan: CompanyChangePlan,
) {
  const { orgId, personId } = tap;
  if (!plan.apply)
    return { title: "Not changed", text: "You said no, so everything stays as it was." };
  const facts = yield* factsOf(yield* settleHistory(orgId));
  const left = plan.lines.filter(({ key, to }) => !nowIs(facts, key, to));
  if (left.length === 0)
    return { title: "Already changed", text: "Nothing here was different any more." };
  if (left.some(({ key, from }) => !nowIs(facts, key, from))) {
    const fresh = left.map(({ was: _was, from: _from, ...line }): ChangedLine => {
      const now = facts.get(line.key);
      return now === undefined ? line : { ...line, was: now.value, from: now.raw };
    });
    yield* askOwners(orgId, plan.by, fresh);
    return {
      title: "Not changed",
      text: "Something here changed since this was asked. A new card shows it as it is now.",
    };
  }
  const { waiting } = yield* askingOwner(
    { orgId, by: personId, ...(plan.by === personId ? {} : { asked: plan.by }) },
    saveChanges(orgId, personId, toNow(left)),
    (changes) => saveChanges(orgId, personId, changes),
  );
  return waiting > 0
    ? { title: "Asked an owner", text: "An owner has to approve this. They have a card for it." }
    : {
        title: "Changed",
        text: left.every(({ key }) => key === "zone")
          ? "Saved. Check-ins and due days follow the new time zone from now on."
          : left.some(({ key }) => key.startsWith(PROFILE_KEY))
            ? "Saved. Documents made from now on use these details."
            : "Saved.",
      };
});
