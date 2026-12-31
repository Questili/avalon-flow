import {
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { avalonFeedMeans, type AvalonEngineFeedPlan } from "@t3tools/contracts/avalonEngineFeeds";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { AvalonServer } from "../../AvalonServer.ts";
import type { Company } from "../types.ts";
import { rightsOf } from "../service/rights.ts";
import { transferFields } from "../transfer/columns.ts";
import type { OwnPlanAsked, OwnPlanTap } from "./ownPlan.ts";
import { type SealedFeed, SpaceFeeds } from "./SpaceFeeds.ts";

type Person = { readonly orgId: AvalonOrgId; readonly personId: AvalonPersonId };
const as = ({ orgId, personId }: Person) => [{ _tag: "person" as const, orgId, personId }];

const feedsHere = Effect.gen(function* () {
  const direct = yield* Effect.serviceOption(SpaceFeeds);
  if (Option.isSome(direct)) return direct.value;
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const services = Option.flatMap(avalon, (one) => one.services);
  if (Option.isSome(services)) {
    const found = Context.getOption(services.value, SpaceFeeds);
    if (Option.isSome(found)) return found.value;
  }
  return yield* new AvalonChatError({
    reason: "unavailable",
    message: "Spaces can't take mail on this host right now.",
  });
});

/** What an agent says of the mail: who from and what it becomes. The rest is read by meaning. */
type MailAsked = {
  readonly from: string;
  readonly kind: string;
  readonly subject?: string | undefined;
  readonly fields?: ReadonlyArray<string> | undefined;
  readonly always?: Readonly<Record<string, string>> | undefined;
  /** What the asker paid themselves, from their own mailbox. */
  readonly own?: true | undefined;
  readonly dates?: AvalonEngineFeedPlan["dateFormat"] | undefined;
  readonly currency?: string | undefined;
};

/** The asker's plan for that mail, tried on the newest of it before anyone is asked. */
export const proposeMail = Effect.fn("SpaceFeeds.proposeMail")(function* (
  person: Person & { readonly home: string },
  company: Company,
  space: string,
  asked: MailAsked,
) {
  const { always = {}, kind, own } = asked;
  const from = {
    space,
    kind,
    address: asked.from,
    ...(asked.subject === undefined ? {} : { subject: asked.subject }),
    currency: asked.currency ?? person.home,
  };
  if (own === true)
    return yield* (yield* feedsHere).propose(as(person), {
      orgId: person.orgId,
      own,
      plan: { ...from, fields: [], meant: [] },
    });
  const owner = { id: person.personId, owner: true, roles: [] };
  const fields = transferFields(company.c, rightsOf(company.c, owner), kind);
  const meant =
    asked.fields ??
    fields.filter((one) => avalonFeedMeans(one) && !(one.name in always)).map((one) => one.name);
  return yield* (yield* feedsHere).propose(as(person), {
    orgId: person.orgId,
    plan: {
      ...from,
      fields: Object.entries(always).map(([field, value]) => ({
        field,
        read: { _tag: "always" as const, value },
      })),
      meant,
      ...(asked.dates === undefined ? {} : { dateFormat: asked.dates }),
    },
  });
});

/** The tap on that card. Whoever taps is asked again whether it is theirs to turn on. */
export const takeMailFromCard = Effect.fn("SpaceFeeds.takeFromCard")(function* (
  tap: Person,
  sealed: SealedFeed,
) {
  return yield* Effect.flatMap(feedsHere, (feeds) =>
    feeds.take(as(tap), { orgId: tap.orgId, ...sealed }),
  ).pipe(
    Effect.map(({ own, plan }) => ({
      title: "Turned on",
      text:
        own === true
          ? `New mail from ${plan.address} is read from now on. You are asked about each new shop in the Space under What I paid, where you can stop it too.`
          : `Mail from ${plan.address} is added on its own from now on. Change or stop it in the Space under Manage, From mail.`,
    })),
    Effect.catchTags({
      AvalonChatError: (error) =>
        Effect.succeed({ title: "Nothing changed", text: error.message, refused: true as const }),
    }),
  );
});

/** All of the asker's subscriptions as one card, or how far their old mail is read by now. */
export const proposeSubscriptions = Effect.fn("SpaceFeeds.proposeSubscriptions")(function* (
  person: Person,
  asked: OwnPlanAsked,
) {
  return yield* (yield* feedsHere).proposePlan(as(person), { orgId: person.orgId, ...asked });
});

/** The tap on that card, with the lines its person took off. Refused, nothing of it is there. */
export const takePlanFromCard = Effect.fn("SpaceFeeds.takePlanFromCard")(function* (
  tap: Person,
  input: OwnPlanTap,
) {
  return yield* Effect.flatMap(feedsHere, (feeds) =>
    feeds.takePlan(as(tap), { orgId: tap.orgId, ...input }),
  ).pipe(
    Effect.map(({ leftOut, linked, owed, payments, spaceName, subscriptions }) => ({
      title: subscriptions === 1 ? "1 subscription added" : `${subscriptions} subscriptions added`,
      text: [
        payments === 0
          ? "No old payments were added."
          : `${payments} old ${payments === 1 ? "payment" : "payments"}, ${owed.join(" and ")} owed to you.`,
        ...(linked === 0
          ? []
          : [`${linked} already there ${linked === 1 ? "goes" : "go"} under them.`]),
        ...(leftOut.length === 0 ? [] : [`Left out: ${leftOut.join(", ")}.`]),
        `Their payments are added on their own from now on. See and stop them in ${spaceName}, under What I paid.`,
      ].join(" "),
    })),
    Effect.catchTags({
      AvalonChatError: (error) =>
        Effect.succeed({ title: "Nothing changed", text: error.message, refused: true as const }),
    }),
  );
});
