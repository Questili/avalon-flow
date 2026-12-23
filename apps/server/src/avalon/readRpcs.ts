import type { AvalonRpcs } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

/**
 * Avalon's hot screen reads, served on SQLite's reader pool so a slow screen never holds the one
 * writer. Each read is fresh and sees every commit before it. None may write (a write on a reader
 * fails as readonly); `readRpcs.test.ts` runs each on a database with readers.
 */
const READS = [
  "avalon.work.summary",
  "avalon.work.list",
  "avalon.work.subscribe",
  "avalon.pulse.read",
  "avalon.pulse.subscribe",
  "avalon.people.list",
  "avalon.access.me",
  "avalon.money.subscribe",
  // The Money stream's own builders, asked one at a time.
  "avalon.work.money",
  "avalon.work.cash",
  "avalon.work.outlook",
  "avalon.work.budgets",
  "avalon.work.receipts",
  "avalon.work.lists",
  // What a teammate's screens should read again, Money's lists among it.
  "avalon.refreshes.subscribe",
  // Whether Avalon is stopped, and the agents a person may chat with.
  "avalon.org.get",
  "avalon.leads.list",
  "avalon.asks.get",
  "avalon.host.statusList",
] as const satisfies ReadonlyArray<(typeof AvalonRpcs)[number]["_tag"]>;
export type AvalonReadRpc = (typeof READS)[number];
export const AVALON_READ_RPCS: ReadonlySet<string> = new Set(READS);

// `readOnly` marks the context it runs in; taken alone, the mark covers a stream's every pull.
const readerMark = NodeSqliteClient.readOnly(Effect.context<never>()).pipe(
  Effect.updateContext((_: Context.Context<never>) => Context.empty()),
);

/** `NodeSqliteClient.readOnly` for a whole stream: its first read and every one a change starts. */
export const readOnlyStream = <A, E, R>(stream: Stream.Stream<A, E, R>) =>
  Stream.unwrap(Effect.map(readerMark, (mark) => Stream.provideContext(stream, mark)));
