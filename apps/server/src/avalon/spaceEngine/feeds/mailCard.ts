import {
  avalonFeedMeans,
  AvalonChatError,
  type AvalonEngineFeedPlan,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { AvalonServer } from "../../AvalonServer.ts";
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
  readonly dates?: AvalonEngineFeedPlan["dateFormat"] | undefined;
};

/** The owner's plan for that mail, tried on the newest of it before anyone is asked. */
export const proposeMail = Effect.fn("SpaceFeeds.proposeMail")(function* (
  person: Person & { readonly home: string },
  company: Company,
  space: string,
  asked: MailAsked,
) {
  const { always = {}, kind } = asked;
  const owner = { id: person.personId, owner: true, roles: [] };
  const fields = transferFields(company.c, rightsOf(company.c, owner), kind);
  const meant =
    asked.fields ??
    fields.filter((one) => avalonFeedMeans(one) && !(one.name in always)).map((one) => one.name);
  return yield* (yield* feedsHere).propose(as(person), {
    orgId: person.orgId,
    plan: {
      space,
      kind,
      address: asked.from,
      ...(asked.subject === undefined ? {} : { subject: asked.subject }),
      fields: Object.entries(always).map(([field, value]) => ({
        field,
        read: { _tag: "always" as const, value },
      })),
      meant,
      currency: person.home,
      ...(asked.dates === undefined ? {} : { dateFormat: asked.dates }),
    },
  });
});

/** An owner's tap on that card. Whoever taps is asked again whether they are an owner. */
export const takeMailFromCard = Effect.fn("SpaceFeeds.takeFromCard")(function* (
  tap: Person,
  sealed: SealedFeed,
) {
  return yield* Effect.flatMap(feedsHere, (feeds) =>
    feeds.take(as(tap), { orgId: tap.orgId, ...sealed }),
  ).pipe(
    Effect.map(({ plan }) => ({
      title: "Turned on",
      text: `Mail from ${plan.address} is added on its own from now on. Change or stop it in the Space under Manage, From mail.`,
    })),
    Effect.catchTags({
      AvalonChatError: (error) =>
        Effect.succeed({ title: "Nothing changed", text: error.message, refused: true as const }),
    }),
  );
});
