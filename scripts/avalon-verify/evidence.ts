// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- a dev CLI writing its own evidence files.
/**
 * What an `avalon-verify verify` run keeps: every WebSocket frame and HTTP exchange each person's
 * browser and RPC connection made, one JSON line each in `<evidence>/wire.jsonl`, and a summary of
 * bytes per message kind. Development only: it reads frames the driver already sees.
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

/** The run's evidence folder, set by `verify` for everything it starts. */
export const evidenceDir = () => process.env.KV_EVIDENCE || undefined;

/** Written once the recorder listens to this person's Chrome, so a page waits to load until then. */
export const attachedMarker = (person: string, pid: number) =>
  NodePath.join(evidenceDir() ?? "", `.attached-${person}-${pid}`);

export interface WireLine {
  readonly at: number;
  readonly who: string;
  /** `ws` frames of the app's socket; `http` responses the page or the driver fetched. */
  readonly via: "ws" | "http";
  readonly dir: "in" | "out";
  readonly bytes: number;
  /** The RPC a frame calls or answers (`avalon.work.list`), a stream push, or `control`. */
  readonly kind: string;
  readonly status?: number;
}

const append = (line: WireLine) => {
  const dir = evidenceDir();
  if (dir === undefined) return;
  NodeFS.appendFileSync(NodePath.join(dir, "wire.jsonl"), `${JSON.stringify(line)}\n`);
};

const CONTROL = new Set(["Ping", "Pong", "Ack", "Interrupt", "Eof"]);

/**
 * Names frames of one socket: a request by its tag, an answer or chunk by the request it answers.
 * Effect RPC frames are JSON objects, or arrays of them on a batched socket.
 */
export class FrameNamer {
  private readonly calls = new Map<string, string>();

  name(dir: "in" | "out", raw: string, binary = false): string {
    if (binary) return "(binary)";
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return "(not json)";
    }
    const frames = (Array.isArray(parsed) ? parsed : [parsed]) as Array<Record<string, unknown>>;
    const names = new Set<string>();
    for (const frame of frames) {
      const tag = String(frame?._tag ?? "?");
      if (CONTROL.has(tag)) {
        names.add("control");
        continue;
      }
      if (tag === "Request") {
        const method = String(frame.tag);
        this.calls.set(String(frame.id), method);
        names.add(method);
        continue;
      }
      const answered = frame.requestId === undefined ? undefined : String(frame.requestId);
      const method = answered === undefined ? undefined : this.calls.get(answered);
      names.add(method === undefined ? `(${dir} ${tag})` : method);
    }
    return [...names].join("+");
  }
}

/** `socket` names a socket other than the app's `/ws`, such as the dev server's reload socket. */
export function wireLogger(who: string, socket = "/ws") {
  const namer = new FrameNamer();
  const prefix = socket === "/ws" ? "" : `${socket} `;
  // A message over 48 KiB arrives as parts, each but the last led by a record separator
  // (packages/shared/src/socketFrameParts.ts); it is logged once, whole, with all its bytes.
  const held = { in: [] as Array<string>, out: [] as Array<string> };
  return (dir: "in" | "out", raw: string, binary = false) => {
    if (!binary && raw.startsWith(PART_PREFIX)) {
      held[dir].push(raw);
      return;
    }
    const parts = [...held[dir], raw];
    held[dir] = [];
    const whole = parts.map((part) => part.replace(PART_PREFIX, "")).join("");
    append({
      at: Date.now(),
      who,
      via: "ws",
      dir,
      // Chrome hands a binary frame over as base64.
      bytes: binary
        ? Buffer.from(raw, "base64").length
        : parts.reduce((sum, part) => sum + Buffer.byteLength(part), 0),
      kind: `${prefix}${namer.name(dir, whole, binary)}${parts.length > 1 ? ` (${parts.length} parts)` : ""}`,
    });
  };
}

const PART_PREFIX = "\u001e";

export function logHttp(who: string, url: string, status: number, bytes: number) {
  const path = new URL(url).pathname;
  append({ at: Date.now(), who, via: "http", dir: "in", bytes, kind: path, status });
}

interface Row {
  frames: number;
  bytesIn: number;
  bytesOut: number;
  largest: number;
}

/** Per person, per kind: frames, bytes each way, the largest frame in. Largest totals first. */
export function summarizeWire(file: string): string {
  if (!NodeFS.existsSync(file)) return "No wire traffic was recorded.";
  const rows = new Map<string, Map<string, Row>>();
  for (const text of NodeFS.readFileSync(file, "utf8").split("\n")) {
    if (text === "") continue;
    const line = JSON.parse(text) as WireLine;
    const kind = `${line.via} ${line.kind}`;
    const byKind = rows.get(line.who) ?? new Map<string, Row>();
    rows.set(line.who, byKind);
    const row = byKind.get(kind) ?? { frames: 0, bytesIn: 0, bytesOut: 0, largest: 0 };
    byKind.set(kind, row);
    row.frames += 1;
    if (line.dir === "in") {
      row.bytesIn += line.bytes;
      row.largest = Math.max(row.largest, line.bytes);
    } else row.bytesOut += line.bytes;
  }
  const out: Array<string> = [];
  for (const [who, byKind] of [...rows].toSorted(([a], [b]) => a.localeCompare(b))) {
    const sorted = [...byKind].toSorted(([, a], [, b]) => b.bytesIn - a.bytesIn);
    const total = sorted.reduce((sum, [, row]) => sum + row.bytesIn, 0);
    out.push(
      `## ${who}: ${total} bytes in`,
      "",
      "| kind | frames | bytes in | bytes out | largest in |",
      "| --- | ---: | ---: | ---: | ---: |",
    );
    for (const [kind, row] of sorted)
      out.push(`| ${kind} | ${row.frames} | ${row.bytesIn} | ${row.bytesOut} | ${row.largest} |`);
    out.push("");
  }
  return out.join("\n");
}
