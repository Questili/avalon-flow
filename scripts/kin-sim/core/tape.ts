// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- local simulator tape files.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as Schema from "effect/Schema";
import type { ResponseExitEncoded } from "effect/rpc/RpcMessage";
import { isInside, ROOT, LIVE_T3 } from "../../kin-verify/instance.ts";
import type { SimEvent, TapeEntry } from "../types.ts";

const MAX_BYTES = 256 * 1024 * 1024;
const Header = Schema.Struct({
  tape: Schema.Literal(1),
  commit: Schema.NonEmptyString,
  seed: Schema.NonEmptyString,
  recordedAt: Schema.NonEmptyString,
});
type Header = typeof Header.Type;
const parseHeader = Schema.decodeUnknownSync(Header);
const parseEntry = Schema.decodeUnknownSync(
  Schema.Struct({
    t: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    conn: Schema.NonEmptyString,
    person: Schema.optionalKey(Schema.String),
    kind: Schema.Literals(["request", "exit", "item", "open", "close"]),
    id: Schema.optionalKey(Schema.String),
    method: Schema.optionalKey(Schema.String),
    payload: Schema.optionalKey(Schema.Unknown),
  }),
);
const decodeExit = Schema.decodeUnknownSync(
  Schema.Union([
    Schema.TaggedStruct("Success", { value: Schema.Unknown }),
    Schema.TaggedStruct("Failure", {
      cause: Schema.Array(
        Schema.Union([
          Schema.TaggedStruct("Fail", { error: Schema.Unknown }),
          Schema.TaggedStruct("Die", { defect: Schema.Unknown }),
          Schema.TaggedStruct("Interrupt", {
            fiberId: Schema.optional(Schema.NullOr(Schema.Number)),
          }),
        ]),
      ),
    }),
  ]),
);

const parseExit = (value: unknown): ResponseExitEncoded["exit"] => {
  const reply = decodeExit(value);
  if (reply._tag === "Success") return reply;
  return {
    ...reply,
    cause: reply.cause.map((part) =>
      part._tag === "Interrupt" ? { ...part, fiberId: part.fiberId } : part,
    ),
  };
};

export type TapeResponse =
  | { readonly kind: "item"; readonly t: number; readonly value: unknown }
  | { readonly kind: "exit"; readonly t: number; readonly exit: ResponseExitEncoded["exit"] };

const byMethod = (person: string | undefined, method: string) => JSON.stringify([person, method]);

const safePath = (path: string, cwd: string) => {
  const resolved = NodePath.resolve(cwd, path);
  const home = NodeOS.homedir();
  const forbidden = [
    LIVE_T3,
    NodePath.join(home, ".kin", "userdata"),
    NodePath.join(home, ".local", "share", "kin-build"),
    NodePath.join(home, ".config", "kin-build"),
    NodePath.join(home, ".local", "share", "kin-rehearsal"),
  ];
  const parent = NodeFS.realpathSync(NodePath.dirname(resolved));
  const checked = NodePath.join(parent, NodePath.basename(resolved));
  if (forbidden.some((dir) => isInside(checked, dir)))
    throw new Error("Tape path is in protected user data");
  return checked;
};

export class TapeIndex {
  private readonly byMethod = new Map<
    string,
    Array<{
      readonly at: number;
      readonly payload: unknown;
      readonly responses: Array<TapeResponse>;
      used: boolean;
      ended: boolean;
    }>
  >();

  constructor(entries: ReadonlyArray<TapeEntry>) {
    type Match = NonNullable<ReturnType<TapeIndex["byMethod"]["get"]>>[number];
    const requests = new Map<string, Match>();
    let lastT = 0;
    for (const entry of entries) {
      if (entry.t < lastT) throw new Error("Tape entries must be in arrival order");
      lastT = entry.t;
      if (entry.kind === "open" || entry.kind === "close") continue;
      if (entry.id === undefined) throw new Error(`Tape ${entry.kind} entry needs a request id`);
      const key = JSON.stringify([entry.conn, entry.id]);
      if (entry.kind === "request") {
        if (entry.method === undefined) throw new Error("Tape request entry needs a method");
        const method = byMethod(entry.person, entry.method);
        const entryForReplay = {
          at: entry.t,
          payload: entry.payload,
          responses: [],
          used: false,
          ended: false,
        };
        const matches = this.byMethod.get(method);
        if (matches === undefined) this.byMethod.set(method, [entryForReplay]);
        else matches.push(entryForReplay);
        requests.set(key, entryForReplay);
        continue;
      }
      const request = requests.get(key);
      // A recording can start after a subscription already sent its request.
      if (request === undefined || request.ended) continue;
      const t = entry.t - request.at;
      if (entry.kind === "item") request.responses.push({ kind: "item", t, value: entry.payload });
      else {
        request.responses.push({ kind: "exit", t, exit: parseExit(entry.payload) });
        request.ended = true;
      }
    }
  }

  private startAt = 0;

  seek(at: number) {
    this.startAt = at;
    for (const matches of this.byMethod.values()) {
      for (const match of matches) match.used = false;
    }
  }

  take(
    person: string | undefined,
    method: string,
    payload: unknown,
  ): ReadonlyArray<TapeResponse> | undefined {
    const candidates = this.byMethod.get(byMethod(person, method));
    if (candidates === undefined) return undefined;
    const request =
      candidates.find(
        (one) =>
          one.at >= this.startAt && !one.used && NodeUtil.isDeepStrictEqual(one.payload, payload),
      ) ?? candidates.find((one) => one.at >= this.startAt && !one.used);
    if (request === undefined) return undefined;
    request.used = true;
    return request.responses;
  }
}

interface Recording {
  readonly path: string;
  readonly startedAt: number;
  readonly fd: number;
  bytes: number;
  lastT: number;
}

export class TapeStore {
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  private loaded:
    | {
        readonly path: string;
        readonly header: Header;
        readonly entries: ReadonlyArray<TapeEntry>;
        readonly index: TapeIndex;
        anchor: number;
      }
    | undefined;
  private recording: Recording | undefined;

  get active() {
    return this.recording !== undefined;
  }

  get state() {
    const path = this.recording?.path ?? this.loaded?.path;
    return {
      loaded: this.loaded !== undefined,
      recording: this.active,
      ...(path === undefined ? {} : { path }),
    };
  }

  start(path: string, info: Pick<Header, "commit" | "seed">) {
    if (this.active) throw new Error("A tape is already recording");
    const destination = safePath(path, ROOT);
    const fd = NodeFS.openSync(destination, "wx", 0o600);
    const at = this.now();
    const header =
      JSON.stringify({ tape: 1, ...info, recordedAt: new Date(at).toISOString() }) + "\n";
    try {
      NodeFS.writeFileSync(fd, header);
    } catch (error) {
      NodeFS.closeSync(fd);
      throw error;
    }
    this.recording = {
      path: destination,
      startedAt: at,
      fd,
      bytes: Buffer.byteLength(header),
      lastT: 0,
    };
  }

  stop() {
    if (this.recording === undefined) return;
    const { fd } = this.recording;
    this.recording = undefined;
    NodeFS.closeSync(fd);
  }

  capture(event: SimEvent) {
    const tape = this.recording;
    if (tape === undefined || event.conn === undefined) return;
    const kind = event.kind === "connection" ? event.note : event.kind;
    if (
      kind !== "request" &&
      kind !== "item" &&
      kind !== "exit" &&
      kind !== "open" &&
      kind !== "close"
    )
      return;
    const t = Math.max(tape.lastT, event.at - tape.startedAt);
    const entry: TapeEntry = {
      t,
      kind,
      conn: event.conn,
      ...(event.person === undefined ? {} : { person: event.person }),
      ...(event.id === undefined ? {} : { id: event.id }),
      ...(kind !== "request" || event.method === undefined ? {} : { method: event.method }),
      ...(event.payload === undefined ? {} : { payload: event.payload }),
    };
    const line = JSON.stringify(entry) + "\n";
    tape.bytes += Buffer.byteLength(line);
    if (tape.bytes > MAX_BYTES) throw new Error("Tape exceeded 256 MiB");
    NodeFS.writeFileSync(tape.fd, line);
    tape.lastT = t;
  }

  load(path: string, position = 0) {
    const source = safePath(path, ROOT);
    const fd = NodeFS.openSync(
      source,
      NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW | NodeFS.constants.O_NONBLOCK,
    );
    try {
      const stat = NodeFS.fstatSync(fd);
      if (!stat.isFile() || stat.size > MAX_BYTES)
        throw new Error("Tape must be a regular file at most 256 MiB");
      const lines = NodeFS.readFileSync(fd, "utf8").trimEnd().split(/\r?\n/);
      const [header, ...body] = lines;
      const metadata = parseHeader(JSON.parse(header ?? ""));
      const entries = body.map((line) => parseEntry(JSON.parse(line)));
      this.loaded = {
        path: source,
        header: metadata,
        entries,
        index: new TapeIndex(entries),
        anchor: position,
      };
    } finally {
      NodeFS.closeSync(fd);
    }
  }

  cursor(position: number) {
    const tape = this.loaded;
    if (tape === undefined) return undefined;
    const end = tape.entries.at(-1)?.t ?? 0;
    return Math.min(end, Math.max(0, position - tape.anchor));
  }

  timeline(position: number, playing: boolean) {
    const tape = this.loaded;
    if (tape === undefined) return { loaded: false } as const;
    return {
      loaded: true as const,
      path: tape.path,
      header: tape.header,
      entries: tape.entries,
      at: this.cursor(position) ?? 0,
      playing,
    };
  }

  seek(at: number, position: number) {
    const tape = this.loaded;
    if (tape === undefined) throw new Error("Load a tape before seeking");
    const end = tape.entries.at(-1)?.t ?? 0;
    const start = Math.min(end, Math.max(0, at));
    tape.anchor = position - start;
    tape.index.seek(start);
  }

  step(position: number) {
    const tape = this.loaded;
    if (tape === undefined) return;
    const at = this.cursor(position) ?? 0;
    const next = tape.entries.find((one) => one.t > at);
    if (next !== undefined) tape.anchor = position - next.t;
  }

  unload() {
    this.loaded = undefined;
  }

  take(person: string | undefined, method: string, payload: unknown) {
    if (this.loaded === undefined) throw new Error("No tape is loaded");
    return this.loaded.index.take(person, method, payload);
  }
}
