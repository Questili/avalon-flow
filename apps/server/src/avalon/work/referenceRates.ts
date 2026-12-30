import { isCalendarDay } from "@t3tools/contracts/avalonMoney";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientError from "effect/http/HttpClientError";
import * as SqlClient from "effect/sql/SqlClient";

import { EgressRefused } from "../connections/EgressGuard.ts";
import { addDays } from "../dayText.ts";
import { DAY_MS, HOUR_MS } from "../durations.ts";
import { fixedPointRate } from "./rateText.ts";

/**
 * The host's reference rates: the euro rates the ECB publishes each working day, stored by the day
 * they are for and never changed. A timer keeps the newest; an older day is fetched the first time
 * something needs it, behind whoever asked. Exact figures, invoices, payments and exports never
 * convert.
 */

const SOURCE = "ECB";
/** The status row of the older days: `last_day` is how far back they were asked for. */
const OLDER = "ECB history";
/** Its last sixty or so days, so what a stopped host missed comes with the newest. */
const RECENT_FILE = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml";
/** Every day since the first, the newest first: read only as far back as is needed. */
const WHOLE_FILE = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml";
export const FIRST_DAY = "1999-01-04";
/** It never went longer without publishing, over any Easter or Christmas since. */
const LONGEST_PAUSE_DAYS = 5;
/** The source's base: one euro is one euro, on every day it published. */
const BASE = "EUR";
/** Of the text held at once: a day's is about 1.2 KB. */
const MAX_BYTES = 64 * 1024;
const DAYS_PER_WRITE = 20;
/** The whole fetch, headers and body together: about 70 KB, and 8 MB for every day there is. */
const RECENT_WITHIN = Duration.seconds(30);
const WHOLE_WITHIN = Duration.minutes(3);
/** How long work that can wait does so for an older day's rates. */
const READY_WITHIN = Duration.seconds(5);
/** The ECB publishes around 16:00 CET, 15:00 UTC in winter: an hour on, that day's file is up. */
const PUBLISHED_AT_UTC = 16 * HOUR_MS;

class RateFetchError extends Schema.TaggedError<RateFetchError>()("RateFetchError", {
  failure: Schema.Literals(["refused", "http", "too_big", "unreadable", "timeout"]),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return `Avalon Flow couldn't fetch the reference rates (${this.failure}).`;
  }
}

type DayRates = {
  readonly day: string;
  readonly rates: ReadonlyArray<readonly [currency: string, perEur: string]>;
};
const CODE = /^[A-Z]{3}$/;
const RATE = /^\d{1,7}(?:\.\d{1,10})?$/;
/** A day's list has never had fewer than 27 currencies: fewer than this is not the whole day. */
const MIN_CURRENCIES = 20;
const HEAD = /^\uFEFF?\s*(?:<\?xml[^<>?]*\?>)?\s*<gesmes:Envelope\b[\s\S]*?<Cube>/;
const DATED = /^\s*<Cube\s+time=(["'])([^"'<>]*)\1\s*>([\s\S]*)$/;
const PAIR = /<Cube\s+currency=(["'])([^"'<>]*)\1\s+rate=(["'])([^"'<>]*)\3\s*\/>/g;

/**
 * One day of a file, up to its closing tag: nothing unless it is a dated list of currency pairs
 * and no more. A pair whose code or rate is unusable is left out.
 */
const dayOf = (text: string): DayRates | undefined => {
  const [, , day = "", body = ""] = DATED.exec(text) ?? [];
  if (!isCalendarDay(day) || body.replace(PAIR, "").trim() !== "") return undefined;
  const rates = new Map<string, string>();
  for (const [, , currency = "", , rate = ""] of body.matchAll(PAIR)) {
    if (rates.has(currency)) return undefined;
    if (CODE.test(currency) && currency !== BASE && RATE.test(rate) && /[1-9]/.test(rate))
      rates.set(currency, rate);
  }
  return rates.size < MIN_CURRENCIES ? undefined : { day, rates: [...rates] };
};

/** The guard's own refusals carry no cause; its lookup can leave `EgressRefused` in the cause chain. */
const refused = (error: HttpClientError.HttpClientError) => {
  if (error.reason._tag !== "TransportError") return false;
  let cause: unknown = error.reason.cause;
  if (cause === undefined) return true;
  while (cause instanceof Error) {
    if (cause instanceof EgressRefused) return true;
    cause = cause.cause;
  }
  return false;
};

/** A file's days as they arrive, the newest first. Nothing about any company goes with the GET. */
const publishedDays = (address: string) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const failed = (failure: RateFetchError["failure"]) => (cause: unknown) =>
        new RateFetchError({ failure, cause });
      const response = yield* client.get(address).pipe(
        // Nor the host's trace ids, which the client would otherwise add as headers.
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        Effect.catchTags({
          HttpClientError: (error) =>
            Effect.fail(failed(refused(error) ? "refused" : "http")(error)),
        }),
      );
      if (response.status < 200 || response.status >= 300)
        return yield* new RateFetchError({ failure: "http" });
      return response.stream.pipe(
        Stream.mapError(failed("http")),
        Stream.decodeText(),
        Stream.mapAccumEffect(
          () => ({ rest: "", last: undefined as string | undefined }),
          Effect.fnUntraced(function* (read, text) {
            const parts = (read.rest + text).split("</Cube>");
            const rest = parts.pop() ?? "";
            if (rest.length > MAX_BYTES) return yield* new RateFetchError({ failure: "too_big" });
            const days: Array<DayRates> = [];
            let { last } = read;
            for (const part of parts) {
              // After the oldest day only the list itself closes.
              if (last !== undefined && part.trim() === "") continue;
              const one = dayOf(last === undefined ? part.replace(HEAD, "") : part);
              if (one === undefined || (last !== undefined && one.day >= last))
                return yield* new RateFetchError({ failure: "unreadable" });
              last = one.day;
              days.push(one);
            }
            return [{ rest, last }, days] as const;
          }),
        ),
      );
    }),
  );

const store = Effect.fn("ReferenceRates.store")(function* (
  days: Arr.NonEmptyReadonlyArray<DayRates>,
) {
  const sql = yield* SqlClient.SqlClient;
  const at = yield* Clock.currentTimeMillis;
  const rows = Arr.flatMap(days, ({ day, rates }) => {
    const row = (currency: string, perEur: string) => ({
      source: SOURCE,
      day,
      currency,
      per_eur: perEur,
      fetched_at: at,
    });
    return [row(BASE, "1"), ...rates.map(([currency, perEur]) => row(currency, perEur))];
  });
  yield* sql`INSERT INTO avalon_reference_rates ${sql.insert(rows)}
    ON CONFLICT (source, day, currency) DO NOTHING`;
});

/** Stores these days, and says and notes whether it could. A failure is tried again. */
const fetchInto = Effect.fn("ReferenceRates.fetch")(function* (
  days: ReturnType<typeof publishedDays>,
  /** `from`: the older day asked for; without it, the newest one found is noted. */
  { from, within }: { readonly from?: string; readonly within: Duration.Duration },
) {
  const sql = yield* SqlClient.SqlClient;
  const row = from === undefined ? SOURCE : OLDER;
  const now = yield* Clock.currentTimeMillis;
  let newest: string | undefined;
  return yield* days.pipe(
    Stream.grouped(DAYS_PER_WRITE),
    Stream.runForEach((some) => {
      newest ??= some[0].day;
      return store(some);
    }),
    // Interrupting the fetch aborts the request and cancels the body, so a stall frees the timer.
    Effect.timeoutOrElse({
      duration: within,
      orElse: () => Effect.fail(new RateFetchError({ failure: "timeout" })),
    }),
    Effect.andThen(
      Effect.gen(function* () {
        if (newest === undefined) return yield* new RateFetchError({ failure: "unreadable" });
        yield* sql`INSERT INTO avalon_reference_rate_status (source, last_attempt_at,
            last_success_at, last_day, failing_since, last_error)
          VALUES (${row}, ${now}, ${yield* Clock.currentTimeMillis}, ${from ?? newest}, NULL, NULL)
          ON CONFLICT (source) DO UPDATE SET last_attempt_at = excluded.last_attempt_at,
            last_success_at = excluded.last_success_at, last_day = excluded.last_day,
            failing_since = NULL, last_error = NULL`;
        yield* Effect.logInfo("Avalon stored reference rates", { newest, from });
        return true;
      }),
    ),
    Effect.catchTags({
      RateFetchError: Effect.fn("ReferenceRates.failed")(function* (error) {
        yield* sql`INSERT INTO avalon_reference_rate_status (source, last_attempt_at, last_day,
            failing_since, last_error)
          VALUES (${row}, ${now}, ${from ?? null}, ${now}, ${error.failure})
          ON CONFLICT (source) DO UPDATE SET last_attempt_at = excluded.last_attempt_at,
            last_day = COALESCE(excluded.last_day, avalon_reference_rate_status.last_day),
            failing_since = COALESCE(avalon_reference_rate_status.failing_since,
              excluded.failing_since),
            last_error = excluded.last_error`;
        yield* Effect.logWarning("Avalon couldn't fetch the reference rates", {
          from,
          failure: error.failure,
          cause: error.cause,
        });
        return false;
      }),
    }),
  );
});

/** The newest 16:00 UTC at or before `now`. */
const lastPublication = (now: number) => {
  const today = Math.floor(now / DAY_MS) * DAY_MS + PUBLISHED_AT_UTC;
  return today <= now ? today : today - DAY_MS;
};

/** Fetches only when nothing was since the newest publication time passed. */
const fetchRecent = Effect.fn("ReferenceRates.recent")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [status] = yield* sql<{ lastSuccessAt: number | null }>`
    SELECT last_success_at AS "lastSuccessAt" FROM avalon_reference_rate_status
    WHERE source = ${SOURCE}`;
  const due = lastPublication(yield* Clock.currentTimeMillis);
  if (status?.lastSuccessAt != null && status.lastSuccessAt >= due) return;
  yield* fetchInto(publishedDays(RECENT_FILE), { within: RECENT_WITHIN });
});

/**
 * The day whose rates stand for this one: itself or the last published before it, and the newest
 * for a day after that. `isOlder`: it came before what is held here, or in a gap.
 */
const heldFor = Effect.fn("ReferenceRates.heldFor")(function* (day: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ newest: string | null; held: string | null }>`SELECT
      (SELECT MAX(day) FROM avalon_reference_rates WHERE source = ${SOURCE}) AS newest,
      (SELECT MAX(day) FROM avalon_reference_rates WHERE source = ${SOURCE} AND day <= ${day})
        AS held`;
  const { newest = null, held = null } = row ?? {};
  if (newest === null || !isCalendarDay(day) || day < FIRST_DAY)
    return { held: undefined, isOlder: false };
  return held !== null && (day > newest || addDays(held, LONGEST_PAUSE_DAYS) >= day)
    ? { held, isOlder: false }
    : { held: undefined, isOlder: true };
});

/** Fetches back to the start of a day's year, so its other days come with it, and says to where. */
const fetchOlder = Effect.fn("ReferenceRates.older")(function* (day: string) {
  const sql = yield* SqlClient.SqlClient;
  if (!(yield* heldFor(day)).isOlder) {
    // A fetch cut off after its last day was stored: what it failed at is here.
    yield* sql`UPDATE avalon_reference_rate_status SET failing_since = NULL, last_error = NULL
      WHERE source = ${OLDER} AND last_day = ${day} AND failing_since IS NOT NULL`;
    return undefined;
  }
  const [failing] = yield* sql<{ at: number }>`SELECT last_attempt_at AS at
    FROM avalon_reference_rate_status WHERE source = ${OLDER} AND failing_since IS NOT NULL`;
  if (failing !== undefined && (yield* Clock.currentTimeMillis) - failing.at < HOUR_MS)
    return undefined;
  const newYear = `${day.slice(0, 4)}-01-01`;
  const from = newYear < FIRST_DAY ? FIRST_DAY : newYear;
  const days = publishedDays(WHOLE_FILE).pipe(Stream.takeUntil((one) => one.day <= from));
  return (yield* fetchInto(days, { from, within: WHOLE_WITHIN })) ? from : undefined;
});

/**
 * Whether this Avalon fetches at all: only the running server's does (`server.ts`), so a test that
 * builds Avalon's layers never reaches the network.
 */
export const HostFetches = Context.Reference<boolean>("t3/avalon/work/referenceRates/HostFetches", {
  defaultValue: () => false,
});

/** Starts fetching an older day's rates on the host's own time, once for however many ask. */
export const OlderRates = Context.Reference<
  (day: string) => Fiber.Fiber<unknown, unknown> | undefined
>("t3/avalon/work/referenceRates/OlderRates", { defaultValue: () => () => undefined });

/** The host's own timer, at start and hourly; a failed run is logged and the next one runs. */
export const layer = Layer.effect(
  OlderRates,
  Effect.gen(function* () {
    if (!(yield* HostFetches)) return () => undefined;
    const sql = yield* SqlClient.SqlClient;
    const run = yield* FiberMap.makeRuntime<
      SqlClient.SqlClient | HttpClient.HttpClient,
      string,
      unknown,
      unknown
    >();
    const one = yield* Semaphore.make(1);
    const logged = Effect.catchCause((cause) =>
      Effect.logWarning("Avalon reference rates run failed", { cause }),
    );
    // A day still missing after the whole file was read isn't in it: nothing reads it again for that.
    let readBackTo: string | undefined;
    const fetching = Effect.fn("ReferenceRates.fetchingOlder")(function* (day: string) {
      readBackTo = (yield* one.withPermit(fetchOlder(day))) ?? readBackTo;
    });
    const older = (day: string) =>
      readBackTo !== undefined && day >= readBackTo
        ? undefined
        : run(day.slice(0, 4), fetching(day).pipe(logged), { onlyIfMissing: true });
    yield* Effect.gen(function* () {
      yield* fetchRecent();
      const [missed] = yield* sql<{ day: string }>`SELECT last_day AS day
        FROM avalon_reference_rate_status WHERE source = ${OLDER} AND failing_since IS NOT NULL`;
      if (missed !== undefined) older(missed.day);
    }).pipe(logged, Effect.repeat(Schedule.spaced(Duration.hours(1))), Effect.forkScoped);
    return older;
  }),
);

/** As `heldFor`. An older day is asked for, and nobody waits for it here. */
const heldOrAsked = Effect.fn("ReferenceRates.heldOrAsked")(function* (day: string) {
  const { held, isOlder } = yield* heldFor(day);
  if (isOlder) (yield* OlderRates)(day);
  return held;
});

/**
 * Waits a moment for an older day's rates, and never fails: what comes after works without them.
 * Not for a person's own save, nor inside a transaction, which the fetch would wait for in turn.
 */
export const readyFor = Effect.fn("ReferenceRates.readyFor")(function* (day: string) {
  if (!(yield* heldFor(day)).isOlder) return;
  const fetching = (yield* OlderRates)(day);
  if (fetching !== undefined) yield* Fiber.await(fetching).pipe(Effect.timeoutOption(READY_WITHIN));
});

/**
 * Home units for one unit of the other currency, from each one's units per euro: at most six
 * places, rounded half up, without floats. `undefined` when it rounds to zero or won't fit a
 * rate's seven whole digits.
 */
const crossRate = (perEurHome: string, perEurOther: string) => {
  const home = fixedPointRate(perEurHome, 10);
  const other = fixedPointRate(perEurOther, 10);
  if (home === undefined || other === undefined || home === 0n || other === 0n) return undefined;
  const micros = (home * 2_000_000n + other) / (other * 2n);
  if (micros === 0n || micros >= 10_000_000n * 1_000_000n) return undefined;
  const part = (micros % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${micros / 1_000_000n}${part === "" ? "" : `.${part}`}`;
};

/** Units of a currency to one euro on a day. Nothing for one the ECB didn't publish then. */
export const perEuroOn = Effect.fn("ReferenceRates.perEuroOn")(function* (
  currency: string,
  day: string,
) {
  const held = yield* heldOrAsked(day);
  if (held === undefined) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ per: string }>`SELECT per_eur AS per FROM avalon_reference_rates
    WHERE source = ${SOURCE} AND day = ${held} AND currency = ${currency}`;
  const per = Number(row?.per);
  return per > 0 ? per : undefined;
});

/** Every other currency's rate into `home` for a day, and the day held for it, if any. */
export const ratesInto = Effect.fn("ReferenceRates.into")(function* (home: string, day: string) {
  const held = yield* heldOrAsked(day);
  if (held === undefined) return { held, rates: [] };
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ currency: string; other: string; home: string }>`
    SELECT o.currency, o.per_eur AS other, h.per_eur AS home FROM avalon_reference_rates o
    JOIN avalon_reference_rates h ON h.source = o.source AND h.day = o.day AND h.currency = ${home}
    WHERE o.source = ${SOURCE} AND o.day = ${held} AND o.currency <> ${home} ORDER BY o.currency`;
  const rates = rows.flatMap((row) => {
    const rate = crossRate(row.home, row.other);
    return rate === undefined ? [] : [{ currency: row.currency, rate, day: held, source: SOURCE }];
  });
  return { held, rates };
});

/** Since when the host hasn't been able to fetch rates it needs, and when it last tried. */
export const failingRates = Effect.fn("ReferenceRates.failing")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ since: number; triedAt: number }>`SELECT failing_since AS since,
      last_attempt_at AS "triedAt"
    FROM avalon_reference_rate_status WHERE failing_since IS NOT NULL
    ORDER BY failing_since LIMIT 1`;
  return row;
});
