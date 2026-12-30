// oxlint-disable effecttsgo/global-date, effecttsgo/global-console -- A promise-based store driven from React, outside an Effect runtime.
import { EnvironmentAuthorizationError } from "@t3tools/contracts/auth";
import {
  AVALON_MESSAGE_BODY_MAX_LENGTH,
  AvalonAttachment,
  AvalonChatError,
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonMessageRef,
  type AvalonMessage,
  type AvalonOrgsListResult,
} from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource, msg, type M } from "gt-i18n";

/** `AvalonMessagesSendInput.body`'s max length; longer bodies would be refused for good. */
export const AVALON_MESSAGE_MAX_LENGTH = AVALON_MESSAGE_BODY_MAX_LENGTH;
/** Unsent messages one environment may hold; past it, Send keeps the text in the draft. */
const AVALON_OUTBOX_MAX_ENTRIES = 200;
/** A send with no reply by then waits for the next attempt; dedupe makes the resend safe. */
const AVALON_SEND_TIMEOUT_MS = 30_000;

/**
 * Sends wait here, keyed by `clientMessageId`, until the host acks them. The host dedupes a
 * repeated `(chat, author, clientMessageId)`, so resending after a lost reply, a reconnect or a
 * restart yields the first message, never a second one.
 */
const AvalonOutboxRecord = Schema.Struct({
  environmentId: EnvironmentId,
  chatId: AvalonChatId,
  clientMessageId: Schema.String,
  /** Who the session was when it was written (`identity`); absent from older builds. */
  author: Schema.optional(Schema.NullOr(Schema.String)),
  body: Schema.String,
  /** Uploads the host already holds; the bytes never wait here. */
  attachments: Schema.optional(Schema.Array(AvalonAttachment)),
  /** The leads the message names, so the right one answers in a group. */
  mentions: Schema.optional(Schema.Array(AvalonMemberId)),
  /** Doc sections the message points at, with the titles its chip shows until the host answers. */
  refs: Schema.optional(Schema.Array(AvalonMessageRef)),
  /** The message this one answers, quoted over it; absent from older builds. */
  replyTo: Schema.optional(AvalonMessageId),
  createdAt: Schema.String,
  /** Null while it waits to go out; why the host refused it for good otherwise. */
  error: Schema.NullOr(Schema.String),
  /** A send was tried; the host may hold it even if no reply came, so it can't be taken back. */
  attempted: Schema.optional(Schema.Boolean),
  /**
   * Each page that handed it to the host (every tab of this browser shares the file), and where
   * its tries stand: `out` (no answer yet), `lost` (cut off, may have posted) or `answered` (none of
   * them can post: refused, or the host couldn't take it). Edit
   * and Delete wait until every page's tries are answered.
   */
  tries: Schema.optional(
    Schema.Record(Schema.String, Schema.Literals(["out", "lost", "answered"])),
  ),
  /** When the last try was handed over, by any page; the stream is read against it. */
  lastTryAt: Schema.optional(Schema.String),
});
export type AvalonOutboxRecord = typeof AvalonOutboxRecord.Type;

const recordCodec = Schema.toCodecJson(AvalonOutboxRecord);
const decodeRecord = Schema.decodeUnknownOption(recordCodec);
const encodeRecord = Schema.encodeSync(recordCodec);
// Entries decode one by one, so one corrupt record never costs the rest.
const decodeFile = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      version: Schema.Literal(1),
      entries: Schema.Array(Schema.Unknown),
      /** Messages a page sent or deleted, so another page holding them lets them go. */
      gone: Schema.optional(Schema.Array(Schema.String)),
    }),
  ),
);
/** Ids remembered as sent or deleted; older ones have long left every page. */
const AVALON_OUTBOX_GONE_KEPT = 500;
/** Tries the outbox makes on its own before it stops and waits for Try again. */
const AVALON_OUTBOX_AUTO_TRIES = 3;

export type AvalonOutboxEntry = AvalonOutboxRecord & {
  readonly state: "waiting" | "sending" | "failed" | "sent";
  /** The host's message once acked; shown until the stream carries its own copy. */
  readonly sent: AvalonMessage | null;
  /** The last try got no answer in time, or the host couldn't take it: it isn't on its way now. */
  readonly unanswered?: boolean;
  /**
   * The host refused a try while another may still post (`avalonOutbox` keeps count): why, shown
   * with Copy and Try again, never Edit or Delete. Memory only; a restart reads it as unanswered.
   */
  readonly refusal?: string;
  /** Tried `AVALON_OUTBOX_AUTO_TRIES` times on its own with no answer: it waits for Try again. */
  readonly stopped?: boolean;
};

export type AvalonSendOutcome =
  | { readonly _tag: "sent"; readonly message: AvalonMessage }
  /**
   * Not reachable now, or no answer; the entry waits for the next attempt. `reached`: the request
   * may have got to the host before the line failed, so that try may still have posted.
   */
  | { readonly _tag: "offline"; readonly reached?: true }
  /** Refused for good. Resending the same body can't succeed. */
  | { readonly _tag: "rejected"; readonly message: string };

export interface AvalonOutboxStorage {
  readonly load: () => Promise<string | null>;
  readonly save: (payload: string) => Promise<void>;
  /**
   * Other pages read and write the same file (a browser's tabs). Then `exclusive` must hold a lock
   * all of them share while a read and its write run; without one this page can't know what
   * another tried, and two writes at once could bring a deleted message back: nothing is ever
   * taken back (`discard` returns null).
   */
  readonly shared?: boolean;
  readonly exclusive?: <A>(run: () => Promise<A>) => Promise<A>;
}

export interface AvalonOutboxOptions {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly storage: AvalonOutboxStorage;
  readonly send: (record: AvalonOutboxRecord) => Promise<AvalonSendOutcome>;
  /**
   * Who the environment's current session is, as `syncIdentity` names them; undefined until the
   * host has said. A record goes out only while its author is that person.
   */
  readonly identity: (
    environmentId: EnvironmentId,
    get?: AtomRegistry.AtomRegistry["get"],
  ) => string | null | undefined;
  readonly makeId: () => string;
  /** This page among those sharing `storage`; a fresh one each time by default. */
  readonly pageId?: string;
  readonly now?: () => Date;
  readonly sendTimeoutMs?: number;
  readonly maxEntries?: number;
  readonly warn?: (message: string, error: unknown) => void;
}

const EMPTY: ReadonlyArray<AvalonOutboxEntry> = [];
const chatKey = (environmentId: EnvironmentId, chatId: AvalonChatId) =>
  `${environmentId}\u0000${chatId}`;

const isChatError = Schema.is(AvalonChatError);
const isAuthorizationError = Schema.is(EnvironmentAuthorizationError);

/** Why the host refused a send, by the code the outbox keeps; any other text is the host's own. */
const AVALON_OUTBOX_REASONS: Readonly<Record<string, string>> = {
  not_found: msg("this chat is gone"),
  not_allowed: msg("you can't post here"),
  disabled: msg("Avalon Flow is turned off on this server"),
  invalid_state: msg("the chat can't take it"),
  limit: msg("over the limit"),
  device: msg("this device isn't allowed to post here"),
  attachment: msg("an attachment is no longer available"),
};
/** The host says `not_found` for a missing chat and a missing reference alike. */
const AVALON_OUTBOX_REF_GONE = msg(
  "that attached item or chat is no longer available. Remove it or edit your message.",
);
const reasonText = (entry: AvalonOutboxEntry, reason: string, resolve: M) => {
  const known =
    reason === "not_found" && (entry.refs?.length ?? 0) > 0
      ? AVALON_OUTBOX_REF_GONE
      : AVALON_OUTBOX_REASONS[reason];
  return known === undefined ? reason : resolve(known);
};

/**
 * Only a typed refusal, Avalon turned off included, fails the bubble. An Avalon outage, a dropped
 * connection, a lost or undecodable reply all wait and resend under the same id, and so does a
 * message from an app the host wants updated first.
 */
export function classifyAvalonSendFailure(error: unknown): AvalonSendOutcome {
  if (isAuthorizationError(error))
    return error.appTooOld === true ? { _tag: "offline" } : { _tag: "rejected", message: "device" };
  if (!isChatError(error)) return { _tag: "offline", reached: true };
  if (error.reason === "unavailable") return { _tag: "offline" };
  // The host says which file and why; an upload it no longer holds can't be sent again.
  if (error.reason === "invalid_state" && error.message.startsWith("Attachment"))
    return { _tag: "rejected", message: "attachment" };
  return {
    _tag: "rejected",
    message: error.reason in AVALON_OUTBOX_REASONS ? error.reason : error.message,
  };
}

const TIMED_OUT: AvalonSendOutcome = { _tag: "offline" };

/**
 * Whether the author may still edit or delete an unsent message: one never handed to the host,
 * or one the host refused. A tried send that got no answer may already be posted.
 */
export const avalonOutboxRetractable = (entry: AvalonOutboxEntry): boolean =>
  entry.state === "failed" || (entry.state === "waiting" && entry.attempted !== true);

/** Unsent this long, a waiting message stops waiting quietly: it may never go from this page. */
export const AVALON_OUTBOX_STUCK_MS = 3 * 60_000;

export const AVALON_OUTBOX_STATUS = {
  sending: msg("Sending…"),
  waiting: msg("Waiting for connection"),
  stuck: msg("Not sent yet"),
  copy: msg("Copy"),
  copied: msg("Copied"),
  /** The host refused it for good; `reason` is the outbox's own words for why. */
  refused: (reason: string) => msg`Not sent: ${{ reason }}`,
  /** It tried on its own as often as it does; only Try again sends it now. */
  stopped: (count: number) => msg`Not sent after ${{ count }} tries`,
};

export type AvalonPendingStatus =
  | { readonly kind: "failed"; readonly text: string }
  /** `stuckInMs`: when a queued one turns into `stuck`, for one repaint then. */
  | { readonly kind: "sending"; readonly text: string; readonly stuckInMs?: number }
  | { readonly kind: "waiting"; readonly text: string; readonly stuckInMs: number }
  /** Offer Copy and Try again: the address it was written at may never reach the host again. */
  | { readonly kind: "stuck"; readonly text: string };

/** What an unsent message's line says, on web and phone, at `now`. */
export function avalonPendingStatus(
  entry: AvalonOutboxEntry,
  connected: boolean,
  now: number,
  resolve: M = mSource,
): AvalonPendingStatus {
  if (entry.state === "failed")
    return {
      kind: "failed",
      text: resolve(
        AVALON_OUTBOX_STATUS.refused(reasonText(entry, entry.error ?? "refused", resolve)),
      ),
    };
  const sending = resolve(AVALON_OUTBOX_STATUS.sending);
  const stuck = resolve(AVALON_OUTBOX_STATUS.stuck);
  if (entry.state === "sending") return { kind: "sending", text: sending };
  // Nothing is in flight after a try that failed, so it doesn't say "Sending…" until the next.
  if (entry.refusal !== undefined)
    return {
      kind: "stuck",
      text: resolve(AVALON_OUTBOX_STATUS.refused(reasonText(entry, entry.refusal, resolve))),
    };
  if (entry.stopped === true)
    return { kind: "stuck", text: resolve(AVALON_OUTBOX_STATUS.stopped(AVALON_OUTBOX_AUTO_TRIES)) };
  if (connected && entry.unanswered === true) return { kind: "stuck", text: stuck };
  const written = Date.parse(entry.createdAt);
  const stuckInMs = Number.isNaN(written) ? 0 : written + AVALON_OUTBOX_STUCK_MS - now;
  if (stuckInMs <= 0) return { kind: "stuck", text: stuck };
  return connected
    ? { kind: "sending", text: sending, stuckInMs }
    : { kind: "waiting", text: resolve(AVALON_OUTBOX_STATUS.waiting), stuckInMs };
}

/**
 * The messages of a chat that stopped on their way, for its row in the list: how many, and
 * what the first says in the chat. Null while the rest are only going out or waiting for a
 * connection. `lastMessageId`: the client id of the chat's newest message, which did arrive.
 */
export function avalonUndelivered(
  entries: ReadonlyArray<AvalonOutboxEntry>,
  at: {
    readonly connected: boolean;
    readonly now: number;
    readonly lastMessageId?: string | undefined;
  },
  resolve: M = mSource,
): { readonly count: number; readonly failed: boolean; readonly text: string } | null {
  const stopped = entries.flatMap((entry) => {
    if (entry.state === "sent" || entry.clientMessageId === at.lastMessageId) return [];
    const status = avalonPendingStatus(entry, at.connected, at.now, resolve);
    return status.kind === "failed" || status.kind === "stuck" ? [status] : [];
  });
  const [first] = stopped;
  if (first === undefined) return null;
  return {
    count: stopped.length,
    failed: stopped.some((status) => status.kind === "failed"),
    text: first.text,
  };
}

let pagesMade = 0;

export function createAvalonOutbox(options: AvalonOutboxOptions) {
  const now = options.now ?? (() => new Date());
  const warn = options.warn ?? ((message, error) => console.warn(message, error));
  const sendTimeoutMs = options.sendTimeoutMs ?? AVALON_SEND_TIMEOUT_MS;
  const maxEntries = options.maxEntries ?? AVALON_OUTBOX_MAX_ENTRIES;
  const shown = (entry: AvalonOutboxEntry, get?: AtomRegistry.AtomRegistry["get"]) =>
    entry.author === undefined || entry.author === options.identity(entry.environmentId, get);
  // One atom per chat, so a send repaints only that chat's feed.
  const chatEntries = Atom.family((_key: string) =>
    Atom.make<ReadonlyArray<AvalonOutboxEntry>>(EMPTY).pipe(Atom.keepAlive),
  );
  const chatAtom = Atom.family((key: string) =>
    Atom.make((get) => {
      const list = get(chatEntries(key));
      const visible = list.filter((entry) => shown(entry, get));
      return visible.length === 0 ? EMPTY : visible.length === list.length ? list : visible;
    }).pipe(Atom.keepAlive, Atom.withLabel("avalon:outbox:chat")),
  );
  const envUnsent = Atom.family((_environmentId: EnvironmentId) =>
    Atom.make<ReadonlyArray<AvalonOutboxEntry>>(EMPTY).pipe(Atom.keepAlive),
  );
  // The cap counts unsent messages per environment, so the composer can disable Send before a try.
  const fullAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(
      (get) =>
        get(envUnsent(environmentId)).filter((entry) => shown(entry, get)).length >= maxEntries,
    ).pipe(Atom.keepAlive, Atom.withLabel("avalon:outbox:full")),
  );
  const waitingEntries = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) =>
      get(envUnsent(environmentId)).filter(
        (entry) => entry.state === "waiting" && shown(entry, get),
      ),
    ).pipe(Atom.keepAlive),
  );
  // Joined ids, so a list redraws only when a chat gains its first unsent message or loses its last.
  const unsentChats = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const unsent = new Set<string>();
      for (const entry of get(envUnsent(environmentId)))
        if (shown(entry, get)) unsent.add(entry.chatId);
      return [...unsent].sort().join("\n");
    }).pipe(Atom.keepAlive),
  );
  const unsentChatsAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): ReadonlySet<string> => {
      const ids = get(unsentChats(environmentId));
      return new Set(ids === "" ? [] : ids.split("\n"));
    }).pipe(Atom.withLabel("avalon:outbox:unsentChats")),
  );
  const waitingAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => get(waitingEntries(environmentId)).length > 0).pipe(
      Atom.withLabel("avalon:outbox:waiting"),
    ),
  );
  const entries = new Map<string, AvalonOutboxEntry>();
  // Another instance (a second tab) saves to the same storage: what it holds is kept on save,
  // unless this one ever held that entry, or dropped its environment or person after it was written.
  const held = new Set<string>();
  const dropped = new Map<
    EnvironmentId,
    { readonly at: number; readonly keeps: string | null | undefined }
  >();
  // Sent or deleted here: the file says so, and every page holding them lets them go.
  const gone = new Set<string>();
  const delivering = new Set<EnvironmentId>();
  const deliverAgain = new Set<EnvironmentId>();
  // A Try again pressed while a pass ran: the next pass goes by hand.
  const handAgain = new Set<EnvironmentId>();
  // Asked again mid-pass by a new session or the app's return: worth a try even after a stop.
  const wakeAgain = new Set<EnvironmentId>();
  let loaded: Promise<void> | null = null;
  let writes: Promise<unknown> = Promise.resolve();
  const { storage } = options;
  // This page, among the pages that share the file or ran before a restart; only told apart, never sent.
  const page = options.pageId ?? `page-${now().getTime().toString(36)}-${++pagesMade}`;
  // A file other pages share, with no lock: what they tried can't be known here.
  const blind = storage.shared === true && storage.exclusive === undefined;

  const unsentIn = (environmentId: EnvironmentId) => {
    let unsent = 0;
    for (const entry of entries.values()) {
      if (entry.environmentId === environmentId && entry.state !== "sent" && shown(entry)) unsent++;
    }
    return unsent;
  };

  const publish = (environmentId: EnvironmentId, chatId: AvalonChatId) => {
    const forChat = [...entries.values()].filter(
      (entry) => entry.environmentId === environmentId && entry.chatId === chatId,
    );
    options.registry.set(
      chatEntries(chatKey(environmentId, chatId)),
      forChat.length ? forChat : EMPTY,
    );
    const unsent = [...entries.values()].filter(
      (entry) => entry.environmentId === environmentId && entry.state !== "sent",
    );
    options.registry.set(envUnsent(environmentId), unsent.length ? unsent : EMPTY);
  };

  const set = (entry: AvalonOutboxEntry) => {
    held.add(entry.clientMessageId);
    entries.set(entry.clientMessageId, entry);
    publish(entry.environmentId, entry.chatId);
  };

  const remove = (entry: AvalonOutboxEntry) => {
    entries.delete(entry.clientMessageId);
    forget(entry.clientMessageId);
    publish(entry.environmentId, entry.chatId);
  };

  // Tries per message on this page, numbered, and those still out: handed over, no answer yet.
  const tries = new Map<string, number>();
  const out = new Map<string, Set<number>>();
  // Messages with a try whose answer can't come: cut off mid-line, or from before a restart.
  const lost = new Set<string>();
  // Tries made on the outbox's own since the last Try again; it stops at AVALON_OUTBOX_AUTO_TRIES.
  const autoTried = new Map<string, number>();
  const handedOver = (clientMessageId: string, attempt: number) => {
    const open = out.get(clientMessageId) ?? new Set<number>();
    open.add(attempt);
    out.set(clientMessageId, open);
  };
  // A try's answer arrived (or can't): it isn't out any more.
  const answered = (clientMessageId: string, attempt: number, outcome: AvalonSendOutcome) => {
    out.get(clientMessageId)?.delete(attempt);
    if (outcome._tag === "offline" && outcome.reached === true) lost.add(clientMessageId);
  };
  // Whether some try on this page may still post.
  const unsure = (clientMessageId: string) =>
    lost.has(clientMessageId) || (out.get(clientMessageId)?.size ?? 0) > 0;
  const forget = (clientMessageId: string) => {
    tries.delete(clientMessageId);
    out.delete(clientMessageId);
    lost.delete(clientMessageId);
    autoTried.delete(clientMessageId);
  };
  // Where this page's tries of a message stand, for the file.
  const mine = (clientMessageId: string): AvalonOutboxRecord["tries"] =>
    !tries.has(clientMessageId)
      ? {}
      : {
          [page]:
            (out.get(clientMessageId)?.size ?? 0) > 0
              ? "out"
              : lost.has(clientMessageId)
                ? "lost"
                : "answered",
        };
  // No try on any page can post it: only then is it the author's to edit or delete.
  const certainlyUnposted = (entry: AvalonOutboxEntry) =>
    !unsure(entry.clientMessageId) &&
    !(blind && entry.attempted === true) &&
    Object.entries(entry.tries ?? {}).every(([at, mark]) => at === page || mark === "answered");

  type StoredFile = {
    readonly entries: ReadonlyArray<unknown>;
    readonly gone: ReadonlyArray<string>;
  };
  const readFile = async (strict: boolean): Promise<StoredFile> => {
    const payload = await (strict ? storage.load() : storage.load().catch(() => null));
    const file = payload === null ? null : decodeFile(payload);
    if (strict && file?._tag === "None") throw new Error("The Avalon outbox couldn't be read");
    return file === null || file._tag === "None"
      ? { entries: [], gone: [] }
      : { entries: file.value.entries, gone: file.value.gone ?? [] };
  };
  const recordsOf = (file: StoredFile) => {
    const records = new Map<string, AvalonOutboxRecord>();
    for (const raw of file.entries) {
      const record = decodeRecord(raw);
      if (record._tag === "Some") records.set(record.value.clientMessageId, record.value);
    }
    return records;
  };

  // What other pages wrote since: what they sent or deleted leaves, their tries are counted, and a
  // message another page found refused on every try is refused here too.
  const adopt = (file: StoredFile) => {
    const fileGone = new Set(file.gone);
    const stored = recordsOf(file);
    for (const entry of entries.values()) {
      const id = entry.clientMessageId;
      if (entry.state === "sent") continue;
      if (fileGone.has(id) && !unsure(id)) {
        remove(entry);
        continue;
      }
      const theirs = stored.get(id);
      if (theirs === undefined) continue;
      const next: AvalonOutboxEntry = {
        ...entry,
        attempted: entry.attempted === true || theirs.attempted === true,
        tries: { ...theirs.tries, ...entry.tries, ...mine(id) },
        ...(theirs.lastTryAt === undefined ||
        (entry.lastTryAt !== undefined && entry.lastTryAt >= theirs.lastTryAt)
          ? {}
          : { lastTryAt: theirs.lastTryAt }),
      };
      for (const [at, mark] of Object.entries(theirs.tries ?? {}))
        if (at !== page) (next.tries as Record<string, string>)[at] = mark;
      if (theirs.error !== null && entry.state === "waiting" && certainlyUnposted(next)) {
        const { refusal: _refusal, ...rest } = next;
        set({ ...rest, state: "failed", error: theirs.error, unanswered: false });
      } else {
        entries.set(id, next);
        // Another page tried it: Edit and Delete leave this page's row too.
        if (next.attempted === true && entry.attempted !== true)
          publish(entry.environmentId, entry.chatId);
      }
    }
    return stored;
  };

  // Acked entries stay in memory only: the host holds them, so a restart must not resend them.
  const writeFile = async (file: StoredFile, discardId?: string) => {
    const fileGone = new Set([...file.gone, ...gone]);
    if (discardId !== undefined) fileGone.add(discardId);
    const others = file.entries.filter((raw) => {
      const record = decodeRecord(raw);
      if (record._tag === "None") return false;
      const id = record.value.clientMessageId;
      if (held.has(id) || fileGone.has(id)) return false;
      const drop = dropped.get(record.value.environmentId);
      return (
        drop === undefined ||
        Date.parse(record.value.createdAt) > drop.at ||
        (drop.keeps !== undefined && record.value.author === drop.keeps)
      );
    });
    const records = [...entries.values()]
      .filter((entry) => entry.state !== "sent" && entry.clientMessageId !== discardId)
      .map(
        ({
          state: _state,
          sent: _sent,
          unanswered: _unanswered,
          refusal: _refusal,
          stopped: _stopped,
          ...record
        }) =>
          encodeRecord({ ...record, tries: { ...record.tries, ...mine(record.clientMessageId) } }),
      );
    const goneList = [...fileGone].slice(-AVALON_OUTBOX_GONE_KEPT);
    await storage.save(
      JSON.stringify({
        version: 1,
        entries: [...others, ...records],
        ...(goneList.length === 0 ? {} : { gone: goneList }),
      }),
    );
  };

  // One read of the file, `run`, and its write, with no other page's (or this page's) between.
  let alone: Promise<unknown> = Promise.resolve();
  const exclusive = <A>(run: () => Promise<A>): Promise<A> => {
    if (storage.exclusive !== undefined) return storage.exclusive(run);
    const next = alone.then(run, run);
    alone = next.catch(() => undefined);
    return next;
  };
  const withLockedFile = <A>(
    run: (file: StoredFile, stored: ReadonlyMap<string, AvalonOutboxRecord>) => Promise<A>,
    strict = false,
  ): Promise<A> => {
    const step = () =>
      exclusive(async () => {
        const file = await readFile(strict);
        return run(file, adopt(file));
      });
    const next = writes.then(step, step);
    writes = next.catch(() => undefined);
    return next;
  };
  const locked = <A>(run: () => A): Promise<A> =>
    withLockedFile(async (file) => {
      const result = run();
      await writeFile(file);
      return result;
    });

  const persist = (): Promise<boolean> =>
    locked(() => undefined).then(
      () => true,
      (error) => {
        warn("[avalon-outbox] save failed", error);
        return false;
      },
    );

  const load = (): Promise<void> =>
    (loaded ??= storage
      .load()
      .then((payload) => {
        if (payload === null) return;
        const file = decodeFile(payload);
        if (file._tag === "None") {
          warn("[avalon-outbox] unreadable outbox file, starting empty", payload.length);
          return;
        }
        const fileGone = new Set(file.value.gone ?? []);
        let corrupt = 0;
        for (const raw of file.value.entries) {
          const record = decodeRecord(raw);
          if (record._tag === "None") {
            corrupt++;
            continue;
          }
          const id = record.value.clientMessageId;
          if (entries.has(id) || fileGone.has(id)) continue;
          // A send cut off by the restart goes out again under the same id.
          const state = record.value.error === null ? "waiting" : "failed";
          // Older builds never wrote `attempted`, even mid-send: take it as tried, so posted stays.
          const attempted = record.value.attempted ?? true;
          // A tried send has no answer on record, so it isn't on its way until the next try.
          set({ ...record.value, attempted, state, sent: null, unanswered: attempted });
          // A try from before the restart, with no page's marks to say where it stands, may have posted.
          if (attempted && state === "waiting" && record.value.tries === undefined) lost.add(id);
        }
        if (corrupt > 0) warn("[avalon-outbox] skipped corrupt entries", corrupt);
      })
      .catch((error) => warn("[avalon-outbox] load failed", error)));

  // The host refused a try. It fails for good only once no try on any page may still post; until
  // then it says why, with Copy and Try again, and stays the author's to send again.
  const refused = (clientMessageId: string, reason: string): Promise<void> =>
    locked(() => {
      const current = entries.get(clientMessageId);
      if (current === undefined || current.state === "sent" || current.state === "failed") return;
      if (certainlyUnposted(current)) {
        const { refusal: _refusal, ...rest } = current;
        set({ ...rest, state: "failed", error: reason, unanswered: false });
      } else set({ ...current, state: "waiting", unanswered: true, refusal: reason });
    }).catch((error) => warn("[avalon-outbox] save failed", error));

  const posted = (current: AvalonOutboxEntry, message: AvalonMessage) => {
    const { refusal: _refusal, stopped: _stopped, ...rest } = current;
    gone.add(current.clientMessageId);
    autoTried.delete(current.clientMessageId);
    set({ ...rest, state: "sent", error: null, sent: message, unanswered: false });
  };

  // A reply that comes after the page stopped waiting. An ack posts the message whichever try it
  // answers; a refusal counts only once no newer try is on its way.
  const settleLate = (clientMessageId: string, attempt: number, outcome: AvalonSendOutcome) => {
    answered(clientMessageId, attempt, outcome);
    const current = entries.get(clientMessageId);
    if (current === undefined || current.state === "sent") return;
    if (outcome._tag === "sent") {
      posted(current, outcome.message);
      void persist();
      return;
    }
    if (current.state !== "waiting") return;
    // An earlier refusal that was waiting on this try may now be the last word.
    if (outcome._tag === "rejected")
      void refused(clientMessageId, current.refusal ?? outcome.message);
    else if (current.refusal !== undefined) void refused(clientMessageId, current.refusal);
    else void persist();
  };

  const sendWithTimeout = (
    entry: AvalonOutboxEntry,
    attempt: number,
  ): Promise<AvalonSendOutcome> => {
    let cancelTimeout: (() => void) | undefined;
    let timedOut = false;
    const timeout = new Promise<AvalonSendOutcome>((resolve) => {
      cancelTimeout = scheduleAvalonBounded({ delayMs: sendTimeoutMs, maxRuns: 1 }, () => {
        timedOut = true;
        resolve(TIMED_OUT);
      });
    });
    const sent = options
      .send(entry)
      .catch(classifyAvalonSendFailure)
      .finally(() => cancelTimeout?.());
    void sent.then((outcome) => {
      if (timedOut) settleLate(entry.clientMessageId, attempt, outcome);
      else answered(entry.clientMessageId, attempt, outcome);
    });
    return Promise.race([sent, timeout]);
  };

  const authored = (entry: AvalonOutboxEntry, get?: AtomRegistry.AtomRegistry["get"]) =>
    entry.state === "waiting" &&
    entry.author !== undefined &&
    entry.author === options.identity(entry.environmentId, get);
  const retryCountAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(
      (get) => get(waitingEntries(environmentId)).filter((entry) => authored(entry, get)).length,
    ),
  );
  // What goes out on its own: not a refused one, nor one that has stopped; those wait for Try again.
  const sendable = (entry: AvalonOutboxEntry) =>
    authored(entry) && entry.refusal === undefined && entry.stopped !== true;

  const deliverOne = async (
    entry: AvalonOutboxEntry,
    byHand: boolean,
  ): Promise<"next" | "stop"> => {
    const id = entry.clientMessageId;
    const attempt = (tries.get(id) ?? 0) + 1;
    // Claimed in the shared file before the host can see it, so another page's refusal or Delete
    // knows it may post, and a page that saw it settled elsewhere doesn't send it.
    const claim = () => {
      const current = entries.get(id);
      if (current === undefined || !authored(current)) return false;
      tries.set(id, attempt);
      handedOver(id, attempt);
      const { stopped: _stopped, ...fresh } = current;
      set({
        ...fresh,
        state: "sending",
        attempted: true,
        unanswered: false,
        tries: { ...current.tries, [page]: "out" },
        lastTryAt: now().toISOString(),
      });
      return true;
    };
    const go = await locked(claim).catch((error) => {
      warn("[avalon-outbox] save failed", error);
      // Not on disk, so only this page knows it was tried: it still goes.
      return entries.get(id)?.state === "sending";
    });
    const claimed = entries.get(id);
    if (
      !go ||
      claimed === undefined ||
      claimed.state !== "sending" ||
      claimed.author !== options.identity(claimed.environmentId)
    ) {
      if (claimed !== undefined && claimed.state === "sending") {
        answered(id, attempt, { _tag: "offline" });
        set({ ...claimed, state: "waiting", tries: { ...claimed.tries, ...mine(id) } });
        await persist();
      }
      return "next";
    }
    // Its own answer is counted on arrival (`sendWithTimeout`), so only other tries leave it unsure.
    const outcome = await sendWithTimeout(entry, attempt);
    const current = entries.get(id);
    // Discarded while in flight, or a duplicate ack for an entry that already settled.
    if (current === undefined || current.state === "sent") return "next";
    switch (outcome._tag) {
      case "sent":
        posted(current, outcome.message);
        await persist();
        return "next";
      case "offline": {
        const count = byHand ? 0 : (autoTried.get(id) ?? 0) + 1;
        autoTried.set(id, count);
        set({
          ...current,
          state: "waiting",
          unanswered: true,
          ...(count >= AVALON_OUTBOX_AUTO_TRIES ? { stopped: true } : {}),
        });
        await persist();
        return "stop";
      }
      case "rejected":
        await refused(id, outcome.message);
        return "next";
    }
  };

  /** Sends everything waiting for one environment, oldest first, one at a time. */
  const deliverIn = async (
    environmentId: EnvironmentId,
    byHand: boolean,
    fresh = false,
  ): Promise<void> => {
    await load();
    if (byHand)
      for (const entry of entries.values()) {
        if (entry.environmentId !== environmentId || !authored(entry)) continue;
        autoTried.delete(entry.clientMessageId);
        if (entry.stopped === true) {
          const { stopped: _stopped, ...rest } = entry;
          set(rest);
        }
      }
    if (delivering.has(environmentId)) {
      deliverAgain.add(environmentId);
      if (byHand) handAgain.add(environmentId);
      if (fresh) wakeAgain.add(environmentId);
      return;
    }
    delivering.add(environmentId);
    try {
      let hand = byHand;
      let again = true;
      while (again) {
        deliverAgain.delete(environmentId);
        wakeAgain.delete(environmentId);
        hand = handAgain.delete(environmentId) || hand;
        // Once per pass: a refusal that may yet be overtaken waits again, and isn't resent here.
        const tried = new Set<string>();
        let answering = true;
        for (;;) {
          const next = [...entries.values()].find(
            (entry) =>
              entry.environmentId === environmentId &&
              (hand ? authored(entry) : sendable(entry)) &&
              !tried.has(entry.clientMessageId),
          );
          if (next === undefined) break;
          tried.add(next.clientMessageId);
          if ((await deliverOne(next, hand)) === "stop") {
            answering = false;
            break;
          }
        }
        hand = false;
        // A host that didn't answer waits for the scheduler, unless asked again by hand or a new session.
        again =
          handAgain.has(environmentId) ||
          wakeAgain.has(environmentId) ||
          (answering && deliverAgain.has(environmentId));
      }
    } finally {
      delivering.delete(environmentId);
    }
  };

  /** Try again, by hand: every unsent message here goes once more, refused or stopped ones too. */
  const deliver = (environmentId: EnvironmentId): Promise<void> => deliverIn(environmentId, true);

  const enqueue = async (input: {
    readonly environmentId: EnvironmentId;
    readonly chatId: AvalonChatId;
    readonly body: string;
    readonly attachments?: ReadonlyArray<AvalonAttachment>;
    readonly mentions?: ReadonlyArray<AvalonMemberId>;
    readonly refs?: ReadonlyArray<AvalonMessageRef>;
    /** The message this one answers. */
    readonly replyTo?: AvalonMessageId | null;
    /** Starts its `clientMessageId`, such as `AVALON_SET_UP_MESSAGE_PREFIX` for the host to know it. */
    readonly idPrefix?: string;
  }): Promise<
    /** `saved` false: this device couldn't write it, so it goes out from here but not after a restart. */
    | { readonly _tag: "queued"; readonly entry: AvalonOutboxEntry; readonly saved: boolean }
    | { readonly _tag: "full" }
    | { readonly _tag: "too_long" }
  > => {
    if (input.body.length > AVALON_MESSAGE_MAX_LENGTH) return { _tag: "too_long" };
    await load();
    if (unsentIn(input.environmentId) >= maxEntries) return { _tag: "full" };
    const author = options.identity(input.environmentId);
    const entry: AvalonOutboxEntry = {
      environmentId: input.environmentId,
      chatId: input.chatId,
      clientMessageId: `${input.idPrefix ?? ""}${options.makeId()}`,
      ...(author === undefined ? {} : { author }),
      body: input.body,
      ...(input.attachments === undefined || input.attachments.length === 0
        ? {}
        : { attachments: input.attachments }),
      ...(input.mentions === undefined || input.mentions.length === 0
        ? {}
        : { mentions: input.mentions }),
      ...(input.refs === undefined || input.refs.length === 0 ? {} : { refs: input.refs }),
      ...(input.replyTo == null ? {} : { replyTo: input.replyTo }),
      createdAt: now().toISOString(),
      error: null,
      attempted: false,
      state: "waiting",
      sent: null,
    };
    set(entry);
    return { _tag: "queued", entry, saved: await persist() };
  };

  /**
   * Drops an unsent message for good; the same id is never sent again. Returns its body, or null
   * when it can't be taken back: checked against the file, since another page may have sent it.
   * A file shared with no lock never lets one go: another page's write could bring it back.
   */
  const discard = async (clientMessageId: string): Promise<string | null> => {
    if (blind) return null;
    await load();
    return withLockedFile(async (file, stored) => {
      const entry = entries.get(clientMessageId);
      if (entry === undefined || !shown(entry) || !avalonOutboxRetractable(entry)) return null;
      if (entry.state === "failed" && !certainlyUnposted(entry)) {
        // Another page tried it since this one called it refused: it may post after all.
        const { error, ...rest } = entry;
        set({ ...rest, error: null, state: "waiting", unanswered: true, refusal: error ?? "" });
        await writeFile(file);
        return null;
      }
      // Publish removal only once a restart cannot resurrect the send. A failed first save
      // on a single device leaves nothing on disk, so the composer can still reclaim its draft.
      if (storage.shared || stored.has(clientMessageId)) await writeFile(file, clientMessageId);
      const current = entries.get(clientMessageId);
      if (current === undefined || !shown(current)) return null;
      gone.add(clientMessageId);
      remove(current);
      return current.body;
    }, true).catch((error) => {
      warn("[avalon-outbox] discard failed", error);
      return null;
    });
  };

  /** Another page wrote the file: what it tried, sent or deleted shows here before anyone taps. */
  const refresh = async (): Promise<void> => {
    await load();
    if (entries.size === 0) return;
    await withLockedFile(async () => undefined).catch((error) =>
      warn("[avalon-outbox] refresh failed", error),
    );
  };

  /** Forgets entries the chat's stream carries, acked or not, by `clientMessageId`. */
  const forgetEchoed = (clientMessageIds: ReadonlySet<string>) => {
    let unsent = false;
    for (const entry of entries.values()) {
      if (!clientMessageIds.has(entry.clientMessageId)) continue;
      unsent ||= entry.state !== "sent";
      gone.add(entry.clientMessageId);
      remove(entry);
    }
    if (unsent) void persist();
  };

  /** The environment was removed from this device; its unsent messages go with it. */
  const clearEnvironment = async (environmentId: EnvironmentId): Promise<void> => {
    await load();
    for (const entry of entries.values()) {
      if (entry.environmentId === environmentId) remove(entry);
    }
    dropped.set(environmentId, { at: now().getTime(), keeps: undefined });
    // Thrown, so a session end keeps the cache that notices the next person until this is gone.
    if (!(await persist())) throw new Error("The Avalon outbox couldn't be saved");
  };

  /**
   * The host said who this session is. When that person `changed` since this device last knew,
   * what is not provably theirs goes unsent; otherwise an entry with no author was this person's.
   */
  const syncIdentity = async (
    environmentId: EnvironmentId,
    identity: string | null,
    changed: boolean,
  ): Promise<void> => {
    await load();
    // What another instance saved under the person before goes too.
    if (changed) dropped.set(environmentId, { at: now().getTime(), keeps: identity });
    let touched = changed;
    for (const entry of entries.values()) {
      if (entry.environmentId !== environmentId || entry.author === identity) continue;
      if (changed) remove(entry);
      else if (entry.author === undefined) set({ ...entry, author: identity });
      else continue;
      touched = true;
    }
    if (touched && !(await persist()) && changed) {
      throw new Error("The Avalon outbox couldn't be saved");
    }
  };

  const waitingEnvironments = (): ReadonlySet<EnvironmentId> =>
    new Set([...entries.values()].filter(sendable).map((entry) => entry.environmentId));

  /** Delivers what waits for each connected environment; true while one still has sends left. */
  const deliverConnected = async (
    connected: () => ReadonlySet<EnvironmentId>,
    /** A new session or the app's return: sends that stopped trying on their own start over. */
    fresh = false,
  ): Promise<boolean> => {
    await load();
    const before = connected();
    if (fresh)
      for (const entry of entries.values()) {
        if (!before.has(entry.environmentId) || !authored(entry)) continue;
        autoTried.delete(entry.clientMessageId);
        if (entry.stopped === true) {
          const { stopped: _stopped, ...rest } = entry;
          set(rest);
        }
      }
    await Promise.all(
      [...waitingEnvironments()]
        .filter((id) => before.has(id))
        .map((id) => deliverIn(id, false, fresh)),
    );
    const after = connected();
    return [...waitingEnvironments()].some((id) => after.has(id));
  };

  /**
   * The chat's own stream, read at `readAt`, doesn't carry these messages. One the host refused,
   * whose every try on every page was handed over a send's wait or more before that read, didn't
   * post: it becomes the author's to edit or delete. Chat views call it with what they hold.
   */
  const settleUnseen = (
    environmentId: EnvironmentId,
    chatId: AvalonChatId,
    streamed: ReadonlySet<string>,
    readAt: Date,
  ): Promise<void> => {
    // `refusal` is memory-only, so skip the cross-tab lock and file write when nothing can settle.
    const candidate = [...entries.values()].some(
      (entry) =>
        entry.environmentId === environmentId &&
        entry.chatId === chatId &&
        entry.state === "waiting" &&
        entry.refusal !== undefined &&
        !streamed.has(entry.clientMessageId) &&
        (out.get(entry.clientMessageId)?.size ?? 0) === 0,
    );
    if (!candidate) return Promise.resolve();
    return locked(() => {
      for (const entry of entries.values()) {
        const id = entry.clientMessageId;
        if (
          entry.environmentId !== environmentId ||
          entry.chatId !== chatId ||
          entry.state !== "waiting" ||
          entry.refusal === undefined ||
          streamed.has(id) ||
          (out.get(id)?.size ?? 0) > 0
        )
          continue;
        const last = Date.parse(entry.lastTryAt ?? "");
        if (Number.isNaN(last) || readAt.getTime() < last + sendTimeoutMs) continue;
        lost.delete(id);
        const { refusal, ...rest } = entry;
        set({ ...rest, state: "failed", error: refusal, unanswered: false, tries: {} });
      }
    }).catch((error) => warn("[avalon-outbox] save failed", error));
  };

  return {
    load,
    enqueue,
    deliver,
    settleUnseen,
    deliverConnected,
    discard,
    refresh,
    /** False where other pages share the file with no lock, so no message can be taken back. */
    exclusive: !blind,
    forgetEchoed,
    clearEnvironment,
    syncIdentity,
    chatAtom: (environmentId: EnvironmentId, chatId: AvalonChatId) =>
      chatAtom(chatKey(environmentId, chatId)),
    /** True while the environment holds as many unsent messages as the outbox takes. */
    fullAtom,
    /** True while the environment holds a message waiting to go out, whoever wrote it. */
    waitingAtom,
    /** The chats holding a message the host hasn't acked, refused ones too. */
    unsentChatsAtom,
    /** Across all chats on this host, including stopped sends, just as for manual delivery. */
    retryCountAtom,
    /** Resolves once every queued save has reached storage. */
    flushWrites: () => writes.catch(() => undefined),
  };
}

export type AvalonOutbox = ReturnType<typeof createAvalonOutbox>;

/** Who a directory answer says this session is, for `identity`; undefined before one. */
export const avalonOutboxIdentity = (
  orgs: AvalonOrgsListResult | null,
): string | null | undefined => (orgs === null ? undefined : (orgs.me[0]?.personId ?? null));

/**
 * Splits a chat's outbox for the feed: acked messages join the stream's (its copy wins once it
 * arrives) and the rest render as pending bubbles after the last message. `echoed` lists the
 * `clientMessageId`s the stream already carries, even for a send whose reply never came back,
 * so the outbox can forget them and the author sees one bubble.
 */
export function splitAvalonOutbox(
  outbox: ReadonlyArray<AvalonOutboxEntry>,
  streamed: ReadonlyArray<AvalonMessage>,
): {
  readonly acked: ReadonlyArray<AvalonMessage>;
  readonly pending: ReadonlyArray<AvalonOutboxEntry>;
  readonly echoed: ReadonlyArray<string>;
} {
  if (outbox.length === 0) return { acked: [], pending: EMPTY, echoed: [] };
  // The host returns `clientMessageId` only to the message's author, which is who holds the outbox.
  const known = new Set(streamed.map((message) => message.clientMessageId));
  const acked: AvalonMessage[] = [];
  const pending: AvalonOutboxEntry[] = [];
  const echoed: string[] = [];
  for (const entry of outbox) {
    if (known.has(entry.clientMessageId)) echoed.push(entry.clientMessageId);
    else if (entry.sent === null) pending.push(entry);
    else acked.push(entry.sent);
  }
  return { acked, pending, echoed };
}

/** What the composer says when a message can't go yet. */
export const AVALON_COMPOSER_COPY = {
  tooLong: (length: string, max: string) => `Too long to send: ${length} of ${max} characters.`,
  tooMany: "Too many unsent messages. Wait for them to go out.",
  notSaved: "Not sent: this device couldn't save it, so it's still here.",
  agentsYouCanAsk: "Agents you can ask",
} as const;

const lengthFormat = new Intl.NumberFormat();
/** A posted message's words as an edit would save them, and whether it can: changed, and they fit. */
export function avalonMessageEdit(posted: string, draft: string) {
  const words = draft.trim();
  const fits = words.length <= AVALON_MESSAGE_MAX_LENGTH;
  return {
    words,
    savable: fits && words.length > 0 && words !== posted.trim(),
    tooLong: fits
      ? null
      : AVALON_COMPOSER_COPY.tooLong(
          lengthFormat.format(words.length),
          lengthFormat.format(AVALON_MESSAGE_MAX_LENGTH),
        ),
  };
}
