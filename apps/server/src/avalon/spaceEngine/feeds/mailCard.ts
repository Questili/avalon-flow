import {
  avalonFeedMeans,
  AvalonChatError,
  type AvalonChoiceOutcome,
  type AvalonEngineFeedPlan,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { AvalonServer } from "../../AvalonServer.ts";
import type { SpaceMailPlan } from "../../widgets/cardPlans.ts";
import type { Company } from "../types.ts";
import { rightsOf } from "../service/rights.ts";
import { transferFields } from "../transfer/columns.ts";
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

/** The yes on Avalon's own card about a sender (`offerMail.ts`), in the tap's transaction. */
export const takeOfferFromCard = Effect.fn("SpaceFeeds.takeOfferFromCard")(function* (
  tap: Person,
  plan: SpaceMailPlan,
): Effect.fn.Return<AvalonChoiceOutcome, AvalonChatError> {
  yield* (yield* feedsHere).takeOffer(as(tap), { orgId: tap.orgId, plan });
  return {
    title: "Turned on",
    text: `Your ${plan.label} now follows mail from ${plan.plan.address}.`,
  };
});
