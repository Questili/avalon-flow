import { formatAvalonMoney, AVALON_CURRENCY_CODES } from "@t3tools/contracts/avalonCurrency";
import {
  avalonFeedMeans,
  type AvalonEngineFeed,
  type AvalonEngineFeedItem,
  type AvalonEngineFeedItemInput,
  type AvalonEngineFeedPlan,
  type AvalonEngineFeedRead,
  type AvalonEngineFeedTry,
} from "@t3tools/contracts/avalonEngineFeeds";
import type { AvalonEngineTransferField } from "@t3tools/contracts/avalonEngineTransfer";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { useEffect, useEffectEvent, useState } from "react";

import { avalonBillSenderToday } from "../avalonBillSenders.ts";
import type { makeAvalonEngineGovernHooks } from "./governHooks.ts";
import { AVALON_ENGINE_MAIL_COPY } from "./mailCopy.ts";
import { avalonOwnDay } from "./ownStatement.ts";

type Feeds = ReturnType<ReturnType<typeof makeAvalonEngineGovernHooks>["useAvalonEngineFeeds"]>;
/** Everything an owner does with a Space's mail, apart from reading what is set up. */
export type AvalonMailActs = Omit<Feeds, "feeds" | "refresh">;
export type AvalonMailField = AvalonEngineTransferField;
/** How a field is filled. By meaning asks nothing more of the owner; the plan keeps those apart. */
export type AvalonMailRead = AvalonEngineFeedRead | { readonly _tag: "meaning" };
export type AvalonMailHow = "none" | AvalonMailRead["_tag"];

export const AVALON_MAIL_HOWS = ["meaning", "from", "words", "always", "none"] as const;
export const AVALON_MAIL_PARTS = ["text", "subject", "sender", "address", "received"] as const;
export const AVALON_MAIL_CURRENCIES: ReadonlyArray<string> = [...AVALON_CURRENCY_CODES];
/** What the contract takes. */
export const AVALON_MAIL_WORDS_MOST = 20;

/** When a tried mail came. The server sends the company's own clock, so no zone moves it again. */
export const avalonMailCame = (received: string, locale: string | undefined) => {
  const at = Date.parse(`${received}Z`);
  return Number.isNaN(at)
    ? received
    : formatAvalonWhen(at, "dateTimeYear", { zone: "UTC", locale });
};

/** Only what is filled in: a half-written line reads nothing. */
const finished = (read: AvalonMailRead): AvalonEngineFeedRead | null => {
  if (read._tag === "meaning") return null;
  if (read._tag === "always") {
    const value = read.value.trim();
    return value === "" ? null : { _tag: "always", value };
  }
  if (read._tag === "words") {
    const pick = read.pick.flatMap(({ has, means }) =>
      has.trim() === "" || means.trim() === "" ? [] : [{ has: has.trim(), means: means.trim() }],
    );
    return pick.length === 0 ? null : { ...read, pick };
  }
  const after = read.after?.trim();
  const before = read.before?.trim();
  return {
    _tag: "from",
    part: read.part,
    ...(after ? { after } : {}),
    ...(before ? { before } : {}),
  };
};

/** What a field starts from when an owner picks another way to fill it. */
export const avalonMailReadOf = (how: AvalonMailHow): AvalonMailRead | null =>
  how === "none"
    ? null
    : how === "meaning"
      ? { _tag: "meaning" }
      : how === "always"
        ? { _tag: "always", value: "" }
        : how === "from"
          ? { _tag: "from", part: "text" }
          : { _tag: "words", part: "text", pick: [{ has: "", means: "" }] };

type Reads = Readonly<Record<string, AvalonMailRead>>;
const OWN_READS = { fields: [], meant: [] };
const readsOf = (by: Reads) => ({
  fields: Object.entries(by).flatMap(([field, one]) => {
    const read = finished(one);
    return read === null ? [] : [{ field, read }];
  }),
  // Sent even when none is, so the host knows this app would have kept them.
  meant: Object.entries(by).flatMap(([field, one]) => (one._tag === "meaning" ? [field] : [])),
});
type Written = Pick<AvalonEngineFeedPlan, "currency" | "decimalMark" | "dateFormat">;

/**
 * How mail from one sender is read into a record. The owner tries it on that sender's newest mail
 * and turns on exactly what was tried; any change after that has to be tried again.
 */
export function useAvalonMailPlan(input: {
  readonly space: string;
  readonly kinds: ReadonlyArray<{ readonly kind: string; readonly mail?: boolean | undefined }>;
  /** Where a person's own goes, as the Space says. */
  readonly ownMail?: string | undefined;
  readonly feed: AvalonEngineFeed | null;
  readonly acts: Pick<AvalonMailActs, "tryOut" | "save" | "turn" | "own">;
  readonly onDone: () => void;
}) {
  const { feed, acts } = input;
  const { own } = acts;
  const start = feed?.plan;
  const [address, setAddress] = useState(start?.address ?? "");
  const [subject, setSubject] = useState(start?.subject ?? "");
  const [kind, setKind] = useState(
    start?.kind ??
      (own ? input.ownMail : (input.kinds.find((one) => one.mail) ?? input.kinds[0])?.kind) ??
      "",
  );
  const [reads, setReads] = useState<Reads>(() =>
    Object.fromEntries([
      ...(start?.fields ?? []).map(({ field, read }) => [field, read] as const),
      ...(start?.meant ?? []).map((field) => [field, { _tag: "meaning" }] as const),
    ]),
  );
  const [written, setWritten] = useState<Written>({
    currency: start?.currency,
    decimalMark: start?.decimalMark,
    dateFormat: start?.dateFormat,
  });
  const [tried, setTried] = useState<{
    readonly plan: string;
    readonly kind: string;
    readonly result: AvalonEngineFeedTry;
  } | null>(null);

  const planOf = (by: Reads): AvalonEngineFeedPlan => ({
    space: input.space,
    kind,
    address: address.trim(),
    // The Space says what is read of a person's own mail, so nothing of it is chosen here.
    ...(own ? OWN_READS : readsOf(by)),
    ...(subject.trim() === "" ? {} : { subject: subject.trim() }),
    ...(written.currency === undefined ? {} : { currency: written.currency }),
    ...(written.decimalMark === undefined ? {} : { decimalMark: written.decimalMark }),
    ...(written.dateFormat === undefined ? {} : { dateFormat: written.dateFormat }),
  });
  const plan = planOf(reads);
  const readsAny = (one: AvalonEngineFeedPlan) => one.fields.length + (one.meant?.length ?? 0) > 0;
  const words = JSON.stringify(plan);
  const [first] = useState(words);
  const shown = tried?.kind === kind ? tried.result : null;
  const current = tried?.plan === words;
  const fields = shown?.fields ?? [];
  const reading = own || readsAny(plan);
  const uses = (...kinds: ReadonlyArray<AvalonMailField["kind"]>) =>
    fields.some((field) => kinds.includes(field.kind) && reads[field.name] !== undefined);

  /** An amount no currency could be told for: all there is to ask of a person's own mail. */
  const asksCurrency =
    written.currency !== undefined ||
    fields.some(
      ({ name, kind }) =>
        kind === "money" &&
        shown?.samples.some((one) => one.problems.some(({ field }) => field === name)),
    );

  return {
    plan,
    own,
    address,
    setAddress,
    subject,
    setSubject,
    kind,
    /** Another kind has other fields, so nothing read into the last one stays. */
    setKind: (next: string) => {
      if (next === kind) return;
      setKind(next);
      setReads({});
    },
    reads,
    read: (field: string, next: AvalonMailRead | null) =>
      setReads((was) => {
        const { [field]: _old, ...rest } = was;
        return next === null ? rest : { ...rest, [field]: next };
      }),
    written,
    setWritten: (next: Written) => setWritten((was) => ({ ...was, ...next })),
    asks: {
      currency: own ? asksCurrency : uses("money"),
      decimalMark: uses("money", "number"),
      dateFormat: uses("date", "datetime"),
    },
    /** What the last try said, and whether nothing has changed since. */
    shown,
    current,
    fields,
    /** Fields it still reads into that the Space no longer has. */
    gone:
      shown === null
        ? []
        : Object.keys(reads).filter((field) => !fields.some((known) => known.name === field)),
    reading,
    ready:
      current &&
      shown !== null &&
      reading &&
      shown.problems.length === 0 &&
      !(own && asksCurrency && written.currency === undefined),
    /** Something was written that closing would lose. */
    typed: words !== first,
    look: async () => {
      let tries = plan;
      let result = await acts.tryOut(tries);
      if (result !== null && !own && !readsAny(tries)) {
        // Now that its fields are known, each starts by meaning and the mail is read once more.
        const all: Reads = Object.fromEntries(
          result.fields.filter(avalonFeedMeans).map(({ name }) => [name, { _tag: "meaning" }]),
        );
        const next = planOf(all);
        if (shown === null && readsAny(next)) {
          setReads(all);
          const read = await acts.tryOut(next);
          // Without an answer its fields are still there, and the plan still has to be tried.
          if (read !== null) [tries, result] = [next, read];
        }
      }
      if (result === null) return false;
      const { dateFormat } = result;
      if (dateFormat !== undefined && tries.dateFormat === undefined) {
        // Learned from its mail, and part of what was tried.
        setWritten((was) => ({ ...was, dateFormat }));
        tries = { ...tries, dateFormat };
      }
      setTried({ plan: JSON.stringify(tries), kind, result });
      return true;
    },
    /** Turned on now, it can read what came since a day too. */
    offersOlder: own && feed?.onBy == null,
    keep: async (on: boolean, since?: string) => {
      if (shown === null) return false;
      const saved = await acts.save(plan, feed?.feedId);
      if (saved === null) return false;
      if (on) {
        const turned = await acts.turn({
          feedId: saved.feedId,
          to: "on",
          mark: shown.mark,
          ...(since === undefined ? {} : avalonMailSince(since)),
        });
        if (turned === null) return false;
      }
      input.onDone();
      return true;
    },
  };
}

export type AvalonMailPlan = ReturnType<typeof useAvalonMailPlan>;

/** The day a look back starts on: the first of this month. */
export const avalonMailSinceDay = (now: number) => `${avalonBillSenderToday(now).slice(0, 7)}-01`;
/** Reads one's own mail since a day. A host from before it could reads this month's. */
export const avalonMailSince = (from: string) => ({ from, month: true as const });

/** How far the older mail is, in one line, or null when none was asked for. */
export const avalonMailBack = ({ back }: AvalonEngineFeed, locale: string | undefined) => {
  if (back === undefined) return null;
  const { from, found, done, listing } = back;
  const day = avalonOwnDay(from, locale);
  return listing === true
    ? AVALON_ENGINE_MAIL_COPY.lookingBack(found, day)
    : done < found
      ? AVALON_ENGINE_MAIL_COPY.readingBack(done, found, day)
      : AVALON_ENGINE_MAIL_COPY.readBack(day);
};

/** What an owner can do about one mail. A host from before it said so offers these. */
export const avalonMailCan = ({ can, state, same }: AvalonEngineFeedItem) =>
  can ??
  (state !== "held"
    ? []
    : [...(same.length > 0 ? [] : ["again" as const]), "add" as const, "skip" as const]);

/** Whether passing over a mail of one's own says it is the payment already there. */
export const avalonMailIsSame = (
  { same }: Pick<AvalonEngineFeedItem, "same">,
  what: AvalonEngineFeedItemInput["do"],
  own: boolean,
) => own && what === "skip" && same.length > 0;

/** Whether this answer takes away a record that is there, which is asked about first. */
export const avalonMailTakesOut = (
  { state }: Pick<AvalonEngineFeedItem, "state">,
  what: AvalonEngineFeedItemInput["do"],
) => what === "undo" || (what === "never" && state === "made");

/** A line they picked as a Space's row says it: its name, its amount, and its day under it. */
export const avalonPickedRow = (
  { paid, subject, state, why }: AvalonEngineFeedItem,
  locale: string | undefined,
) => {
  // Of one that is there, there is nothing more to say.
  const more = state === "made" || why === null ? [] : [why];
  return paid === undefined
    ? { name: subject, amount: null, line: more.join(" · ") }
    : {
        name: paid.shop,
        amount: formatAvalonMoney(paid.minor, paid.currency, {
          cents: "always",
          ...(locale === undefined ? {} : { locale }),
        }),
        line: [avalonOwnDay(paid.day, locale), ...more].join(" · "),
      };
};

/** What each mail of one sender became, newest first: null until it is asked for. */
export function useAvalonFeedMail(
  feed: AvalonEngineFeed,
  acts: Pick<AvalonMailActs, "items" | "item">,
  /** Shown at once: something was just added to it. */
  startsOpen = false,
) {
  const { feedId } = feed;
  const [page, setPage] = useState<{
    readonly items: ReadonlyArray<AvalonEngineFeedItem>;
    readonly next: string | undefined;
  } | null>(null);
  const [open, setOpen] = useState(startsOpen);
  const counts = `${feed.made}:${feed.waiting}:${feed.held}`;
  const again = useEffectEvent(() => acts.items(feedId));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host's counts moved, so an open list is read again
  useEffect(() => {
    if (!open || counts === "") return;
    let left = false;
    void again().then((newest) => {
      if (left) return;
      if (newest === null) return setOpen(false);
      const fresh = new Set(newest.items.map((one) => one.itemId));
      setPage((was) =>
        was?.items.some((one) => fresh.has(one.itemId))
          ? {
              ...was,
              items: [...newest.items, ...was.items.filter((one) => !fresh.has(one.itemId))],
            }
          : { items: newest.items, next: newest.next },
      );
    });
    return () => {
      left = true;
    };
  }, [open, counts]);
  const older = page?.next;
  return {
    items: page?.items ?? null,
    show: () => setOpen(true),
    hide: () => {
      setOpen(false);
      setPage(null);
    },
    older:
      older === undefined
        ? null
        : () =>
            void acts.items(feedId, older).then((next) => {
              if (next === null) return;
              setPage((was) =>
                was === null ? null : { items: [...was.items, ...next.items], next: next.next },
              );
            }),
    decide: async (
      item: AvalonEngineFeedItem,
      what: AvalonEngineFeedItemInput["do"],
      subscription?: string,
    ) => {
      const done = await acts.item({
        feedId,
        itemId: item.itemId,
        do: what,
        ...(subscription === undefined ? {} : { subscription }),
      });
      if (done === null) return false;
      setPage((was) =>
        was === null
          ? null
          : { ...was, items: was.items.map((one) => (one.itemId === done.itemId ? done : one)) },
      );
      return true;
    },
  };
}
