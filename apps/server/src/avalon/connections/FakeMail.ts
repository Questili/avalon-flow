import { capText } from "../text.ts";
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- a dev and test fixture: PKCE, a JSON file, mail dates.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import { WEEK_MS } from "../durations.ts";
import type { OutgoingMail } from "./MailProvider.ts";

/** Real Gmail `Authentication-Results` stamp (RFC 8601, `mx.google.com; ...`). */
export const gmailAuthStamp = (from: string, domain = from.split("@")[1] ?? "invented.example") =>
  `mx.google.com; dkim=pass header.i=@${domain} header.s=sel1; spf=pass (google.com: domain of ${from} designates 203.0.113.5 as permitted sender) smtp.mailfrom=${from}; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=${domain}`;

/** Real Exchange Online `Authentication-Results` stamp (`mx.microsoft.com 1; ...`, PR 1893). */
export const outlookAuthStamp = (from: string, domain = from.split("@")[1] ?? "invented.example") =>
  `mx.microsoft.com 1; spf=pass (sender IP is 203.0.113.9) smtp.mailfrom=${from}; dkim=pass (signature was verified) header.d=${domain};dmarc=pass action=none header.from=${domain};compauth=pass reason=100`;

const parseSearchDayMs = (raw: string, endOfDay = false): number | undefined => {
  if (/^\d+$/.test(raw)) return Number(raw) * 1000;
  const isoDay = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(raw);
  if (isoDay === null) return undefined;
  const normalized = `${isoDay[1]}-${isoDay[2]!.padStart(2, "0")}-${isoDay[3]!.padStart(2, "0")}`;
  const parsed = Date.parse(`${normalized}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
  return Number.isFinite(parsed) ? parsed : undefined;
};

/** A whole RFC 822 message as a mail to send, for a test that builds its own. */
export const wholeMail = (raw: string, threadId: string | null): OutgoingMail => ({
  raw,
  chunks: () => [Buffer.from(raw)],
  size: { mime: Buffer.byteLength(raw), bare: Buffer.byteLength(raw), threadId },
  threadId,
});

/**
 * A local mailbox that answers the Gmail, Google token, Microsoft Graph and Microsoft token calls
 * Avalon's real providers make, so connecting, polling, reading and sending all run their real code
 * with nothing leaving the machine. For tests and the avalon-verify rig (`AVALON_VERIFY_FAKE_MAIL`).
 */
export type FakeMailProvider = "google" | "microsoft";

export type FakeMailAccount = {
  readonly provider: FakeMailProvider;
  readonly address: string;
  readonly name: string;
  readonly aliases: ReadonlyArray<string>;
  readonly expired: boolean;
};

export type FakeMailMessage = {
  readonly id: string;
  readonly threadId: string;
  /** The account whose mailbox holds it. */
  readonly account: string;
  readonly from: string;
  readonly to: ReadonlyArray<string>;
  readonly cc: ReadonlyArray<string>;
  readonly subject: string;
  readonly at: number;
  readonly messageId: string;
  readonly inReplyTo: string | null;
  readonly references: string | null;
  /** `Authentication-Results` as the receiving server wrote them, topmost first. */
  readonly authResults?: ReadonlyArray<string>;
  readonly body: string;
  /** File names, for scripts and older mailbox files. */
  readonly attachments: ReadonlyArray<string>;
  /** The files themselves, as a real mailbox serves them. */
  readonly files?: ReadonlyArray<FakeMailFile>;
  readonly unread: boolean;
  readonly sent: boolean;
  /** The fake's revisions at which it entered the Inbox: a change record names each once. */
  readonly revs?: ReadonlyArray<number>;
  /** More headers as the vendor shows them, such as `List-Unsubscribe`. */
  readonly headers?: Readonly<Record<string, string>>;
  /** More Gmail labels, such as `CATEGORY_PROMOTIONS`. */
  readonly labels?: ReadonlyArray<string>;
  /** The sender's `Date` header, when it isn't the delivery time. */
  readonly dateHeader?: string;
};

export type FakeMailFile = {
  readonly name: string;
  readonly mimeType: string;
  /** The file's bytes, base64. */
  readonly data: string;
  /** A picture shown in the body, such as a signature's logo: Outlook keeps it on a reply. */
  readonly inline?: true;
  /** Listed on an Outlook draft one byte under its bytes, as if cut. */
  readonly listedShort?: true;
  /** A mail attached whole (`data` unused): an Outlook item, Gmail's unfolded message/rfc822. */
  readonly forwarded?: {
    readonly from: string;
    readonly subject: string;
    readonly body: string;
    readonly files: ReadonlyArray<FakeMailFile>;
  };
  /** Outlook's link to a file in the sender's cloud storage: listed, never fetched. */
  readonly link?: true;
};

/** A calendar event as both vendors keep it; `repeats` makes it a weekly series of that many. */
export type FakeMailEvent = {
  readonly account: string;
  readonly id: string;
  readonly title: string;
  readonly start: number;
  readonly end: number;
  readonly updated: number;
  readonly state: "confirmed" | "cancelled" | "deleted";
  readonly allDay?: boolean;
  readonly zone?: string;
  readonly link?: string;
  readonly notes?: string;
  readonly location?: string;
  readonly repeats?: number;
  /** Models an unbounded Graph series (`range.type: "noEnd"`). */
  readonly noEnd?: boolean;
  readonly organizer?: string;
  readonly guests?: ReadonlyArray<string>;
  /** Guests attached to specific occurrence ids (`<seriesId>_<week>`), distinct from master guests. */
  readonly occurrenceGuests?: Readonly<Record<string, ReadonlyArray<string>>>;
  readonly responses?: Readonly<Record<string, string>>;
  readonly deletedOccurrences?: ReadonlyArray<string>;
  /** The fake's revision when it last changed: a delta round returns what moved past its own. */
  readonly rev: number;
};

export type FakeMailState = {
  readonly accounts: Array<FakeMailAccount>;
  readonly messages: Array<FakeMailMessage>;
  /** What Avalon saved through a send card, as the vendor received it. */
  readonly events: Array<{ readonly account: string; readonly id: string; readonly json: unknown }>;
  readonly calendar: Array<FakeMailEvent>;
  readonly codes: Record<string, { readonly address: string; readonly challenge: string }>;
  /** The scopes each account last granted: what its sign-in asked for. */
  readonly granted: Record<string, string>;
  /** Outlook drafts made to be sent, by id. */
  readonly drafts: Record<
    string,
    {
      readonly account: string;
      readonly raw: string;
      readonly threadId: string;
      readonly files?: ReadonlyArray<FakeMailFile>;
    }
  >;
  readonly failing: Record<string, number>;
  seq: number;
};

export interface FakeMailStore {
  readonly load: () => FakeMailState;
  readonly save: (state: FakeMailState) => void;
}

const emptyFakeMail = (): FakeMailState => ({
  accounts: [],
  messages: [],
  events: [],
  calendar: [],
  codes: {},
  granted: {},
  drafts: {},
  failing: {},
  seq: 0,
});

const memoryStore = (state: FakeMailState = emptyFakeMail()): FakeMailStore => ({
  load: () => state,
  save: () => {},
});

/** The dev server's mailbox: one JSON file, read on every call, so a script can deliver to it. */
export const fileStore = (path: string): FakeMailStore => ({
  load: () =>
    NodeFS.existsSync(path)
      ? { ...emptyFakeMail(), ...(JSON.parse(NodeFS.readFileSync(path, "utf8")) as FakeMailState) }
      : emptyFakeMail(),
  save: (state) => NodeFS.writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`),
});

const VENDOR_HOSTS = new Set([
  "outlook.office.com",
  "oauth2.googleapis.com",
  "login.microsoftonline.com",
  "gmail.googleapis.com",
  "www.googleapis.com",
  "graph.microsoft.com",
]);
const GMAIL = "/gmail/v1/users/me";
const GRAPH = "/v1.0/me";
const MB = 1024 * 1024;
/** Graph's most for one request, and its upload sessions' least and most per file. */
const GRAPH_REQUEST = 4 * MB;
const SESSION_FROM = 3_000_000;
/** Gmail's most for a send through its upload route (`maxSize` of messages.send). */
const GMAIL_UPLOAD = 36_700_160;
/**
 * What an Outlook upload piece runs into, in turn: cut off, answered so, or a session that misleads
 * (`empty-202`, `done-early`, `drop-file`, `extra-file`, `short-size` on the draft after it).
 * `range-202` answers a middle piece as OneDrive does, 202 with an open range.
 */
export type FakeUploadTrouble =
  | "ok"
  | "cut"
  | "cut-after-storing"
  | "expired"
  | "empty-202"
  | "done-early"
  | "drop-file"
  | "extra-file"
  | "short-size"
  | "range-202"
  | { readonly status: number; readonly retryAfter?: string };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const lower = (text: string) => text.toLowerCase();
const plain = (who: string) => lower(/<([^<>]+)>/.exec(who)?.[1] ?? who).trim();
const nameIn = (who: string) => /^\s*"?([^"<]*?)"?\s*</.exec(who)?.[1]?.trim() || undefined;
const rfc2822 = (ms: number) => new Date(ms).toUTCString().replace("GMT", "+0000");
const iso = (ms: number) => new Date(ms).toISOString();
/** One page of `items` as the vendors cut them: `size` from an offset, and the offset after. */
const pageOf = <A>(items: ReadonlyArray<A>, size: string | null, offset: string | null) => {
  const from = Number(offset ?? 0);
  const to = size === null ? items.length : from + Number(size);
  return { items: items.slice(from, to), next: to < items.length ? String(to) : undefined };
};

const headerBlock = (head: string) => {
  const headers = new Map<string, string>();
  for (const line of head.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const at = line.indexOf(":");
    if (at > 0) headers.set(lower(line.slice(0, at).trim()), line.slice(at + 1).trim());
  }
  return headers;
};
const split = (raw: string) => {
  const at = /\r?\n\r?\n/.exec(raw);
  return at === null
    ? { head: raw, body: "" }
    : { head: raw.slice(0, at.index), body: raw.slice(at.index + at[0].length) };
};
const decoded = (headers: Map<string, string>, body: string) =>
  lower(headers.get("content-transfer-encoding") ?? "") === "base64"
    ? Buffer.from(body.replace(/\s+/g, ""), "base64")
    : Buffer.from(body, "utf8");

/** A MIME message as Avalon builds it: its headers, text part and attached files. */
const parseMime = (raw: string) => {
  const top = split(raw);
  const headers = headerBlock(top.head);
  const words = (value: string) =>
    // Space between two encoded words is no part of the text (RFC 2047).
    value
      .replace(/\?=\s+=\?/g, "?==?")
      .replace(/=\?utf-8\?b\?([^?]*)\?=/gi, (_, data: string) =>
        Buffer.from(data, "base64").toString("utf8"),
      );
  const boundary = /boundary="?([^";]+)"?/i.exec(headers.get("content-type") ?? "")?.[1];
  const parts =
    boundary === undefined
      ? [{ headers, body: top.body }]
      : top.body
          .split(`--${boundary}`)
          .slice(1)
          .filter((part) => !part.startsWith("--"))
          .map((part) => {
            const one = split(part.replace(/^\r?\n/, ""));
            return { headers: headerBlock(one.head), body: one.body.replace(/\r?\n$/, "") };
          });
  const nameOf = (part: (typeof parts)[number]) =>
    /filename="([^"]+)"/i.exec(part.headers.get("content-disposition") ?? "")?.[1];
  const textPart = parts.find(
    (part) =>
      nameOf(part) === undefined &&
      lower(part.headers.get("content-type") ?? "text/plain").startsWith("text/plain"),
  );
  const files = parts.flatMap((part): ReadonlyArray<FakeMailFile> => {
    const name = nameOf(part);
    return name === undefined
      ? []
      : [
          {
            name,
            mimeType: (part.headers.get("content-type") ?? "application/octet-stream")
              .split(";")[0]!
              .trim(),
            data: decoded(part.headers, part.body).toString("base64"),
          },
        ];
  });
  const header = (name: string) => headers.get(name) ?? null;
  const list = (name: string) =>
    (header(name) ?? "")
      .split(",")
      .map((one) => one.trim())
      .filter((one) => one !== "");
  return {
    from: header("from"),
    to: list("to"),
    cc: list("cc"),
    subject: words(header("subject") ?? ""),
    inReplyTo: header("in-reply-to"),
    references: header("references"),
    text: textPart === undefined ? "" : decoded(textPart.headers, textPart.body).toString("utf8"),
    files,
  };
};

/** A header as a sender folds it and Gmail hands it back unfolded: encoded words, a space apart. */
const encodedWords = (value: string) => {
  const words: Array<string> = [""];
  for (const char of value) {
    if (Buffer.byteLength(words.at(-1)! + char) > 42) words.push("");
    words[words.length - 1] += char;
  }
  return words.map((word) => `=?UTF-8?B?${Buffer.from(word).toString("base64")}?=`).join(" ");
};
const sizeOf = (file: FakeMailFile) => Buffer.from(file.data, "base64").length;
/** Outlook lists a received file a little over its bytes; the fake lists it this much over. */
export const OUTLOOK_LISTS_OVER = 264;

export const makeFakeMail = (store: FakeMailStore = memoryStore(), now = Date.now) => {
  const edit = <A>(change: (state: FakeMailState) => A) => {
    const state = store.load();
    const result = change(state);
    store.save(state);
    return result;
  };
  const next = (state: FakeMailState, prefix: string) => `${prefix}${++state.seq}`;
  const accountOf = (state: FakeMailState, address: string) =>
    state.accounts.find((one) => lower(one.address) === lower(address));
  const owns = (account: FakeMailAccount, address: string) =>
    [account.address, ...account.aliases].some((own) => lower(own) === plain(address));

  const addAccount = (
    account: Omit<FakeMailAccount, "expired" | "aliases"> & {
      readonly aliases?: ReadonlyArray<string>;
    },
  ) =>
    edit((state) => {
      if (accountOf(state, account.address) === undefined)
        state.accounts.push({ aliases: [], ...account, expired: false });
    });

  /** The owner approves at the "vendor": the browser comes back with a code for this account. */
  const approve = (authorizationUrl: string, address: string) =>
    edit((state) => {
      const url = new URL(authorizationUrl);
      const code = next(state, "fake-code-");
      state.codes[code] = { address, challenge: url.searchParams.get("code_challenge") ?? "" };
      state.granted[lower(address)] = url.searchParams.get("scope") ?? "";
      const back = new URL(url.searchParams.get("redirect_uri")!);
      back.searchParams.set("code", code);
      back.searchParams.set("state", url.searchParams.get("state")!);
      return back.toString();
    });

  /** A sign-in that stops working, as a revoked or expired grant does, and its way back. */
  const setExpired = (address: string, expired: boolean) =>
    edit((state) => {
      const index = state.accounts.findIndex((one) => lower(one.address) === lower(address));
      if (index >= 0) state.accounts[index] = { ...state.accounts[index]!, expired };
    });

  /** A mail service that answers but won't send for now, as during an outage. */
  const down = new Set<string>();
  const setDown = (address: string, isDown: boolean) =>
    isDown ? void down.add(lower(address)) : void down.delete(lower(address));
  /** Every call for the account answers this HTTP status, as a refusal or a throttle does. */
  const failWith = (address: string, status: number | null) =>
    edit((state) => {
      const key = lower(address);
      if (status === null) delete state.failing[key];
      else state.failing[key] = status;
    });
  const outage = (state: FakeMailState, account: FakeMailAccount, request: Request) => {
    const status = state.failing[lower(account.address)];
    if (status === 429)
      return new Response(JSON.stringify({ error: { code: status } }), {
        status,
        headers: { "content-type": "application/json", "retry-after": "30" },
      });
    if (status !== undefined) return json({ error: { code: status } }, status);
    return request.method === "POST" && down.has(lower(account.address))
      ? json({ error: { code: 503, message: "The service is unavailable." } }, 503)
      : undefined;
  };

  /** Adds or changes an event on an account's calendar; deleting keeps it, as a tombstone. */
  const putEvent = (event: Omit<FakeMailEvent, "rev" | "state"> & Partial<FakeMailEvent>) =>
    edit((state) => {
      const at = state.calendar.findIndex((one) => one.id === event.id);
      const next: FakeMailEvent = { state: "confirmed", ...event, rev: ++state.seq };
      if (at >= 0) state.calendar[at] = next;
      else state.calendar.push(next);
    });

  /** Mail arriving at `to`, one of an account's addresses, in a new thread or an existing one. */
  const deliver = (input: {
    readonly to: string;
    readonly from: string;
    readonly subject: string;
    readonly body: string;
    readonly cc?: ReadonlyArray<string>;
    readonly threadId?: string;
    readonly at: number;
    readonly files?: ReadonlyArray<FakeMailFile>;
    readonly headers?: Readonly<Record<string, string>>;
    readonly dateHeader?: string;
    readonly labels?: ReadonlyArray<string>;
    /** The Message-ID header, as the sender's server wrote it. */
    readonly messageId?: string;
    readonly authResults?: ReadonlyArray<string>;
  }) =>
    edit((state) => {
      const account = state.accounts.find((one) => owns(one, input.to));
      if (account === undefined) throw new Error(`No fake account receives ${input.to}.`);
      const earlier = state.messages.filter(
        (one) => one.account === account.address && one.threadId === input.threadId,
      );
      const last = earlier.at(-1);
      const id = next(state, "fm");
      const message: FakeMailMessage = {
        id,
        threadId: input.threadId ?? next(state, "ft"),
        account: account.address,
        from: input.from,
        to: [input.to],
        cc: input.cc ?? [],
        subject: input.subject,
        at: input.at,
        messageId:
          input.messageId ?? `<${id}@${plain(input.from).split("@")[1] ?? "invented.example"}>`,
        inReplyTo: last?.messageId ?? null,
        references: last === undefined ? null : [last.references, last.messageId].join(" ").trim(),
        ...(input.authResults === undefined ? {} : { authResults: input.authResults }),
        body: input.body,
        attachments: (input.files ?? []).map((file) => file.name),
        files: input.files ?? [],
        unread: true,
        sent: false,
        ...(input.headers === undefined ? {} : { headers: input.headers }),
        ...(input.dateHeader === undefined ? {} : { dateHeader: input.dateHeader }),
        ...(input.labels === undefined ? {} : { labels: input.labels }),
      };
      const stored = { ...message, revs: [++state.seq] };
      state.messages.push(stored);
      return stored;
    });

  /** A message put back into the Inbox (or labelled Inbox again): its record comes again. */
  const relabel = (messageId: string) =>
    edit((state) => {
      const at = state.messages.findIndex((one) => one.id === messageId);
      if (at < 0) throw new Error(`No fake message ${messageId}.`);
      const one = state.messages[at]!;
      state.messages[at] = { ...one, revs: [...(one.revs ?? []), ++state.seq] };
    });
  /** The vendor forgets every change position up to now, as an expired history id or delta. */
  const forgotten = new Map<string, number>();
  const forgetPositions = (address: string) =>
    edit((state) => void forgotten.set(lower(address), state.seq++));
  /** Reads of one message answer this HTTP status, as an unreadable message does. */
  const unreadable = new Map<string, number>();
  const failRead = (messageId: string, status: number | null) =>
    status === null ? void unreadable.delete(messageId) : void unreadable.set(messageId, status);
  const revsOf = (message: FakeMailMessage) => message.revs ?? [];
  const headersOf = (message: FakeMailMessage) =>
    Object.entries(message.headers ?? {}).map(([name, value]) => ({ name, value }));

  const sent = () => store.load().messages.filter((one) => one.sent);
  /** A mail the account sent outside Avalon Flow, as a person sending from their own mail app. */
  const sentElsewhere = (
    address: string,
    mail: { readonly to: string; readonly subject: string },
  ) =>
    edit((state) =>
      record(
        state,
        accountOf(state, address)!,
        `To: ${mail.to}\r\nSubject: ${mail.subject}\r\nContent-Type: text/plain\r\n\r\nSent by hand.\r\n`,
        null,
      ),
    );

  const record = (
    state: FakeMailState,
    account: FakeMailAccount,
    raw: string,
    threadId: string | null,
  ) => {
    const mail = parseMime(raw);
    const id = next(state, "fs");
    const message: FakeMailMessage = {
      id,
      threadId: threadId ?? next(state, "ft"),
      account: account.address,
      from: mail.from ?? account.address,
      to: mail.to,
      cc: mail.cc,
      subject: mail.subject,
      // Sent now, and after anything already in the box so threads keep their order.
      at: Math.max(now(), ...state.messages.map((one) => one.at + 1)),
      messageId: `<${id}@${account.address.split("@")[1]}>`,
      inReplyTo: mail.inReplyTo,
      references: mail.references,
      body: mail.text,
      attachments: mail.files.map((file) => file.name),
      files: mail.files,
      unread: false,
      sent: true,
    };
    state.messages.push(message);
    return message;
  };

  const token = async (request: Request) => {
    const form = new URLSearchParams(await request.text());
    return edit((state) => {
      if (form.get("grant_type") === "authorization_code") {
        const issued = state.codes[form.get("code") ?? ""];
        delete state.codes[form.get("code") ?? ""];
        const verifier = form.get("code_verifier") ?? "";
        const challenge = NodeCrypto.createHash("sha256").update(verifier).digest("base64url");
        if (issued === undefined || challenge !== issued.challenge)
          return json({ error: "invalid_grant" }, 400);
        return tokens(state, issued.address);
      }
      const address = /^fake-rt\.(.+)$/.exec(form.get("refresh_token") ?? "")?.[1];
      const account = address === undefined ? undefined : accountOf(state, address);
      if (account === undefined || account.expired) return json({ error: "invalid_grant" }, 400);
      return tokens(state, account.address);
    });
  };
  const tokens = (state: FakeMailState, address: string) =>
    json({
      access_token: `fake-at.${next(state, "")}.${address}`,
      refresh_token: `fake-rt.${address}`,
      expires_in: 3600,
      scope: state.granted[lower(address)] ?? "",
    });
  const bearer = (state: FakeMailState, request: Request) => {
    const address = /^Bearer fake-at\.\d+\.(.+)$/.exec(
      request.headers.get("authorization") ?? "",
    )?.[1];
    const account = address === undefined ? undefined : accountOf(state, address);
    return account === undefined || account.expired ? undefined : account;
  };
  const inbox = (state: FakeMailState, account: FakeMailAccount) =>
    state.messages.filter((one) => one.account === account.address);
  /** Gmail's search as far as a model's queries need it: phrases, OR, -term, (groups), fields. */
  const term = (message: FakeMailMessage, word: string): boolean => {
    if (word.startsWith("-") && word.length > 1) return !term(message, word.slice(1));
    if (word.startsWith("(") && word.endsWith(")")) return matches(message, word.slice(1, -1));
    const field = /^([a-z]+):(.+)$/i.exec(word);
    const value = lower((field?.[2] ?? word).replace(/^"|"$/g, ""));
    const names = lower((message.files ?? []).map((file) => file.name).join(" "));
    switch (field === null ? "" : lower(field[1]!)) {
      case "from":
        return lower(message.from).includes(value);
      case "to":
        return lower([...message.to, ...message.cc].join(" ")).includes(value);
      case "cc":
        return lower(message.cc.join(" ")).includes(value);
      case "subject":
        return lower(message.subject).includes(value);
      case "filename":
        return names.includes(value);
      case "has":
        return value === "attachment" ? (message.files ?? []).length > 0 : true;
      default:
        return lower(
          `${message.subject} ${message.body} ${message.from} ${message.to.join(" ")} ${names}`,
        ).includes(lower(word.replace(/^"|"$/g, "")));
    }
  };
  const matches = (message: FakeMailMessage, words: string): boolean => {
    const tokens = (words.match(/-?(?:[a-z]+:)?(?:"[^"]*"|\([^)]*\)|\S+)/gi) ?? []).filter(
      (word) =>
        !/^(?:(?:in|after|before|newer_than|older_than|label|is|category):|received[<>]=?)/i.test(
          word,
        ) && !/^\{|\}$/.test(word),
    );
    const clauses: Array<Array<string>> = [];
    tokens.forEach((word, index) => {
      if (word === "OR") return;
      if (index > 0 && tokens[index - 1] === "OR" && clauses.length > 0) clauses.at(-1)!.push(word);
      else clauses.push([word]);
    });
    return clauses.every((any) => any.some((word) => term(message, word)));
  };
  /** `after:`/`before:` as epoch seconds or a date (2025/04/01), and `newer_than:`/`older_than:`. */
  const bound = (query: string, which: "after" | "before") => {
    const date = new RegExp(`${which}:(\\d{4})[/-](\\d{1,2})[/-](\\d{1,2})`).exec(query);
    if (date !== null) return Date.UTC(+date[1]!, +date[2]! - 1, +date[3]!) / 1000;
    const seconds = new RegExp(`${which}:(\\d+)(?![/\\d-])`).exec(query)?.[1];
    if (seconds !== undefined) return Number(seconds);
    const age = new RegExp(`${which === "after" ? "newer" : "older"}_than:(\\d+)([dmy])`).exec(
      query,
    );
    if (age === null) return undefined;
    const days = Number(age[1]) * ({ d: 1, m: 30, y: 365 } as const)[age[2] as "d" | "m" | "y"];
    return Math.floor(now() / 1000) - days * 86_400;
  };

  const authHeaders = (message: FakeMailMessage) =>
    (message.authResults ?? []).map((value) => ({ name: "Authentication-Results", value }));
  const gmailMessage = (message: FakeMailMessage) => ({
    id: message.id,
    threadId: message.threadId,
    internalDate: String(message.at),
    labelIds: [
      ...(message.sent ? ["SENT"] : ["INBOX", ...(message.unread ? ["UNREAD"] : [])]),
      ...(message.labels ?? []),
    ],
    snippet: capText(message.body, 100),
    payload: {
      mimeType: (message.files ?? []).length === 0 ? "text/plain" : "multipart/mixed",
      headers: [
        { name: "From", value: message.from },
        { name: "To", value: message.to.join(", ") },
        ...(message.cc.length === 0 ? [] : [{ name: "Cc", value: message.cc.join(", ") }]),
        ...(message.sent ? [] : [{ name: "Delivered-To", value: message.account }]),
        { name: "Subject", value: message.subject },
        { name: "Date", value: message.dateHeader ?? rfc2822(message.at) },
        { name: "Message-ID", value: message.messageId },
        ...(message.references === null ? [] : [{ name: "References", value: message.references }]),
        ...authHeaders(message),
        ...headersOf(message),
      ],
      ...((message.files ?? []).length === 0
        ? { body: { data: Buffer.from(message.body).toString("base64url") } }
        : {
            body: { size: 0 },
            parts: [
              {
                partId: "0",
                mimeType: "text/plain",
                filename: "",
                body: { data: Buffer.from(message.body).toString("base64url") },
              },
              ...(message.files ?? []).map((file, index) =>
                file.forwarded === undefined
                  ? {
                      partId: String(index + 1),
                      mimeType: file.mimeType,
                      filename: file.name,
                      ...(file.inline === true
                        ? {
                            headers: [
                              {
                                name: "Content-Disposition",
                                value: `inline; filename="${file.name}"`,
                              },
                              { name: "Content-ID", value: `<${message.id}-a${index}@fake>` },
                            ],
                          }
                        : {}),
                      body: { attachmentId: `${message.id}-a${index}`, size: sizeOf(file) },
                    }
                  : {
                      partId: String(index + 1),
                      mimeType: "message/rfc822",
                      filename: file.name,
                      body: { size: 0 },
                      parts: [
                        {
                          partId: `${index + 1}.0`,
                          mimeType: "multipart/mixed",
                          filename: "",
                          headers: [
                            { name: "From", value: file.forwarded.from },
                            { name: "Subject", value: file.forwarded.subject },
                            { name: "Date", value: rfc2822(message.at) },
                          ],
                          parts: [
                            {
                              partId: `${index + 1}.0.0`,
                              mimeType: "text/plain",
                              filename: "",
                              body: {
                                data: Buffer.from(file.forwarded.body).toString("base64url"),
                              },
                            },
                            ...file.forwarded.files.map((inner, at) => ({
                              partId: `${index + 1}.0.${at + 1}`,
                              mimeType: inner.mimeType,
                              filename: inner.name,
                              body: {
                                attachmentId: `${message.id}-a${index}-${at}`,
                                size: sizeOf(inner),
                              },
                            })),
                          ],
                        },
                      ],
                    },
              ),
            ],
          }),
    },
  });

  type Occurrence = {
    readonly event: FakeMailEvent;
    readonly id: string;
    readonly start: number;
    readonly end: number;
    readonly kind: "single" | "master" | "instance";
  };
  /** An account's events, each series as its master or as one item per week. */
  const occurrences = (state: FakeMailState, account: FakeMailAccount, expand: boolean) =>
    state.calendar
      .filter((event) => event.account === account.address)
      .flatMap((event): ReadonlyArray<Occurrence> =>
        event.repeats === undefined
          ? [{ event, id: event.id, start: event.start, end: event.end, kind: "single" }]
          : expand
            ? Array.from({ length: event.repeats }, (_, week) => ({
                event,
                id: `${event.id}_${week}`,
                start: event.start + week * WEEK_MS,
                end: event.end + week * WEEK_MS,
                kind: "instance" as const,
              })).filter(({ id }) => !event.deletedOccurrences?.includes(id))
            : [{ event, id: event.id, start: event.start, end: event.end, kind: "master" }],
      );
  const eventRevision = (item: Occurrence) => `"${item.event.rev}"`;
  const eventById = (state: FakeMailState, account: FakeMailAccount, id: string) =>
    occurrences(state, account, true).find((item) => item.id === id) ??
    occurrences(state, account, false).find((item) => item.id === id);
  const deleteEvent = (state: FakeMailState, item: Occurrence, request: Request) => {
    if (request.headers.get("if-match") !== eventRevision(item)) return json({}, 412);
    const at = state.calendar.indexOf(item.event);
    state.calendar[at] =
      item.kind === "instance"
        ? {
            ...item.event,
            deletedOccurrences: [...(item.event.deletedOccurrences ?? []), item.id],
            rev: ++state.seq,
          }
        : { ...item.event, state: "deleted", rev: ++state.seq };
    return new Response(null, { status: 204 });
  };
  const googleTime = (item: Occurrence, at: number) => ({
    ...(item.event.allDay ? { date: iso(at).split("T")[0] } : { dateTime: iso(at) }),
    timeZone: item.event.zone,
  });
  const guestsOf = (item: Occurrence) =>
    (item.kind === "instance" ? item.event.occurrenceGuests?.[item.id] : undefined) ??
    item.event.guests ??
    [];
  const googleEvent = (item: Occurrence) => {
    const organizer = item.event.organizer ?? item.event.account;
    return {
      kind: "calendar#event",
      etag: eventRevision(item),
      id: item.id,
      status: item.event.state === "confirmed" ? "confirmed" : "cancelled",
      summary: item.event.title,
      start: googleTime(item, item.start),
      end: googleTime(item, item.end),
      htmlLink: item.event.link,
      description: item.event.notes,
      location: item.event.location,
      updated: iso(item.event.updated),
      organizer: { email: organizer, self: lower(organizer) === lower(item.event.account) },
      attendees: guestsOf(item).map((email) => ({
        email,
        ...(item.event.responses?.[lower(email)]
          ? { responseStatus: item.event.responses[lower(email)] }
          : {}),
      })),
      ...(item.kind === "instance"
        ? { recurringEventId: item.event.id, originalStartTime: { dateTime: iso(item.start) } }
        : item.kind === "master"
          ? {
              recurrence: [
                item.event.noEnd
                  ? "RRULE:FREQ=WEEKLY"
                  : `RRULE:FREQ=WEEKLY;COUNT=${item.event.repeats}`,
              ],
            }
          : {}),
    };
  };
  const graphTime = (ms: number) => ({
    dateTime: iso(ms).replace(/\.\d+Z$/, ".0000000"),
    timeZone: "UTC",
  });
  const graphEvent = (item: Occurrence) => {
    const organizer = item.event.organizer ?? item.event.account;
    return {
      "@odata.type": "#microsoft.graph.event",
      "@odata.etag": eventRevision(item),
      id: item.id,
      subject: item.event.title,
      isCancelled: item.event.state === "cancelled",
      isAllDay: item.event.allDay ?? false,
      start: {
        ...graphTime(item.start),
        timeZone: (item.event.allDay ? item.event.zone : undefined) ?? "UTC",
      },
      end: {
        ...graphTime(item.end),
        timeZone: (item.event.allDay ? item.event.zone : undefined) ?? "UTC",
      },
      originalStartTimeZone: item.event.zone,
      webLink: item.event.link,
      lastModifiedDateTime: iso(item.event.updated),
      type: { single: "singleInstance", master: "seriesMaster", instance: "occurrence" }[item.kind],
      seriesMasterId: item.kind === "instance" ? item.event.id : null,
      ...(item.kind === "master"
        ? {
            recurrence: {
              pattern: { type: "weekly", interval: 1 },
              range: item.event.noEnd
                ? { type: "noEnd", startDate: iso(item.start).split("T")[0] }
                : {
                    type: "numbered",
                    startDate: iso(item.start).split("T")[0],
                    numberOfOccurrences: item.event.repeats ?? 1,
                  },
            },
          }
        : {}),
      organizer: { emailAddress: { address: organizer } },
      isOrganizer: lower(organizer) === lower(item.event.account),
      attendees: guestsOf(item).map((address) => ({
        emailAddress: { address },
        ...(item.event.responses?.[lower(address)]
          ? { status: { response: item.event.responses[lower(address)] } }
          : {}),
      })),
      location: { displayName: item.event.location ?? "" },
      bodyPreview: item.event.notes ?? "",
      body: { contentType: "html", content: item.event.notes ?? "" },
    };
  };

  const gmail = async (request: Request, url: URL) => {
    const upload = url.pathname.startsWith("/upload/");
    const uploaded = upload ? new Uint8Array(await request.arrayBuffer()) : undefined;
    const body =
      !upload && (request.method === "POST" || request.method === "PATCH")
        ? await request.json()
        : undefined;
    return edit((state) => {
      const account = bearer(state, request);
      if (account === undefined) return json({ error: { code: 401 } }, 401);
      const unavailable = outage(state, account, request);
      if (unavailable !== undefined) return unavailable;
      const path = url.pathname;
      const mine = inbox(state, account);
      if (path === `${GMAIL}/profile`)
        return json({ emailAddress: account.address, historyId: String(state.seq) });
      if (path === `${GMAIL}/history`) {
        const start = Number(url.searchParams.get("startHistoryId") ?? Number.NaN);
        if (!Number.isSafeInteger(start) || start <= (forgotten.get(lower(account.address)) ?? -1))
          return json({ error: { code: 404 } }, 404);
        const records = mine
          .filter((one) => !one.sent)
          .flatMap((one) =>
            revsOf(one)
              .map((rev, index) => ({ one, rev, first: index === 0 }))
              .filter(({ rev }) => rev > start),
          )
          .toSorted((a, b) => a.rev - b.rev)
          .map(({ one, rev, first }) => {
            const message = { id: one.id, threadId: one.threadId, labelIds: ["INBOX"] };
            return first
              ? { id: String(rev), messagesAdded: [{ message }] }
              : { id: String(rev), labelsAdded: [{ message, labelIds: ["INBOX"] }] };
          });
        const page = pageOf(
          records,
          url.searchParams.get("maxResults"),
          url.searchParams.get("pageToken"),
        );
        return json({
          historyId: String(state.seq),
          ...(page.items.length === 0 ? {} : { history: page.items }),
          ...(page.next === undefined ? {} : { nextPageToken: page.next }),
        });
      }
      const attachment = /^\/gmail\/v1\/users\/me\/messages\/([^/]+)\/attachments\/([^/]+)$/.exec(
        path,
      );
      if (attachment !== null) {
        const message = mine.find((one) => one.id === decodeURIComponent(attachment[1]!));
        const id = decodeURIComponent(attachment[2]!);
        const file = message?.files
          ?.flatMap((one, index) => [
            [`${message.id}-a${index}`, one] as const,
            ...(one.forwarded?.files ?? []).map(
              (inner, at) => [`${message.id}-a${index}-${at}`, inner] as const,
            ),
          ])
          .find(([key]) => key === id)?.[1];
        return file === undefined
          ? json({ error: { code: 404 } }, 404)
          : json({
              size: sizeOf(file),
              data: Buffer.from(file.data, "base64").toString("base64url"),
            });
      }
      if (path === `${GMAIL}/messages` && request.method === "GET") {
        const after = Number(/after:(\d+)/.exec(url.searchParams.get("q") ?? "")?.[1] ?? 0);
        const sentOnly = url.searchParams.get("labelIds") === "SENT";
        const found = mine
          .filter((one) => (!sentOnly || one.sent) && one.at > after * 1000)
          .toSorted((a, b) => b.at - a.at);
        const page = pageOf(
          found,
          url.searchParams.get("maxResults"),
          url.searchParams.get("pageToken"),
        );
        return json({
          resultSizeEstimate: found.length,
          messages: page.items.map(({ id, threadId }) => ({ id, threadId })),
          ...(page.next === undefined ? {} : { nextPageToken: page.next }),
        });
      }
      const single = /^\/gmail\/v1\/users\/me\/messages\/([^/]+)$/.exec(path)?.[1];
      if (single !== undefined && request.method === "GET") {
        const one = mine.find((message) => message.id === decodeURIComponent(single));
        if (one === undefined) return json({ error: { code: 404 } }, 404);
        const failed = unreadable.get(one.id);
        if (failed !== undefined) return json({ error: { code: failed } }, failed);
        const full = gmailMessage(one);
        if (url.searchParams.get("format") === "full") {
          const fields = url.searchParams.get("fields");
          if (fields === null || !fields.startsWith("payload(filename,mimeType")) return json(full);
          return json({
            payload: {
              mimeType: full.payload.mimeType,
              parts:
                "parts" in full.payload
                  ? full.payload.parts.map(({ filename, mimeType }) => ({ filename, mimeType }))
                  : undefined,
            },
          });
        }
        const asked = new Set(url.searchParams.getAll("metadataHeaders").map(lower));
        const headers = [
          ...full.payload.headers,
          {
            name: "Content-Type",
            value:
              (one.files ?? []).length === 0
                ? "text/plain"
                : (one.files ?? []).every((file) => file.inline === true)
                  ? "multipart/related; boundary=x"
                  : "multipart/mixed; boundary=x",
          },
        ].filter((header) => asked.size === 0 || asked.has(lower(header.name)));
        if (url.searchParams.get("fields") === "internalDate,payload(headers)")
          return json({
            internalDate: String(one.at),
            payload: {
              headers: headers.map((header) =>
                header.name === "Subject" && /[^\x20-\x7e]/.test(header.value)
                  ? { ...header, value: encodedWords(header.value) }
                  : header,
              ),
            },
          });
        return json({
          id: one.id,
          threadId: one.threadId,
          labelIds: full.labelIds,
          snippet: full.snippet,
          internalDate: String(one.at),
          payload: { mimeType: full.payload.mimeType, headers },
        });
      }
      if (path === `${GMAIL}/settings/sendAs`)
        return json({
          sendAs: [
            {
              sendAsEmail: account.address,
              displayName: account.name,
              isPrimary: true,
              isDefault: true,
            },
            ...account.aliases.map((alias) => ({
              sendAsEmail: alias,
              displayName: account.name,
              verificationStatus: "accepted",
            })),
          ],
        });
      if (path === `${GMAIL}/threads`) {
        const q = url.searchParams.get("q") ?? "";
        const afterMs = (bound(q, "after") ?? 0) * 1000;
        const beforeMs = (bound(q, "before") ?? Infinity) * 1000;
        const inboxOnly = url.searchParams.get("labelIds") === "INBOX" || q.includes("in:inbox");
        const found = mine.filter(
          (one) =>
            (!inboxOnly || !one.sent) && one.at >= afterMs && one.at < beforeMs && matches(one, q),
        );
        const ids = [...new Set(found.toSorted((a, b) => b.at - a.at).map((one) => one.threadId))];
        const page = pageOf(
          ids,
          url.searchParams.get("maxResults"),
          url.searchParams.get("pageToken"),
        );
        return json({
          threads: page.items.map((id) => ({ id })),
          ...(page.next === undefined ? {} : { nextPageToken: page.next }),
        });
      }
      const thread = /^\/gmail\/v1\/users\/me\/threads\/([^/]+)$/.exec(path)?.[1];
      if (thread !== undefined) {
        const messages = mine.filter((one) => one.threadId === decodeURIComponent(thread));
        if (messages.length === 0) return json({ error: { code: 404 } }, 404);
        return json({ id: messages[0]!.threadId, messages: messages.map(gmailMessage) });
      }
      if (path === `/upload${GMAIL}/messages/send` && request.method === "POST") {
        // A multipart send: its thread as JSON first, then the message as it goes.
        if (url.searchParams.get("uploadType") !== "multipart" || uploaded === undefined)
          return json({ error: { code: 400 } }, 400);
        if (uploaded.byteLength > GMAIL_UPLOAD)
          return json({ error: { code: 413, message: "Request too large" } }, 413);
        const boundary = /boundary=([^;]+)/.exec(request.headers.get("content-type") ?? "")?.[1];
        const parts = Buffer.from(uploaded)
          .toString("utf8")
          .split(`--${boundary}`)
          .slice(1, -1)
          .map((part) => split(part.replace(/^\r\n/, "")));
        const [meta, mail] = parts;
        if (boundary === undefined || meta === undefined || mail === undefined)
          return json({ error: { code: 400 } }, 400);
        const { threadId } = JSON.parse(meta.body) as { threadId?: string };
        const message = record(state, account, mail.body.replace(/\r\n$/, ""), threadId ?? null);
        return json({ id: message.id, threadId: message.threadId });
      }
      if (path === `${GMAIL}/messages/send` && request.method === "POST") {
        const { raw, threadId } = body as { raw: string; threadId?: string };
        const message = record(
          state,
          account,
          Buffer.from(raw, "base64url").toString("utf8"),
          threadId ?? null,
        );
        return json({ id: message.id, threadId: message.threadId });
      }
      const instancesPath = /^\/calendar\/v3\/calendars\/[^/]+\/events\/([^/]+)\/instances$/.exec(
        path,
      );
      if (instancesPath !== null && request.method === "GET") {
        const masterId = decodeURIComponent(instancesPath[1]!);
        const master = state.calendar.find(
          (event) =>
            event.account === account.address && event.id === masterId && event.state !== "deleted",
        );
        if (master === undefined) return json({ error: { code: 404 } }, 404);
        const params = url.searchParams;
        const items = occurrences(state, account, true).filter(
          (item) =>
            item.event.id === masterId &&
            (params.get("showDeleted") === "true" || item.event.state === "confirmed"),
        );
        const page = pageOf(items, params.get("maxResults"), params.get("pageToken"));
        return json({
          items: page.items.map(googleEvent),
          ...(page.next === undefined ? {} : { nextPageToken: page.next }),
        });
      }
      const eventPath = /^\/calendar\/v3\/calendars\/[^/]+\/events(?:\/([^/]+))?$/.exec(path);
      if (eventPath !== null && request.method === "GET") {
        const params = url.searchParams;
        const singles = params.get("singleEvents") === "true";
        const items = occurrences(state, account, singles).filter(
          ({ event, start, end }) =>
            (params.get("showDeleted") === "true" || event.state === "confirmed") &&
            event.updated >= Date.parse(params.get("updatedMin") ?? "1970-01-01T00:00:00Z") &&
            end > Date.parse(params.get("timeMin") ?? "1970-01-01T00:00:00Z") &&
            start < Date.parse(params.get("timeMax") ?? "9999-01-01T00:00:00Z") &&
            lower(event.title).includes(lower(params.get("q") ?? "")),
        );
        if (eventPath[1] === undefined) {
          const page = pageOf(
            params.get("orderBy") === "updated"
              ? items.toSorted((a, b) => a.event.updated - b.event.updated)
              : params.get("orderBy") === "startTime"
                ? items.toSorted((a, b) => a.start - b.start)
                : items,
            params.get("maxResults"),
            params.get("pageToken"),
          );
          return json({
            items: page.items.map(googleEvent),
            ...(page.next === undefined ? {} : { nextPageToken: page.next }),
          });
        }
        const one = eventById(state, account, decodeURIComponent(eventPath[1]));
        return one === undefined ? json({ error: { code: 404 } }, 404) : json(googleEvent(one));
      }
      if (eventPath?.[1] !== undefined && request.method === "DELETE") {
        const one = eventById(state, account, decodeURIComponent(eventPath[1]));
        return one === undefined
          ? json({ error: { code: 404 } }, 404)
          : deleteEvent(state, one, request);
      }
      if (eventPath?.[1] !== undefined && request.method === "PATCH") {
        const targetId = decodeURIComponent(eventPath[1]);
        const one = eventById(state, account, targetId);
        if (one !== undefined) {
          const ifMatch = request.headers.get("if-match");
          if (ifMatch !== null && ifMatch !== eventRevision(one)) return json({}, 412);
          const patch = body as
            | {
                readonly summary?: string;
                readonly attendees?: ReadonlyArray<{
                  readonly email?: string;
                  readonly responseStatus?: string;
                }>;
              }
            | undefined;
          const at = state.calendar.indexOf(one.event);
          if (patch?.summary === undefined && Array.isArray(patch?.attendees)) {
            const responses: Record<string, string> = { ...one.event.responses };
            for (const guest of patch.attendees) {
              if (typeof guest.email === "string" && typeof guest.responseStatus === "string") {
                responses[lower(guest.email)] = guest.responseStatus;
              }
            }
            state.calendar[at] = { ...one.event, responses, rev: ++state.seq };
          } else if (patch?.summary !== undefined) {
            state.calendar[at] = {
              ...one.event,
              title: patch.summary,
              ...(Array.isArray(patch.attendees)
                ? {
                    guests: patch.attendees.flatMap((guest) =>
                      typeof guest.email === "string" ? [guest.email] : [],
                    ),
                  }
                : {}),
              rev: ++state.seq,
            };
          }
          state.events.push({ account: account.address, id: targetId, json: body });
          return json({ id: targetId });
        }
      }
      if (eventPath !== null) {
        const id = next(state, "fev");
        state.events.push({ account: account.address, id, json: body });
        return json({ id });
      }
      return json({ error: { code: 404 } }, 404);
    });
  };

  const who = (address: string) => ({
    emailAddress: {
      address: plain(address),
      ...(nameIn(address) ? { name: nameIn(address) } : {}),
    },
  });
  const graphMessage = (message: FakeMailMessage) => ({
    id: message.id,
    conversationId: message.threadId,
    webLink: `https://outlook.office.com/mail/inbox/id/${message.id}`,
    subject: message.subject,
    from: who(message.from),
    toRecipients: message.to.map(who),
    ccRecipients: message.cc.map(who),
    receivedDateTime: iso(message.at),
    isRead: !message.unread,
    bodyPreview: capText(message.body, 100),
    internetMessageId: message.messageId,
    // Graph leaves inline files out of hasAttachments; its HTML body shows them as cid: links.
    hasAttachments: (message.files ?? []).some((file) => file.inline !== true),
    body: (message.files ?? []).some((file) => file.inline === true)
      ? {
          contentType: "html",
          content: `<p>${message.body.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</p>${(
            message.files ?? []
          )
            .filter((file) => file.inline === true)
            .map((file) => `<img src="cid:${encodeURIComponent(file.name)}">`)
            .join("")}`,
        }
      : { contentType: "text", content: message.body },
    internetMessageHeaders: [
      ...headersOf(message),
      ...authHeaders(message),
      ...(message.references === null ? [] : [{ name: "References", value: message.references }]),
    ],
  });
  const odata = (filter: string, field: string) =>
    new RegExp(`${field} (?:eq|ge) '?((?:[^']|'')*)'?`).exec(filter)?.[1]?.replaceAll("''", "'");

  const graph = async (request: Request, url: URL) => {
    const text =
      request.method === "POST" || request.method === "PATCH" ? await request.text() : "";
    return edit((state) => {
      const account = bearer(state, request);
      if (account === undefined)
        return json({ error: { code: "InvalidAuthenticationToken" } }, 401);
      const unavailable = outage(state, account, request);
      if (unavailable !== undefined) return unavailable;
      const path = url.pathname;
      const mine = inbox(state, account).toSorted((a, b) => b.at - a.at);
      const filter = url.searchParams.get("$filter") ?? "";
      if (path === GRAPH)
        return json({
          displayName: account.name,
          mail: account.address,
          proxyAddresses: [
            `SMTP:${account.address}`,
            ...account.aliases.map((alias) => `smtp:${alias}`),
          ],
        });
      if (path === `${GRAPH}/mailFolders/sentitems/messages` && request.method === "GET") {
        const since = odata(filter, "sentDateTime");
        const found = mine
          .filter((one) => one.sent && (since === undefined || iso(one.at) >= since))
          .toSorted((a, b) => b.at - a.at);
        const page = pageOf(found, url.searchParams.get("$top"), url.searchParams.get("$skip"));
        const nextLink = new URL(url);
        nextLink.searchParams.set("$skip", page.next ?? "");
        return json({
          value: page.items.map((one) => ({
            subject: one.subject,
            toRecipients: one.to.map(who),
            ccRecipients: one.cc.map(who),
            sentDateTime: iso(one.at),
          })),
          ...(page.next === undefined ? {} : { "@odata.nextLink": nextLink.href }),
        });
      }
      if (path === `${GRAPH}/mailFolders/inbox/messages`) {
        const since = odata(filter, "receivedDateTime");
        const found = mine.filter(
          (one) => !one.sent && (since === undefined || iso(one.at) >= since),
        );
        const page = pageOf(
          url.searchParams.get("$orderby")?.endsWith(" asc") ? found.toReversed() : found,
          url.searchParams.get("$top"),
          url.searchParams.get("$skip"),
        );
        const nextLink = new URL(url);
        nextLink.searchParams.set("$skip", page.next ?? "");
        return json({
          value: page.items.map(graphMessage),
          ...(page.next === undefined ? {} : { "@odata.nextLink": nextLink.href }),
        });
      }
      if (path === `${GRAPH}/messages` && request.method === "GET") {
        const conversation = odata(filter, "conversationId");
        const internet = odata(filter, "internetMessageId");
        const search = url.searchParams.get("$search")?.replace(/^"|"$/g, "");
        if (search !== undefined) {
          const geToken = /\breceived>=([^\s]+)/i.exec(search)?.[1];
          const gtToken = /\breceived>([^=\s][^\s]*)/i.exec(search)?.[1];
          const leToken = /\breceived<=([^\s]+)/i.exec(search)?.[1];
          const ltToken = /\breceived<([^=\s][^\s]*)/i.exec(search)?.[1];
          const geMs = geToken === undefined ? undefined : parseSearchDayMs(geToken, false);
          const gtMs = gtToken === undefined ? undefined : parseSearchDayMs(gtToken, true);
          const leMs = leToken === undefined ? undefined : parseSearchDayMs(leToken, true);
          const ltMs = ltToken === undefined ? undefined : parseSearchDayMs(ltToken, false);
          const found = mine
            .filter(
              (one) =>
                (geMs === undefined || one.at >= geMs) &&
                (gtMs === undefined || one.at > gtMs) &&
                (leMs === undefined || one.at <= leMs) &&
                (ltMs === undefined || one.at < ltMs) &&
                matches(one, search),
            )
            .toSorted((a, b) => b.at - a.at);
          const page = pageOf(found, url.searchParams.get("$top"), url.searchParams.get("$skip"));
          const nextLink = new URL(url);
          nextLink.searchParams.set("$skip", page.next ?? "");
          return json({
            value: page.items.map(graphMessage),
            ...(page.next === undefined ? {} : { "@odata.nextLink": nextLink.href }),
          });
        }
        return json({
          value: mine
            .filter((one) =>
              conversation !== undefined
                ? one.threadId === conversation
                : internet === undefined || one.messageId === internet,
            )
            .map(graphMessage),
        });
      }
      if (path === `${GRAPH}/mailFolders/inbox/messages/delta`) {
        const token = url.searchParams.get("$deltatoken");
        const rounds = token === null ? undefined : Number(token);
        if (rounds !== undefined && rounds <= (forgotten.get(lower(account.address)) ?? -1))
          return json({ error: { code: "syncStateNotFound" } }, 410);
        const after = /receivedDateTime gt (\S+)/.exec(filter)?.[1];
        const value = mine
          .filter((one) => !one.sent)
          .filter((one) =>
            rounds === undefined
              ? after === undefined || iso(one.at) > after
              : revsOf(one).some((rev) => rev > rounds),
          )
          .map((one) => ({ id: one.id, conversationId: one.threadId }));
        return json({
          value,
          "@odata.deltaLink": `https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=${state.seq}`,
        });
      }
      const singleMessage = /^\/v1\.0\/me\/messages\/([^/]+)$/.exec(path)?.[1];
      if (singleMessage !== undefined && request.method === "GET") {
        const one = mine.find((message) => message.id === decodeURIComponent(singleMessage));
        if (one === undefined) return json({ error: { code: "ErrorItemNotFound" } }, 404);
        const failed = unreadable.get(one.id);
        if (failed !== undefined)
          return json({ error: { code: "ErrorInternalServerError" } }, failed);
        const shown = graphMessage(one);
        return json({
          ...shown,
          internetMessageHeaders: [
            ...shown.internetMessageHeaders,
            { name: "Message-ID", value: one.messageId },
          ],
        });
      }
      const attachmentsOf =
        /^\/v1\.0\/me\/messages\/([^/]+)\/attachments(?:\/([^/]+)(\/\$value)?)?$/.exec(path);
      if (attachmentsOf !== null && request.method === "GET") {
        const message = mine.find((one) => one.id === decodeURIComponent(attachmentsOf[1]!));
        const missing = () => json({ error: { code: "ErrorItemNotFound" } }, 404);
        const draft = state.drafts[decodeURIComponent(attachmentsOf[1]!)];
        // A draft's files, as Outlook counts them: a little over their bytes (its own docs show
        // a 3,483,322-byte upload listed at 3,640,066).
        if (message === undefined && draft?.account === account.address)
          return json({
            value: (draft.files ?? []).map((file, index) => ({
              "@odata.type": "#microsoft.graph.fileAttachment",
              id: `${attachmentsOf[1]}-a${index}`,
              name: file.name,
              isInline: file.inline === true,
              size: file.listedShort === true ? sizeOf(file) - 1 : sizeOf(file) + 512,
            })),
          });
        if (message === undefined) return missing();
        if (attachmentsOf[3]) {
          const file = message.files?.find(
            (_, index) => decodeURIComponent(attachmentsOf[2]!) === `${message.id}-a${index}`,
          );
          return file && !file.link && !file.forwarded
            ? new Response(Buffer.from(file.data, "base64"))
            : missing();
        }
        const select = url.searchParams.get("$select")?.split(",");
        const expand = url.searchParams.get("$expand") === "microsoft.graph.itemattachment/item";
        const graphFile = (file: FakeMailFile, id: string) => ({
          "@odata.type": "#microsoft.graph.fileAttachment",
          id,
          name: file.name,
          contentType: file.mimeType,
          isInline: file.inline === true,
          size: sizeOf(file) + OUTLOOK_LISTS_OVER,
          ...(select === undefined || select.includes("contentBytes")
            ? { contentBytes: file.data }
            : {}),
        });
        const found = (message.files ?? []).map((file, index) => {
          const id = `${message.id}-a${index}`;
          const forwarded = file.forwarded;
          if (file.link === true)
            return {
              "@odata.type": "#microsoft.graph.referenceAttachment",
              id,
              name: file.name,
              contentType: file.mimeType,
              size: 300,
              isInline: false,
            };
          if (forwarded === undefined) return graphFile(file, id);
          return {
            "@odata.type": "#microsoft.graph.itemAttachment",
            id,
            name: file.name,
            contentType: null,
            size: forwarded.body.length + forwarded.files.reduce((n, one) => n + sizeOf(one), 0),
            isInline: false,
            ...(expand
              ? {
                  item: {
                    "@odata.type": "#microsoft.graph.message",
                    id: "",
                    subject: forwarded.subject,
                    sentDateTime: new Date(message.at).toISOString(),
                    from: {
                      emailAddress: {
                        address: /<([^>]+)>/.exec(forwarded.from)?.[1] ?? forwarded.from,
                      },
                    },
                    body: { contentType: "text", content: forwarded.body },
                    attachments: forwarded.files.map((inner, at) =>
                      graphFile(inner, `${message.id}-n${index}-${at}`),
                    ),
                  },
                }
              : {}),
          };
        });
        if (attachmentsOf[2] === undefined) return json({ value: found });
        const attachment = found.find((file) => file.id === decodeURIComponent(attachmentsOf[2]!));
        return attachment === undefined ? missing() : json(attachment);
      }
      const mime = () => Buffer.from(text, "base64").toString("utf8");
      if (text.length > GRAPH_REQUEST)
        return json({ error: { code: "RequestEntityTooLarge" } }, 413);
      const draftOf = (id: string) => {
        const draft = state.drafts[decodeURIComponent(id)];
        return draft?.account === account.address ? draft : undefined;
      };
      const noDraft = () => json({ error: { code: "ErrorItemNotFound" } }, 404);
      if (path === `${GRAPH}/messages` && request.method === "POST") {
        const id = next(state, "fd");
        const threadId = next(state, "ft");
        state.drafts[id] = { account: account.address, raw: mime(), threadId };
        return json({ id, conversationId: threadId, isDraft: true }, 201);
      }
      const replyDraft = /^\/v1\.0\/me\/messages\/([^/]+)\/createReply$/.exec(path)?.[1];
      if (replyDraft !== undefined && request.method === "POST") {
        const answered = mine.find((one) => one.id === decodeURIComponent(replyDraft));
        if (answered === undefined) return noDraft();
        const id = next(state, "fd");
        // A reply draft keeps the pictures shown in the answered message's body.
        const inline = (answered.files ?? []).filter((file) => file.inline === true);
        state.drafts[id] = {
          account: account.address,
          raw: mime(),
          threadId: answered.threadId,
          ...(inline.length === 0 ? {} : { files: inline }),
        };
        return json({ id, conversationId: answered.threadId, isDraft: true }, 201);
      }
      const sessionFor = /^\/v1\.0\/me\/messages\/([^/]+)\/attachments\/createUploadSession$/.exec(
        path,
      )?.[1];
      if (sessionFor !== undefined && request.method === "POST") {
        if (draftOf(sessionFor) === undefined) return noDraft();
        const item = (JSON.parse(text) as { AttachmentItem: Record<string, unknown> })
          .AttachmentItem;
        const size = Number(item.size);
        if (size < SESSION_FROM)
          return json(
            { error: { code: "ErrorAttachmentSizeShouldNotBeLessThanMinimumSize" } },
            400,
          );
        const id = next(state, "us");
        const secret = NodeCrypto.randomBytes(16).toString("hex");
        const uploadUrl = `https://outlook.office.com/api/v2.0/Users('${account.address}')/Messages('${sessionFor}')/AttachmentSessions('${id}')?authtoken=upload-secret-${secret}`;
        handedOut.add(uploadUrl);
        sessions.set(uploadUrl, {
          draft: decodeURIComponent(sessionFor),
          name: String(item.name),
          mimeType: String(item.contentType ?? "application/octet-stream"),
          size,
          received: 0,
          chunks: [],
        });
        return json(
          {
            uploadUrl,
            expirationDateTime: new Date(now() + 15 * 60_000).toISOString(),
            nextExpectedRanges: ["0-"],
          },
          201,
        );
      }
      const attachTo = /^\/v1\.0\/me\/messages\/([^/]+)\/attachments$/.exec(path)?.[1];
      if (attachTo !== undefined && request.method === "POST") {
        const draft = draftOf(attachTo);
        if (draft === undefined) return noDraft();
        const file = JSON.parse(text) as {
          name: string;
          contentType: string;
          contentBytes: string;
        };
        if (Buffer.from(file.contentBytes, "base64").byteLength >= SESSION_FROM)
          return json({ error: { code: "ErrorAttachmentSizeTooLarge" } }, 400);
        state.drafts[decodeURIComponent(attachTo)] = {
          ...draft,
          files: [
            ...(draft.files ?? []),
            { name: file.name, mimeType: file.contentType, data: file.contentBytes },
          ],
        };
        return json({ id: next(state, "fa"), name: file.name }, 201);
      }
      const draftSent = /^\/v1\.0\/me\/messages\/([^/]+)\/send$/.exec(path)?.[1];
      if (draftSent !== undefined) {
        const draft = draftOf(draftSent);
        if (draft === undefined) return noDraft();
        delete state.drafts[decodeURIComponent(draftSent)];
        const message = record(state, account, draft.raw, draft.threadId);
        if (draft.files !== undefined && draft.files.length > 0)
          state.messages[state.messages.indexOf(message)] = {
            ...message,
            attachments: [...message.attachments, ...draft.files.map((file) => file.name)],
            files: [...(message.files ?? []), ...draft.files],
          };
        return new Response(null, { status: 202 });
      }
      const draftGone = /^\/v1\.0\/me\/messages\/([^/]+)$/.exec(path)?.[1];
      if (draftGone !== undefined && request.method === "DELETE") {
        if (draftOf(draftGone) === undefined) return noDraft();
        delete state.drafts[decodeURIComponent(draftGone)];
        return new Response(null, { status: 204 });
      }
      const replyTo = /^\/v1\.0\/me\/messages\/([^/]+)\/reply$/.exec(path)?.[1];
      if (replyTo !== undefined) {
        const answered = mine.find((one) => one.id === decodeURIComponent(replyTo));
        if (answered === undefined) return json({ error: { code: "ErrorItemNotFound" } }, 404);
        record(state, account, mime(), answered.threadId);
        return new Response(null, { status: 202 });
      }
      if (path === `${GRAPH}/calendarView/delta`) {
        const since = url.searchParams.get("$deltatoken");
        const from = Date.parse(url.searchParams.get("startDateTime") ?? "1970-01-01T00:00:00Z");
        const until = Date.parse(url.searchParams.get("endDateTime") ?? "9999-01-01T00:00:00Z");
        const rounds = since === null ? undefined : Number(since);
        const value = occurrences(state, account, true)
          .filter(({ event, start, end }) =>
            rounds === undefined
              ? event.state !== "deleted" && end > from && start < until
              : event.rev > rounds,
          )
          .map((item) =>
            item.event.state === "deleted"
              ? {
                  "@odata.type": "#microsoft.graph.event",
                  "@odata.etag": eventRevision(item),
                  id: item.id,
                  "@removed": { reason: "deleted" },
                }
              : graphEvent(item),
          );
        return json({
          "@odata.context": "https://graph.microsoft.com/v1.0/$metadata#Collection(event)",
          "@odata.deltaLink": `https://graph.microsoft.com/v1.0/me/calendarView/delta?$deltatoken=${state.seq}`,
          value,
        });
      }
      if (/\/calendarView$/.test(path)) {
        const from = Date.parse(url.searchParams.get("startDateTime") ?? "1970-01-01T00:00:00Z");
        const until = Date.parse(url.searchParams.get("endDateTime") ?? "9999-01-01T00:00:00Z");
        const items = occurrences(state, account, true).filter(
          ({ event, start, end }) => event.state !== "deleted" && end > from && start < until,
        );
        if (!url.searchParams.has("$top")) return json({ value: items.map(graphEvent) });
        const page = pageOf(items, url.searchParams.get("$top"), url.searchParams.get("$skip"));
        const next = new URL(url);
        next.searchParams.set("$skip", page.next ?? "");
        return json({
          value: page.items.map(graphEvent),
          ...(page.next === undefined ? {} : { "@odata.nextLink": next.href }),
        });
      }
      const graphInstancesId = /\/events\/([^/]+)\/instances$/.exec(path)?.[1];
      if (graphInstancesId !== undefined && request.method === "GET") {
        const masterId = decodeURIComponent(graphInstancesId);
        const master = state.calendar.find(
          (event) =>
            event.account === account.address && event.id === masterId && event.state !== "deleted",
        );
        if (master === undefined) return json({ error: { code: "ErrorItemNotFound" } }, 404);
        const from = Date.parse(url.searchParams.get("startDateTime") ?? "1970-01-01T00:00:00Z");
        const to = Date.parse(url.searchParams.get("endDateTime") ?? "9999-01-01T00:00:00Z");
        const items = occurrences(state, account, true).filter(
          (item) =>
            item.event.id === masterId &&
            item.event.state !== "deleted" &&
            item.end > from &&
            item.start < to,
        );
        const page = pageOf(items, url.searchParams.get("$top"), url.searchParams.get("$skip"));
        const next = new URL(url.href);
        next.searchParams.set("$skip", page.next ?? "");
        return json({
          value: page.items.map(graphEvent),
          ...(page.next === undefined ? {} : { "@odata.nextLink": next.href }),
        });
      }
      const graphDeclineId = /\/events\/([^/]+)\/decline$/.exec(path)?.[1];
      if (graphDeclineId !== undefined && request.method === "POST") {
        const targetId = decodeURIComponent(graphDeclineId);
        const one = eventById(state, account, targetId);
        if (one === undefined || one.event.state === "deleted")
          return json({ error: { code: "ErrorItemNotFound" } }, 404);
        const ifMatch = request.headers.get("if-match");
        if (ifMatch !== null && ifMatch !== eventRevision(one)) return json({}, 412);
        const at = state.calendar.indexOf(one.event);
        state.calendar[at] = {
          ...one.event,
          responses: { ...one.event.responses, [lower(account.address)]: "declined" },
          rev: ++state.seq,
        };
        state.events.push({
          account: account.address,
          id: targetId,
          json: text === "" ? {} : JSON.parse(text),
        });
        return new Response(null, { status: 202 });
      }
      const graphEventId = /\/events\/([^/]+)$/.exec(path)?.[1];
      if (
        graphEventId !== undefined &&
        (request.method === "GET" || request.method === "DELETE" || request.method === "PATCH")
      ) {
        const targetId = decodeURIComponent(graphEventId);
        const one = eventById(state, account, targetId);
        if (one === undefined || one.event.state === "deleted")
          return json({ error: { code: "ErrorItemNotFound" } }, 404);
        if (request.method === "PATCH") {
          const ifMatch = request.headers.get("if-match");
          if (ifMatch !== null && ifMatch !== eventRevision(one)) return json({}, 412);
          const patch = JSON.parse(text) as {
            readonly subject?: string;
            readonly attendees?: ReadonlyArray<{
              readonly emailAddress?: { readonly address?: string };
            }>;
          };
          const at = state.calendar.indexOf(one.event);
          state.calendar[at] = {
            ...one.event,
            ...(typeof patch.subject === "string" ? { title: patch.subject } : {}),
            ...(Array.isArray(patch.attendees)
              ? {
                  guests: patch.attendees.flatMap((guest) =>
                    typeof guest.emailAddress?.address === "string"
                      ? [guest.emailAddress.address]
                      : [],
                  ),
                }
              : {}),
            rev: ++state.seq,
          };
          state.events.push({ account: account.address, id: targetId, json: patch });
          return json({ id: targetId });
        }
        return request.method === "DELETE"
          ? deleteEvent(state, one, request)
          : json(graphEvent(one));
      }
      if (/\/events$/.test(path)) {
        if (request.method === "GET") {
          // A list of events holds single ones and each series' master, never its occurrences.
          const since = odata(filter, "lastModifiedDateTime");
          return json({
            value: occurrences(state, account, false)
              .filter(
                ({ event }) =>
                  event.state !== "deleted" &&
                  (since === undefined || event.updated >= Date.parse(since)),
              )
              .map(graphEvent),
          });
        }
        const id = next(state, "fev");
        state.events.push({ account: account.address, id, json: JSON.parse(text) });
        return json({ id }, 201);
      }
      return json({ error: { code: "ErrorItemNotFound" } }, 404);
    });
  };

  /** Outlook upload sessions by their URL, which carries its own sign-in, as Graph's does. */
  const sessions = new Map<
    string,
    {
      readonly draft: string;
      readonly name: string;
      readonly mimeType: string;
      readonly size: number;
      received: number;
      chunks: Array<Uint8Array>;
      expired?: true;
    }
  >();
  const troubles: Array<FakeUploadTrouble> = [];
  /** What the next upload pieces run into, one each, before the line works again. */
  const troubleUploads = (...next: ReadonlyArray<FakeUploadTrouble>) => void troubles.push(...next);
  /** The session's file on its draft, whole or as far as it got; the session then closes. */
  const finish = (url: string, attach = true, trouble?: FakeUploadTrouble) => {
    const session = sessions.get(url)!;
    sessions.delete(url);
    if (!attach) return;
    const data = Buffer.concat(session.chunks).toString("base64");
    edit((state) => {
      const draft = state.drafts[session.draft];
      if (draft !== undefined)
        state.drafts[session.draft] = {
          ...draft,
          files: [
            ...(draft.files ?? []),
            {
              name: session.name,
              mimeType: session.mimeType,
              data,
              ...(trouble === "short-size" ? { listedShort: true as const } : {}),
            },
            ...(trouble === "extra-file"
              ? [{ name: "notes.txt", mimeType: "text/plain", data: "bm90ZXM=" }]
              : []),
          ],
        };
    });
  };
  const uploadPiece = async (request: Request) => {
    const session = sessions.get(request.url);
    // The URL signs each call in: a bearer token sent along is a mistake Graph refuses.
    if (request.headers.has("authorization")) return json({ error: { code: 400 } }, 400);
    if (request.method === "GET")
      return session === undefined || session.expired === true
        ? json({ error: { code: "ErrorItemNotFound" } }, 404)
        : json({
            expirationDateTime: new Date(now() + 15 * 60_000).toISOString(),
            nextExpectedRanges: session.received < session.size ? [`${session.received}-`] : [],
          });
    if (request.method !== "PUT") return json({ error: { code: 405 } }, 405);
    const body = new Uint8Array(await request.arrayBuffer());
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(request.headers.get("content-range") ?? "");
    if (session === undefined) return json({ error: { code: "ErrorItemNotFound" } }, 404);
    const trouble = troubles.shift();
    if (trouble === "expired") session.expired = true;
    if (session.expired === true) return json({ error: { code: "ErrorItemNotFound" } }, 404);
    if (trouble === "cut") throw new TypeError("fetch failed");
    if (typeof trouble === "object")
      return new Response(JSON.stringify({ error: { code: trouble.status } }), {
        status: trouble.status,
        headers: {
          "content-type": "application/json",
          ...(trouble.retryAfter === undefined ? {} : { "retry-after": trouble.retryAfter }),
        },
      });
    if (range === null || body.byteLength > GRAPH_REQUEST)
      return json({ error: { code: "InvalidRange" } }, body.byteLength > GRAPH_REQUEST ? 413 : 400);
    const [from, to, total] = [Number(range[1]), Number(range[2]), Number(range[3])];
    if (total !== session.size || to - from + 1 !== body.byteLength)
      return json({ error: { code: "InvalidRange" } }, 400);
    // Bytes go in order, each once: a range already here, or one past a gap, is refused.
    if (from !== session.received)
      return json(
        {
          error: { code: "InvalidRange" },
          nextExpectedRanges: [`${session.received}-`],
        },
        416,
      );
    session.chunks.push(body);
    session.received = to + 1;
    const done = session.received === session.size;
    if (trouble === "done-early" || (done && trouble !== "drop-file"))
      finish(request.url, true, trouble);
    if (trouble === "drop-file" && done) finish(request.url, false);
    if (trouble === "cut-after-storing") throw new TypeError("fetch failed");
    if (trouble === "empty-202") return new Response(null, { status: 202 });
    if (trouble === "done-early" || done)
      return new Response(null, {
        status: 201,
        headers: {
          location: `https://outlook.office.com/api/v2.0/Attachments('${session.draft}')`,
          "content-length": "0",
        },
      });
    // Outlook answers a middle piece 200 with a bare offset (outlook-large-attachments);
    // OneDrive answers 202 with an open range.
    return json(
      {
        expirationDateTime: new Date(now() + 15 * 60_000).toISOString(),
        nextExpectedRanges: [
          trouble === "range-202" ? `${session.received}-` : `${session.received}`,
        ],
      },
      trouble === "range-202" ? 202 : 200,
    );
  };
  /** Every upload URL handed out, so a test can look for it where it must never be. */
  const uploadUrls = () => [...handedOut];
  const handedOut = new Set<string>();
  /** The Outlook drafts an account holds, unsent. */
  const drafts = (address: string) =>
    Object.values(store.load().drafts).filter((one) => lower(one.account) === lower(address));

  /** The vendors' hosts this fake answers for, and nothing else. */
  const answers = (url: URL) => url.protocol === "https:" && VENDOR_HOSTS.has(url.host);

  /** Answers for the vendors' hosts; anything else goes to `fallback`. */
  const handle = (fallback: typeof globalThis.fetch) =>
    Object.assign(
      (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        if (url.host === "oauth2.googleapis.com" || url.host === "login.microsoftonline.com")
          return token(request);
        if (url.host === "gmail.googleapis.com" || url.host === "www.googleapis.com")
          return gmail(request, url);
        if (url.host === "graph.microsoft.com") return graph(request, url);
        if (url.host === "outlook.office.com") return uploadPiece(request);
        return fallback(request);
      },
      { preconnect() {} },
    ) satisfies typeof globalThis.fetch;

  return {
    addAccount,
    approve,
    setExpired,
    setDown,
    failWith,
    troubleUploads,
    uploadUrls,
    drafts,
    deliver,
    relabel,
    forgetPositions,
    failRead,
    putEvent,
    sent,
    sentElsewhere,
    owns: answers,
    handle,
    load: store.load,
  };
};
export type FakeMail = ReturnType<typeof makeFakeMail>;
