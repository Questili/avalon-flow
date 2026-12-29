// oxlint-disable effecttsgo/node-builtin-import -- the isolated reader process is an external runtime boundary.
import * as NodeBuffer from "node:buffer";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { AvalonNumberColumns } from "@t3tools/contracts";
import { AgentScope } from "@t3tools/shared/AgentScope";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { limitedCommand } from "../../gendocs/render.ts";
import { runCapped } from "../../runCapped.ts";
import { type FileOutcome, type OwnSaid, type PdfText, TOO_LARGE } from "./statementFiles.ts";

/**
 * Reads a statement file, or any PDF's text, in a process of its own. Not a worker thread: the desktop server runs
 * from app.asar, which workers can't load from, and pdf.js decodes streams into buffers outside
 * the JS heap, which only a separate process bounds. The parent watches the reader's resident
 * memory itself on every platform; Linux adds a systemd scope or an address-space limit.
 */

export type ReaderLimits = {
  readonly heapMb: number;
  readonly timeoutMs: number;
  /** Resident memory past which the parent kills the reader. */
  readonly residentMb: number;
  /** Off only in tests, to prove the parent's own bound holds without the reader's stream check. */
  readonly precheck?: boolean;
};
// Measured on invented statements: a 300-page, 9,000-row PDF and a 20,000-row CSV each read in
// under a second, under 300 MB resident. The caps leave room for real banks' PDFs, with their
// embedded fonts, on a slow machine; two readers at once stay near 2 GB.
export const READER_LIMITS: ReaderLimits = { heapMb: 512, timeoutMs: 30_000, residentMb: 1024 };
const CPU_SECONDS = 60;
// Only where no systemd scope holds it: V8 and the allocator reserve far more than they touch.
const ADDRESS_SPACE_KIB = 8 * 1024 * 1024;
// 20,000 rows of 500-character narrations is under 16 MB of JSON; a PDF's page text about as much again.
const OUTPUT_BYTES = 40 * 1024 * 1024;
// `--pages` caps text at 650,000 chars: <= 2 MB in 3-byte UTF-8, <= 3.9 MB worst-case JSON escapes.
const PDF_TEXT_OUTPUT_BYTES = 4 * 1024 * 1024;
// V8's and C++'s words for an allocation that failed: the heap limit, or the address-space cap.
const OUT_OF_MEMORY = /heap out of memory|process out of memory|Allocation failed|std::bad_alloc/i;

const Day = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/));
const Minor = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(-Number.MAX_SAFE_INTEGER),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
);
const Short = Schema.String.check(Schema.isMaxLength(200));
/** The statement exactly as `statementTable.ts` makes it, bounded: nothing else is taken back. */
const StatementOut = Schema.Struct({
  kind: Schema.Literals(["account", "card"]),
  bank: Schema.NullOr(Short),
  account: Schema.NullOr(Short),
  accountNumber: Schema.optionalKey(
    Schema.NullOr(Schema.String.check(Schema.isPattern(/^\d{8,30}$/))),
  ),
  currency: Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/)),
  from: Schema.NullOr(Day),
  to: Schema.NullOr(Day),
  openingMinor: Schema.NullOr(Minor),
  closingMinor: Schema.NullOr(Minor),
  balanceStep: Schema.optionalKey(Schema.Literals([1, -1])),
  rows: Schema.Array(
    Schema.Struct({
      index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      date: Day,
      description: Schema.String.check(Schema.isMaxLength(500)),
      reference: Schema.NullOr(Schema.String.check(Schema.isMaxLength(120))),
      amountMinor: Minor,
      direction: Schema.Literals(["debit", "credit"]),
      balanceMinor: Schema.NullOr(Minor),
      foreign: Schema.NullOr(
        Schema.Struct({ currency: Schema.String.check(Schema.isMaxLength(8)), amountMinor: Minor }),
      ),
      payee: Schema.optionalKey(Short),
    }),
  ).check(Schema.isMaxLength(20_000)),
  check: Schema.Struct({
    status: Schema.Literals(["adds_up", "off", "unchecked"]),
    line: Schema.String.check(Schema.isMaxLength(1_000)),
  }),
  currencyChoice: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/))).check(Schema.isMaxLength(20)),
  ),
  dateOrder: Schema.optionalKey(Schema.Literals(["dmy", "mdy"])),
  left: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
});
const Reason = Schema.String.check(Schema.isMaxLength(1_000));
// 300 pages of a dense statement's text is a few megabytes; a page past this is not a statement's.
const Pages = Schema.Array(
  Schema.Struct({
    text: Schema.String.check(Schema.isMaxLength(60_000)),
    dated: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
).check(Schema.isMaxLength(300));
const {
  rows: _rows,
  check: _check,
  currency: _currency,
  currencyChoice: _choice,
  dateOrder: _order,
  balanceStep: _step,
  left: _left,
  ...factFields
} = StatementOut.fields;
const Outcome = Schema.Union([
  Schema.TaggedStruct("read", {
    statement: StatementOut,
    sheet: Schema.optionalKey(Short),
    sheets: Schema.optionalKey(Schema.Array(Short).check(Schema.isMaxLength(500))),
    format: Schema.Literals(["csv", "xlsx", "xls", "html", "pdf"]),
    pages: Schema.optional(Pages),
  }),
  Schema.TaggedStruct("pages", { pages: Pages, facts: Schema.Struct(factFields) }),
  Schema.TaggedStruct("sheet", {
    numberColumns: Schema.optionalKey(AvalonNumberColumns),
    rows: Schema.Array(Schema.Array(Schema.String)).check(Schema.isMaxLength(20_000)),
    sheet: Schema.NullOr(Short),
    sheets: Schema.Array(Short).check(Schema.isMaxLength(500)),
    tabs: Schema.Array(
      Schema.Struct({
        name: Short,
        rows: Schema.Array(Schema.Array(Schema.String)).check(Schema.isMaxLength(40)),
      }),
    ).check(Schema.isMaxLength(500)),
  }),
  Schema.TaggedStruct("asks", {
    ask: Schema.Union([
      Schema.Struct({ about: Schema.Literal("currency"), seen: Schema.Array(Short) }),
      Schema.Struct({
        about: Schema.Literal("dates"),
        text: Short,
        orders: Schema.Array(Schema.Literals(["dmy", "mdy", "ymd"])),
      }),
      Schema.Struct({ about: Schema.Literal("way"), text: Short }),
    ]),
  }),
  Schema.TaggedStruct("needs_password", {}),
  Schema.TaggedStruct("wrong_password", {}),
  Schema.TaggedStruct("scanned", { pages: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
  Schema.TaggedStruct("unreadable", { reason: Reason }),
]);
const decodeOutcome = Schema.decodeUnknownOption(Schema.fromJsonString(Outcome));
/** Any PDF's text, page by page: `PDF_TEXT_OUTPUT_BYTES` and `PDF_TEXT_CHARS` bound it as a whole. */
const PdfTextOut = Schema.Union([
  Schema.TaggedStruct("text", {
    pages: Schema.Array(Schema.String).check(Schema.isMaxLength(300)),
  }),
  Schema.TaggedStruct("needs_password", {}),
  Schema.TaggedStruct("scanned", { pages: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
  Schema.TaggedStruct("unreadable", { reason: Reason }),
]);
const decodePdfText = Schema.decodeUnknownOption(Schema.fromJsonString(PdfTextOut));

const DAMAGED =
  "Avalon Flow couldn't read this file; it may be damaged. Send the bank's PDF, CSV or Excel download again.";
type Unreadable = Extract<FileOutcome, { _tag: "unreadable" }>;
const failed = (reason: string): Unreadable => ({ _tag: "unreadable", reason });

/** Why the parent stopped a reader, when it did. */
export type Stopped = "memory" | "time" | "output";
type ReaderRun<Outcome> = {
  readonly outcome: Outcome | Unreadable;
  readonly stopped: Stopped | undefined;
  /** The highest resident memory the parent sampled, in KiB; 0 where it can't sample. */
  readonly peakKib: number;
};

/** What Node, or Electron run as Node, needs to start: nothing of the server's own secrets. */
export const readerEnv = (environment: NodeJS.ProcessEnv, temp: string, heapMb: number) => {
  const kept = (name: string) => {
    const value = environment[name];
    return value === undefined ? {} : { [name]: value };
  };
  return {
    ...kept("PATH"),
    ...kept("SystemRoot"),
    ...kept("windir"),
    TMPDIR: temp,
    TEMP: temp,
    TMP: temp,
    ELECTRON_RUN_AS_NODE: "1",
    NODE_OPTIONS: `--max-old-space-size=${heapMb}`,
    // pdf.js loads a native canvas whose Tokio pool otherwise grows with the machine.
    TOKIO_WORKER_THREADS: "2",
  };
};

// Two reads at once at most, so a burst of statements can't take the machine's memory.
const readers = Semaphore.makeUnsafe(2);

// In a bundle import.meta.url is a chunk beside bin.mjs; development and tests use the source.
const entry = NodeURL.fileURLToPath(
  new URL(import.meta.url.endsWith(".ts") ? "../../../bin.ts" : "./bin.mjs", import.meta.url),
);

/** One read in its own process, with why it was stopped and the most memory it was seen using. */
const runProcess = Effect.fn("AvalonStatements.runProcess")(
  function* <Outcome>(input: {
    readonly bytes: Uint8Array;
    readonly flags: ReadonlyArray<string>;
    readonly password?: Redacted.Redacted<string> | undefined;
    readonly limits: ReaderLimits;
    readonly maxStdout?: number;
    readonly decode: (stdout: string) => Option.Option<Outcome>;
    /** What it says when a read is stopped for time, for size, or gives nothing back. */
    readonly words: { readonly slow: string; readonly large: string; readonly damaged: string };
  }) {
    const { bytes, password, limits, words } = input;
    const executable = yield* HostProcess.ExecutablePath;
    const isExecutable = yield* HostProcess.IsExecutable;
    const environment = yield* HostProcess.Environment;
    const platform = yield* HostProcess.Platform;
    const scopes = yield* AgentScope;
    const temp = yield* Effect.acquireRelease(
      Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-statement-"))),
      (dir) => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
    );
    const env = readerEnv(environment, temp, limits.heapMb);
    const args = [...(isExecutable ? [] : [entry]), "__avalon-statement", ...input.flags];
    const scoped =
      platform === "win32"
        ? { command: executable, args, unit: undefined }
        : yield* scopes.wrap({
            command: executable,
            args,
            name: "avalon-statement",
            env,
            properties: [`MemoryMax=${limits.residentMb}M`, "MemorySwapMax=0", "TasksMax=64"],
          });
    const command =
      platform === "win32"
        ? scoped
        : limitedCommand(scoped.command, scoped.args, {
            cpuSeconds: CPU_SECONDS,
            addressSpaceKiB:
              scoped.unit === undefined && platform === "linux" ? ADDRESS_SPACE_KIB : undefined,
          });
    const ended = yield* runCapped({
      ...command,
      env,
      cwd: temp,
      timeoutMs: limits.timeoutMs,
      deadlineWinsUntilClose: true,
      maxStdout: input.maxStdout ?? OUTPUT_BYTES,
      maxStderr: 16_384,
      maxResidentKib: limits.residentMb * 1024,
      stdin: {
        bytes,
        sensitivePrefix: () => {
          const secret = NodeBuffer.Buffer.from(
            password === undefined ? "" : Redacted.value(password),
            "utf8",
          );
          const head = NodeBuffer.Buffer.alloc(4 + secret.byteLength);
          head.writeUInt32LE(secret.byteLength, 0);
          secret.copy(head, 4);
          secret.fill(0);
          return head;
        },
      },
    }).pipe(Effect.ensuring(scoped.unit === undefined ? Effect.void : scopes.stop(scoped.unit)));
    if (ended._tag === "timedOut")
      return {
        outcome: failed(words.slow),
        stopped: "time",
        peakKib: 0,
      } satisfies ReaderRun<Outcome>;
    const run = (outcome: Outcome | Unreadable, stopped?: Stopped): ReaderRun<Outcome> => ({
      outcome,
      stopped,
      peakKib: ended.peakKib,
    });
    if (ended._tag === "tooLarge")
      return run(failed(words.large), ended.resource === "memory" ? "memory" : "output");
    if (ended._tag !== "exited") return run(failed(words.damaged));
    // A kill nobody here sent is the kernel's: a scope's memory limit or the processor-time cap.
    if (
      OUT_OF_MEMORY.test(ended.stderr) ||
      ended.signal === "SIGKILL" ||
      ended.signal === "SIGXCPU"
    )
      return run(failed(words.large));
    if (ended.code !== 0) return run(failed(words.damaged));
    return run(
      Option.match(
        input.decode(
          NodeBuffer.Buffer.from(
            ended.stdout.buffer,
            ended.stdout.byteOffset,
            ended.stdout.byteLength,
          ).toString("utf8"),
        ),
        {
          onNone: () => failed(words.damaged),
          onSome: (outcome): Outcome | Unreadable => outcome,
        },
      ),
    );
  },
  Effect.scoped,
  readers.withPermits(1),
);

/** A statement or sheet, read in a process of its own. */
export const runReader = (
  bytes: Uint8Array,
  home: string,
  password?: Redacted.Redacted<string>,
  limits: ReaderLimits = READER_LIMITS,
  sheet?: string,
  /** Only ever a statement: a person's own, with what they said of it. */
  own?: OwnSaid,
  decimalMark?: "." | ",",
) =>
  runProcess<FileOutcome>({
    bytes,
    password,
    limits,
    flags: [
      `--home=${home}`,
      ...(sheet === undefined ? [] : [`--sheet=${encodeURIComponent(sheet)}`]),
      ...(decimalMark ? [`--decimal=${decimalMark}`] : []),
      ...(own === undefined ? [] : ["--own"]),
      ...(own?.dates === undefined ? [] : [`--dates=${own.dates}`]),
      ...(own?.currency === undefined ? [] : [`--currency=${own.currency}`]),
      ...(own?.way === undefined ? [] : [`--way=${own.way}`]),
      ...(limits.precheck === false ? ["--no-precheck"] : []),
    ],
    decode: decodeOutcome,
    words: {
      slow: `Avalon Flow stopped reading this file after ${Math.round(limits.timeoutMs / 1000)} seconds: it is too complex to read safely. Send a shorter period, or the bank's CSV or Excel download.`,
      large: TOO_LARGE,
      damaged: DAMAGED,
    },
  });

/**
 * Any PDF's text layer as laid-out pages, for mail, chat and Files. A PDF is a stranger's file, so
 * pdf.js never opens one in the server's own process.
 */
export const readPdfText = (bytes: Uint8Array, limits: ReaderLimits = READER_LIMITS) =>
  Effect.map(
    runProcess<PdfText>({
      bytes,
      limits,
      maxStdout: PDF_TEXT_OUTPUT_BYTES,
      flags: ["--pages"],
      decode: decodePdfText,
      words: {
        slow: "The PDF takes too long to read safely.",
        large: "The PDF is too large to read safely.",
        damaged: "The PDF couldn't be opened; it may be damaged.",
      },
    }),
    ({ outcome }) => outcome,
  );

export const readIsolated = (
  bytes: Uint8Array,
  home: string,
  password?: Redacted.Redacted<string>,
  limits: ReaderLimits = READER_LIMITS,
  sheet?: string,
  decimalMark?: "." | ",",
) =>
  Effect.map(
    runReader(bytes, home, password, limits, sheet, undefined, decimalMark),
    ({ outcome }) =>
      // Nobody said it is their own, so nothing is asked of them.
      outcome._tag === "asks" ? { _tag: "unreadable" as const, reason: DAMAGED } : outcome,
  );

/** Only ever a statement: a card's list that prints no totals is one too, and says it isn't checked. */
export const readOwnStatement = (
  bytes: Uint8Array,
  home: string,
  password: Redacted.Redacted<string> | undefined,
  said: OwnSaid,
) =>
  Effect.map(
    runReader(bytes, home, password, READER_LIMITS, undefined, said),
    (run) => run.outcome,
  );
