import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import {
  AvalonChatError,
  AvalonPersonId,
  AvalonChatId,
  AvalonWakeupId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import {
  AvalonCompanyBank,
  AvalonCompanyBrand,
  AvalonCompanyProfileSetInput,
  AvalonSacCode,
} from "@t3tools/contracts/avalonFinance";
import { AvalonDay } from "@t3tools/contracts/avalonMoney";
import { regionOf } from "@t3tools/contracts/avalonRegion";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AvalonOwnerTimeZone } from "@t3tools/contracts/avalonTriggers";
import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { stableStringify } from "@t3tools/shared/relaySigning";
import { iso } from "../dayText.ts";
import { FIRST_DAY, ratesInto, readyFor } from "./referenceRates.ts";
import { AvalonToolText } from "./leadSchemas.ts";
import { takeLogo } from "../gendocs/brand.ts";
import { AvalonDocRenderer } from "../gendocs/render.ts";
import { effectiveAudience, turnChat } from "../lead/Audience.ts";
import { fileReadThisTurn, outsideStamp, CHECK_IT } from "../lead/OutsideContent.ts";
import { setUpAsked } from "../shell/setUp.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import {
  companyPlans,
  linesSaid,
  nameOf,
  openCompanyAsks,
  saveChanges,
  toNow,
  waitingIn,
  wouldChange,
} from "./companyChange.ts";
import { changingCompany } from "./companyHistory.ts";
import { agentProfile, notRegisteredFact, setProfile } from "./companyProfile.ts";
import { sealPlans } from "../widgets/cardPlans.ts";
import { admitted, type Lead, leadTool, retryKey, sourceOf, writerFor } from "./leadWork.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { ownTypedTurn } from "../lead/awaySet.ts";
import { ownerZone } from "./recordRows.ts";
import { WEEK } from "../spaceEngine/workdays.ts";

/** The lead tools for lists and money. Model-facing text lives in `mcp/tools.ts`. */

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

/**
 * A yes/no choice card Avalon posts for a lead, so the owner's tap answers exactly the one thing it
 * was made for, bound to it by `bind` in the card's own commit. A retry with the same
 * `clientMessageId` finds the same card. Its detail is shown whole; a long one folds on screen.
 */
/**
 * The owner or co-owner whose own typed words, in their own chat with this agent, are all that woke
 * a turn that read no outside text and came with no file, not even a logo: what they ask of the
 * company's set-up applies with no card. A set-up turn's changes, and a co-owner's first word, are
 * the agent's own suggestions, so they keep their cards.
 */
const ownerTypedAsk = Effect.fn("AvalonOwnerCards.ownerTypedAsk")(function* (lead: Lead) {
  if ((yield* outsideStamp(lead)) !== undefined) return undefined;
  if ((yield* fileReadThisTurn(lead)) === "file") return undefined;
  const typed = yield* ownTypedTurn(lead);
  if (typed === null) return undefined;
  const personId = AvalonPersonId.make(typed.personId);
  if (!(yield* ownerLevel(lead.orgId, personId))) return undefined;
  const setUp = yield* setUpAsked({
    ...typed,
    orgId: lead.orgId,
    agentId: lead.agentId,
    owner: true,
  });
  return setUp ? undefined : personId;
});

const askOwner = Effect.fn("AvalonOwnerCards.ask")(function* (
  lead: Lead,
  input: {
    readonly chatId: string;
    readonly clientMessageId: string;
    readonly question: string;
    readonly detail: string;
    readonly yes: string;
    readonly no: string;
    readonly image?: { readonly attachmentId: string; readonly mimeType: string };
  },
  bind: (widgetId: string) => Effect.Effect<void, SqlError.SqlError, SqlClient.SqlClient>,
) {
  const sql = yield* SqlClient.SqlClient;
  const widget = yield* (yield* AvalonLevelGate).ask(
    { ...lead, wakeupId: AvalonWakeupId.make(lead.wakeupId) },
    {
      chatId: AvalonChatId.make(input.chatId),
      clientMessageId: input.clientMessageId,
      question: input.question,
      detail: input.detail,
      options: [
        { label: input.yes, kind: "yes" },
        { label: input.no, kind: "no" },
      ],
      ...(input.image === undefined ? {} : { image: input.image }),
    },
    (card) => bind(card.widgetId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  );
  return widget.widgetId;
});

const ProfileText = Schema.NullOr(AvalonToolText(500));

export const ProfileInput = Schema.Struct({
  sourceEventId: Schema.optional(TrimmedNonEmptyString),
  rates: Schema.optional(Schema.Boolean),
  ratesOn: Schema.optional(AvalonDay),
  set: Schema.optional(
    Schema.Struct({
      legalName: Schema.optional(ProfileText),
      tradeName: Schema.optional(ProfileText),
      address: Schema.optional(ProfileText),
      taxId: Schema.optional(ProfileText),
      pan: Schema.optional(ProfileText),
      placeOfSupply: Schema.optional(ProfileText),
      sac: Schema.optional(Schema.NullOr(AvalonSacCode)),
      lutNumber: AvalonCompanyProfileSetInput.fields.lutNumber,
      lutDate: AvalonCompanyProfileSetInput.fields.lutDate,
      startedOn: AvalonCompanyProfileSetInput.fields.startedOn,
      daysOff: Schema.optional(Schema.Array(Schema.Literals(WEEK)).check(Schema.isMaxLength(6))),
      openHours: AvalonCompanyProfileSetInput.fields.openHours,
      holidays: AvalonCompanyProfileSetInput.fields.holidays,
      timeZone: Schema.optional(AvalonOwnerTimeZone.fields.timeZone),
      bank: Schema.optional(
        Schema.Struct({
          accountName: Schema.optional(AvalonCompanyBank.fields.accountName),
          accountNumber: Schema.optional(AvalonCompanyBank.fields.accountNumber),
          code: Schema.optional(ProfileText),
          bankName: Schema.optional(AvalonCompanyBank.fields.bankName),
          branch: Schema.optional(AvalonCompanyBank.fields.branch),
          upi: Schema.optional(AvalonCompanyBank.fields.upi),
        }),
      ),
      logo: Schema.optional(Schema.NullOr(AvalonToolText(128))),
      brand: Schema.optional(
        Schema.Struct({
          primaryColor: Schema.optional(AvalonCompanyBrand.fields.primaryColor),
          secondaryColor: Schema.optional(AvalonCompanyBrand.fields.secondaryColor),
          font: Schema.optional(AvalonCompanyBrand.fields.font),
          footer: Schema.optional(AvalonCompanyBrand.fields.footer),
        }),
      ),
    }),
  ),
});

export const ProfileResult = Schema.Struct({
  profile: Schema.Record(Schema.String, Schema.Unknown),
  rev: Schema.Number,
  /** What a set asked for, waiting on the owner's Confirm on the card Avalon showed them. */
  proposed: Schema.optional(Schema.Array(Schema.String)),
  /** What a set changed at once, old beside new: the owner level typed the ask themselves. */
  changed: Schema.optional(Schema.Array(Schema.String)),
  next: Schema.optional(Schema.String),
  /** The company said it is not registered for its tax. */
  taxNote: Schema.optional(Schema.String),
  /** Why the rates asked for aren't here. */
  ratesNote: Schema.optional(Schema.String),
  /** A new company's country isn't chosen: Avalon knows no currency or tax for it yet. */
  countryNeeded: Schema.optional(Schema.String),
  sensitive: Schema.Literal(true),
});

const PAN = {
  like: "[A-Z]{5}[0-9]{4}[A-Z]",
  say: "That isn't a PAN. It has 5 letters, 4 digits and a letter.",
};
/** No country's own bank codes are written like one, so an agent gives either as the bank's code. */
const SWIFT = /^[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/;

/** The tax number and bank code an agent gives, checked as the country writes them, in the fields that keep them. */
const written = Effect.fnUntraced(function* (
  country: string | null | undefined,
  {
    taxId,
    pan,
    bank,
    daysOff,
    holidays,
    ...rest
  }: Omit<NonNullable<(typeof ProfileInput.Type)["set"]>, "logo">,
) {
  const region = regionOf(country);
  const isIndia = region?.byState !== undefined;
  const fits = Effect.fnUntraced(function* (
    said: string | null | undefined,
    as: { readonly like: string; readonly say: string } | undefined,
  ) {
    const value = said?.replace(/[\s-]/g, "").toUpperCase();
    if (value !== undefined && as !== undefined && !new RegExp(`^(?:${as.like})$`).test(value))
      return yield* invalid(`${as.say} Nothing changed.`);
    return as === undefined ? said : said === null ? null : value;
  });
  const ownPan = yield* fits(pan, PAN);
  const number = yield* fits(taxId, region?.ownTaxNumber);
  const { code: given, ...account } = bank ?? {};
  const asSwift = given?.replace(/\s/g, "").toUpperCase();
  const bic = asSwift !== undefined && SWIFT.test(asSwift) ? asSwift : undefined;
  const bankCode = yield* fits(
    bic === undefined ? given : undefined,
    region?.bankCode ?? { like: "[0-9A-Z]{3,20}", say: "That isn't a bank code." },
  );
  return {
    ...rest,
    ...(daysOff === undefined
      ? {}
      : { daysOff: WEEK.flatMap((name, day) => (daysOff.includes(name) ? [day] : [])) }),
    ...(holidays === undefined
      ? {}
      : { holidays: holidays.toSorted((a, b) => (a.day < b.day ? -1 : 1)) }),
    ...(ownPan === undefined ? {} : { pan: ownPan }),
    ...(number === undefined ? {} : isIndia ? { gstin: number } : { taxNumber: number }),
    ...(bank === undefined
      ? {}
      : {
          bank: {
            ...account,
            ...(bic === undefined ? {} : { swift: bic }),
            ...(bankCode === undefined ? {} : isIndia ? { ifsc: bankCode } : { code: bankCode }),
          },
        }),
  };
});

/** The rates an agent asked for, into the company's currency, or why there are none. */
const askedRates = Effect.fnUntraced(function* (
  home: string,
  { rates, ratesOn }: Pick<typeof ProfileInput.Type, "rates" | "ratesOn">,
) {
  if (ratesOn === undefined && rates !== true) return {};
  const day = ratesOn ?? iso(yield* Clock.currentTimeMillis).slice(0, 10);
  yield* readyFor(day);
  const { held, rates: found } = yield* ratesInto(home, day);
  if (found.length > 0) return { referenceRates: found };
  return {
    ratesNote:
      held === undefined
        ? day < FIRST_DAY
          ? `The European Central Bank's rates start on ${FIRST_DAY}.`
          : `Avalon Flow is still getting the rates for ${day}. Ask again in a few minutes.`
        : `The European Central Bank published no rate for ${home} on ${held}, so there are none into it.`,
  };
});

const runProfile = Effect.fnUntraced(function* (lead: Lead, input: typeof ProfileInput.Type) {
  yield* admitted(lead, "company_profile", input);
  const { profile: current, shown: before, countryNeeded } = yield* agentProfile(lead.orgId);
  let proposed: ReadonlyArray<string> | undefined;
  let changed: ReadonlyArray<string> | undefined;
  if (input.set !== undefined) {
    if (input.sourceEventId === undefined)
      return yield* invalid("Pass this turn's sourceEventId to change the profile.");
    yield* sourceOf(lead, input.sourceEventId);
    const { logo: logoId, ...said } = input.set;
    const fields = yield* written(current.country, said);
    // The logo is an image the owner sent in this chat, copied now so clearing the chat keeps it.
    const taken =
      typeof logoId === "string"
        ? yield* takeLogo(
            lead.orgId,
            (yield* writerFor(lead)).chatId,
            logoId,
            (yield* effectiveAudience(lead)) !== "owner_only",
          )
        : undefined;
    // Drawn once as documents draw it, where Typst is here already, so the card shows a real logo.
    const renderer = yield* Effect.serviceOption(AvalonDocRenderer);
    const undrawable =
      taken === undefined || Option.isNone(renderer)
        ? undefined
        : yield* renderer.value.drawable({ bytes: taken.bytes, extension: taken.extension });
    if (undrawable !== undefined)
      return yield* invalid(
        `That logo can't be used: it didn't draw (${undrawable}). Send it again or as a PNG. Nothing changed.`,
      );
    const asked = {
      ...fields,
      ...(logoId === undefined ? {} : { logo: taken?.logo ?? null }),
    };
    const { timeZone, ...details } = asked;
    const { orgId, agentId } = lead;
    const wants = yield* wouldChange(
      orgId,
      Effect.gen(function* () {
        yield* setProfile(orgId, { _tag: "agent", agentId }, details, undefined);
        if (timeZone !== undefined)
          yield* saveChanges(orgId, agentId, [{ key: "zone", to: timeZone }]);
      }),
    );
    // Its newer card closes the older one, so what that one asked for comes along.
    const earlier = yield* openCompanyAsks(orgId, agentId);
    const wanted = new Set(wants.map(({ key }) => key));
    const lines = [...wants, ...(earlier[0]?.lines ?? []).filter(({ key }) => !wanted.has(key))];
    const says = yield* linesSaid(orgId, lines);
    const now = yield* Clock.currentTimeMillis;
    const typist =
      earlier.length === 0 && lines.length > 0 && waitingIn(lines).length === 0
        ? yield* ownerTypedAsk(lead)
        : undefined;
    if (typist !== undefined) {
      // Saved as a tap saves it, as theirs: they asked, not the agent.
      yield* changingCompany({ orgId, by: typist }, saveChanges(orgId, typist, toNow(lines)));
      changed = says;
    } else if (wants.length > 0) {
      // Asked where the turn was asked: a co-owner's turn can't post in the owner's own chat.
      const chat = yield* turnChat(lead);
      if (chat === undefined) return yield* invalid("There is no owner chat to confirm this in.");
      // Bank details and tax ids go on invoices: they change only by the owner's own Confirm.
      const stamp = yield* outsideStamp(lead);
      const read = stamp === undefined ? [] : [CHECK_IT];
      const plans = companyPlans(
        { by: agentId, byName: yield* nameOf(orgId, agentId) },
        lines,
        true,
      );
      const asks = retryKey(
        `${orgId}|${agentId}|${lead.wakeupId}|${before.rev}|${stableStringify(lines)}`,
      );
      const posted = yield* askOwner(
        lead,
        {
          chatId: chat.chatId,
          clientMessageId: `${STORED_ID.profile}pc_${asks}`,
          question: "Change the company profile?",
          detail: [...says, ...read].join("\n"),
          yes: "Change it",
          no: "Cancel",
          ...(taken === undefined ? {} : { image: taken.shown }),
        },
        (widgetId) =>
          sealPlans({
            orgId,
            chatId: AvalonChatId.make(chat.chatId),
            widgetId: AvalonWidgetId.make(widgetId),
            plans: plans.map((plan, i) => ({ optionId: `option-${i + 1}`, plan })),
            now,
          }),
      );
      yield* (yield* AvalonLevelGate).closeReplaced(
        lead,
        earlier.map(({ widgetId }) => widgetId).filter((one) => one !== posted),
      );
      proposed = says;
    }
  }
  const after = changed === undefined ? undefined : yield* agentProfile(lead.orgId);
  const { rev, updatedAt: _updatedAt, bank, ...rest } = after?.shown ?? before;
  const kept = (value: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(value).filter(([, one]) => one !== null));
  // The tool's description doesn't name a phone number, so it gives none.
  const { gstin, taxNumber, daysOff, phone: _phone, ...others } = rest;
  const { ifsc, code, ...account } = bank;
  const region = regionOf(current.country);
  const shownBank = kept({ ...account, code: ifsc ?? code ?? null });
  const number = gstin ?? taxNumber;
  const taxNote = notRegisteredFact(after?.profile ?? current);
  const { referenceRates, ratesNote } =
    countryNeeded === undefined ? yield* askedRates(current.homeCurrency, input) : {};
  return {
    profile: {
      ...kept(others),
      ...(daysOff === undefined ? {} : { daysOff: daysOff.map((day) => WEEK[day]!) }),
      timeZone: yield* ownerZone(lead.orgId),
      ...(number ? { taxId: number, taxIdCalled: region?.taxIdLabel } : {}),
      ...(Object.keys(shownBank).length === 0 ? {} : { bank: shownBank }),
      ...(referenceRates === undefined ? {} : { referenceRates }),
    },
    rev,
    ...(proposed === undefined
      ? {}
      : {
          proposed: [...proposed],
          next: "Nothing has changed yet. Avalon Flow showed it on a card in this chat; it applies when they tap Change it. Say so in one line.",
        }),
    ...(changed === undefined
      ? {}
      : {
          changed: [...changed],
          next: "Saved now, with no card: they asked for it themselves. Say in one line what changed.",
        }),
    ...(taxNote === undefined ? {} : { taxNote }),
    ...(ratesNote === undefined ? {} : { ratesNote }),
    ...(countryNeeded === undefined ? {} : { countryNeeded }),
    sensitive: true as const,
  };
});

export const profile = leadTool("AvalonWorkTools.profile", runProfile);
