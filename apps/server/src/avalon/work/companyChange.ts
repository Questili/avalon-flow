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
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { tell, tellOwners } from "../bell/bell.ts";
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

const OPEN_TO = "services.*.open_to";
const SERVICE_KEY = "services/";
/** A service opened to everyone waits for an owner; one closed again never does. */
const opens = ({ at, to }: ChangedLine) => at === OPEN_TO && to === "everyone";
/** What the card for one service asks, which is about nothing else. */
const openingIn = (lines: ReadonlyArray<ChangedLine>) =>
  lines.length === 1 && opens(lines[0]!) ? lines[0] : undefined;

/** What a teammate's change waits for an owner with. A new country's days off go with the country. */
export const waitingIn = (lines: ReadonlyArray<ChangedLine>) => {
  const moves = lines.some(({ at }) => at === "details.country");
  return lines.filter(
    (line) =>
      (placeOf(line.at)?.tap === "always" && (line.at !== OPEN_TO || opens(line))) ||
      (moves && line.at === "time.days_off"),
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
const PlanLines = Schema.Struct({
  widgetId: Schema.String,
  by: Schema.String,
  json: Schema.String,
});
const decodeAsked = Schema.decodeUnknownEffect(PlanLines);

/** Cards that still take a tap, newest first. */
const openAsks = Effect.fn("AvalonCompanyChange.openAsks")(function* (
  orgId: AvalonOrgId,
  by?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const rows = yield* sql`SELECT p.widget_id AS "widgetId", json_extract(p.plan_json, '$.by') AS by,
      json_extract(p.plan_json, '$.lines') AS json
    FROM avalon_card_plans p JOIN avalon_widgets w ON w.org_id = p.org_id
      AND w.widget_id = p.widget_id AND w.closed_at IS NULL
    WHERE p.org_id = ${orgId} AND json_extract(p.plan_json, '$.kind') = 'company_change'
      AND json_extract(p.plan_json, '$.apply') = 1
      AND (${by ?? null} IS NULL OR json_extract(p.plan_json, '$.by') = ${by ?? null})
      AND (w.updated_at > ${iso(now - AVALON_CHOICE_CARD_TTL_MS)} OR EXISTS (SELECT 1
        FROM avalon_asks a WHERE a.org_id = w.org_id AND a.widget_id = w.widget_id
          AND a.ending IS NULL AND a.expires_at > ${now}))
    ORDER BY p.created_at DESC, p.widget_id`;
  return yield* Effect.forEach(rows, (row) =>
    Effect.gen(function* () {
      const { widgetId, json, ...asked } = yield* decodeAsked(row);
      return {
        ...asked,
        widgetId: AvalonWidgetId.make(widgetId),
        lines: yield* decodeLines(json),
      };
    }),
  );
});
/** This asker's own cards but for services to open: a newer ask takes their place and carries them along. */
export const openCompanyAsks = (orgId: AvalonOrgId, by: string) =>
  Effect.map(openAsks(orgId, by), (asks) =>
    asks.filter(({ lines }) => openingIn(lines) === undefined),
  );
/** The services the owners are asked to open to everyone, each with its card and who asked. */
export const openingAsks = (orgId: AvalonOrgId) =>
  Effect.map(openAsks(orgId), (asks) =>
    asks.flatMap(({ widgetId, by, lines }) => {
      const line = openingIn(lines);
      return line === undefined
        ? []
        : [{ widgetId, by, connectionId: line.key.slice(SERVICE_KEY.length) }];
    }),
  );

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
    { ...about, apply: false, lines },
  ];
};

/** One card for the owners, whoever of them answers first, in place of the asker's earlier `replaces`. */
const postToOwners = Effect.fn("AvalonCompanyChange.postToOwners")(function* (
  orgId: AvalonOrgId,
  asker: { readonly by: string; readonly byName: string },
  card: {
    readonly about: string;
    readonly question: string;
    readonly says: ReadonlyArray<string>;
    readonly lines: ReadonlyArray<ChangedLine>;
    readonly replaces?: ReadonlyArray<AvalonWidgetId>;
    /** What a company with no agent to ask reads instead, in the owners' bells. */
    readonly news: { readonly title: string; readonly line: string };
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* AvalonChatService;
  const { about, lines } = card;
  const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
  const now = yield* Clock.currentTimeMillis;
  if (lead === undefined)
    return yield* tellOwners({
      orgId,
      coOwners: true,
      news: {
        id: `${about}:${now}`,
        title: cutText(card.news.title, 120),
        line: cutText(card.news.line, 200),
        to: { _tag: "person", personId: AvalonPersonId.make(asker.by) },
      },
    });
  for (const widgetId of card.replaces ?? [])
    yield* chat.closeReplaced({
      orgId,
      widgetId,
      outcome: { title: "Replaced", text: "A newer card asks for this and what came since." },
    });
  const plans = companyPlans(asker, lines);
  const detail = card.says.join("\n");
  yield* chat.openHostAsk({
    source: "host",
    orgId,
    agentId: AvalonAgentId.make(lead.agentId),
    to: { level: "owner" },
    about: [about],
    clientId: `${about}:${now}`,
    expiresAt: now + ASK_LIFE_MS,
    render: () => ({
      question: cutText(card.question, 240),
      detail,
      // What an ask draws: its detail alone is for the bell and older phones.
      blocks: {
        v: AVALON_ASK_BLOCKS_VERSION,
        show: [{ type: "text", text: detail, fallback: cutText(detail, 600) }],
        ask: [],
        buttons: plans.map((plan, i) => ({
          id: `option-${i + 1}`,
          label: companyChangeShown(plan).button,
          does: "answer" as const,
        })),
      },
      options: [
        { label: companyChangeShown(plans[0]).button, kind: "yes" as const },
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

/** What a card that asks to open a service is about, before the service's id. */
const OPENING_ABOUT = `company-change:${SERVICE_KEY}`;

/** Asks the owners to open one service to everyone, unless they are being asked already. */
export const askToOpen = Effect.fn("AvalonCompanyChange.askToOpen")(function* (
  orgId: AvalonOrgId,
  by: string,
  service: { readonly connectionId: string; readonly label: string },
) {
  const { connectionId, label } = service;
  if ((yield* openingAsks(orgId)).some((ask) => ask.connectionId === connectionId)) return;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ host: string; openTo: string | null }>`SELECT url_host AS host,
      open_to_person AS "openTo"
    FROM avalon_connections WHERE org_id = ${orgId} AND connection_id = ${connectionId}`;
  if (row === undefined) return yield* unavailable;
  const byName = yield* nameOf(orgId, by);
  const { host, openTo } = row;
  const connector = openTo === null ? undefined : yield* nameOf(orgId, openTo);
  const says = [
    ...(connector === undefined ? [] : [`${connector} connected it, at ${host}.`]),
    ...(openTo === by ? [] : [`${byName} asks to open it.`]),
    `Only ${connector === undefined ? "owners" : `${connector} and the owners`} can use it now. If you open it, everyone on the team can use it through the company's agents. Payments, outgoing mail, access changes and deletions still wait for an owner.`,
  ];
  yield* postToOwners(
    orgId,
    { by, byName },
    {
      about: `${OPENING_ABOUT}${connectionId}`,
      question: `Open ${label} to everyone?`,
      says,
      lines: [
        {
          key: `${SERVICE_KEY}${connectionId}`,
          at: OPEN_TO,
          names: [label],
          was: "owners",
          from: "owners",
          now: "everyone",
          to: "everyone",
        },
      ],
      news: { title: `${byName} asks to open ${label} to everyone`, line: says[0]! },
    },
  );
});

/** The card being tapped, which its own answer closes. */
const AnsweringCard = Context.Reference<string | undefined>(
  "t3/avalon/work/companyChange/AnsweringCard",
  { defaultValue: () => undefined },
);

const SETTLED = {
  opened: (service: string, by: string) => ({
    outcome: { title: "Open to everyone", text: `${by} opened ${service} to everyone.` },
    news: { title: `${service} is open to everyone`, line: `${by} said yes.` },
  }),
  kept: (service: string, by: string) => ({
    outcome: { title: "Not opened", text: `${by} left ${service} as it is.` },
    news: {
      title: `${service} isn't open to everyone`,
      line: `${by} said no, so it stays as it is.`,
    },
  }),
  taken_back: (service: string, by: string) => ({
    outcome: { title: "Taken back", text: `${by} took this back. ${service} stays as it is.` },
    // Only whoever asked takes it back, so there is nobody to tell.
    news: undefined,
  }),
  disconnected: (service: string, by: string) => ({
    outcome: { title: "Disconnected", text: `${by} disconnected ${service}. Nothing to open.` },
    news: { title: `${service} was disconnected`, line: `${by} disconnected it before an answer.` },
  }),
} as const;

/** Closes the card that asks to open this service, and tells whoever asked how it ended. */
export const settleOpening = Effect.fn("AvalonCompanyChange.settleOpening")(function* (
  orgId: AvalonOrgId,
  service: { readonly connectionId: string; readonly label: string },
  how: keyof typeof SETTLED,
  by: string,
) {
  const asks = (yield* openingAsks(orgId)).filter(
    (ask) => ask.connectionId === service.connectionId && (how !== "taken_back" || ask.by === by),
  );
  const answering = yield* AnsweringCard;
  const chat = yield* AvalonChatService;
  const { outcome, news } = SETTLED[how](service.label, yield* nameOf(orgId, by));
  for (const ask of asks) {
    if (ask.widgetId !== answering)
      yield* chat.closeReplaced({ orgId, widgetId: ask.widgetId, outcome });
    if (news !== undefined && ask.by !== by)
      yield* tell({
        orgId,
        personId: ask.by,
        news: [
          {
            id: `service-open:${ask.widgetId}`,
            title: cutText(news.title, 120),
            line: news.line,
            to: { _tag: "settings" },
          },
        ],
      });
  }
  // One the owners dismissed takes no Undo from then on.
  if (how !== "taken_back")
    yield* chat.mootAsks({
      orgId,
      reason: {
        kind: "record",
        key: `${OPENING_ABOUT}${service.connectionId}`,
        state: how,
        text: outcome.text,
      },
    });
});

/** What the owners are asked for: each service to open on a card of its own, the rest on one. */
const askOwners = Effect.fn("AvalonCompanyChange.askOwners")(function* (
  orgId: AvalonOrgId,
  by: string,
  waiting: ReadonlyArray<ChangedLine>,
) {
  for (const { key, names } of waiting.filter(opens))
    yield* askToOpen(orgId, by, {
      connectionId: key.slice(SERVICE_KEY.length),
      label: names[0] ?? "this service",
    });
  const asked = waiting.filter((line) => !opens(line));
  if (asked.length === 0) return;
  const earlier = yield* openCompanyAsks(orgId, by);
  const keys = new Set(asked.map(({ key }) => key));
  const lines = [...asked, ...(earlier[0]?.lines ?? []).filter(({ key }) => !keys.has(key))];
  const byName = yield* nameOf(orgId, by);
  const says = yield* linesSaid(orgId, lines);
  yield* postToOwners(
    orgId,
    { by, byName },
    {
      about: `company-change:${by}`,
      question: `${byName} asks to change company settings. Change them?`,
      says,
      lines,
      replaces: earlier.map(({ widgetId }) => widgetId),
      news: { title: `${byName} asks to change company settings`, line: says.join(", ") },
    },
  );
});
export const companyChangeShown = ({ apply, lines }: CompanyChangePlan) => ({
  button: !apply ? "No" : openingIn(lines) === undefined ? "Change" : "Open to everyone",
  line: "",
});
/** Whether only an owner may answer it, yes or no: nobody else may turn down what isn't theirs. */
export const ownersAnswer = ({ lines }: CompanyChangePlan) => openingIn(lines) !== undefined;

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
  tap: {
    readonly orgId: AvalonOrgId;
    readonly personId: AvalonPersonId;
    readonly widget: { readonly widgetId: AvalonWidgetId };
  },
  plan: CompanyChangePlan,
) {
  const { orgId, personId } = tap;
  const opening = openingIn(plan.lines);
  const label = opening?.names[0] ?? "The service";
  if (!plan.apply) {
    if (opening === undefined)
      return { title: "Not changed", text: "You said no, so everything stays as it was." };
    const service = { connectionId: opening.key.slice(SERVICE_KEY.length), label };
    yield* settleOpening(orgId, service, "kept", personId).pipe(
      Effect.provideService(AnsweringCard, tap.widget.widgetId),
    );
    return { title: "Not opened", text: `${label} stays as it is.` };
  }
  const facts = yield* factsOf(yield* settleHistory(orgId));
  const gone = plan.lines.filter(({ at, key }) => at === OPEN_TO && !facts.has(key));
  const left = plan.lines.filter(
    (line) => !gone.includes(line) && !nowIs(facts, line.key, line.to),
  );
  if (left.length === 0 && gone.length > 0)
    return { title: "Nothing changed", text: `${gone[0]!.names[0]} was disconnected.` };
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
  ).pipe(Effect.provideService(AnsweringCard, tap.widget.widgetId));
  if (waiting === 0 && opening !== undefined)
    return { title: "Open to everyone", text: `Everyone on the team can use ${label} now.` };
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
