// oxlint-disable effecttsgo/node-builtin-import -- private, append-only local browser evidence.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { ensureOutsideProtected } from "../capture/manifest.ts";
import type { Temperament } from "./temperament.ts";
import type { Args, Command, Look, Point } from "./protocol.ts";

export type WaitChoice = {
  readonly afterSeq: number;
  readonly choice: "wait" | "repeat" | "something else";
};

export interface Entry {
  readonly seq: number;
  readonly time: string;
  readonly command: Command | "start" | "stop" | "open-notification";
  readonly args: Args;
  readonly expect: string | null;
  readonly before: Look | null;
  readonly after: Look | null;
  readonly temperament?: Temperament;
  readonly interruption?: string;
  readonly interruptionSource?: "notification";
  readonly waitChoice?: WaitChoice;
  readonly waitAnnouncementMs?: number;
  readonly refused?: boolean;
}

export interface Rect extends Point {
  readonly width: number;
  readonly height: number;
}

export interface Target {
  readonly role: string | null;
  readonly name: string | null;
  readonly state?: string;
  readonly testId: string | null;
  readonly tag: string;
  readonly box: Rect;
  readonly visibleSize: { readonly width: number; readonly height: number };
  readonly hitRect: Rect | null;
  readonly hitArea: number;
  readonly sampleStep: number;
  readonly enabled?: boolean;
  readonly below44?: boolean;
}

export type ActionOutcome = "responded" | "decoration-only" | "nothing";

export interface Truth extends Entry {
  readonly finishedAt?: string;
  readonly pointer: Point | null;
  readonly target: Target | null;
  readonly outcome: ActionOutcome | null;
  readonly changed: boolean | null;
  readonly swallowedClick: boolean;
  readonly outsidePointerChangeShare: number | null;
  readonly pixelChangeShare: number | null;
  readonly firstChangeMs: number | null;
  readonly settledMs: number | null;
  readonly screenWaitMs: number;
  readonly settleCapped: boolean;
  readonly sampleIntervalsMs?: readonly number[];
  readonly hostNameAudit?: "passed";
  readonly consoleErrors: readonly string[];
  readonly failedRequests: readonly string[];
  readonly ruleHits: Readonly<Record<string, number>> | null;
  readonly actionError: string | null;
}

export const blankTruth = {
  pointer: null,
  target: null,
  outcome: null,
  changed: null,
  swallowedClick: false,
  outsidePointerChangeShare: null,
  pixelChangeShare: null,
  firstChangeMs: null,
  settledMs: null,
  screenWaitMs: 0,
  settleCapped: false,
  consoleErrors: [],
  failedRequests: [],
  ruleHits: null,
  actionError: null,
} satisfies Omit<Truth, keyof Entry>;

export async function sessionPaths(session: string): Promise<SessionPaths> {
  const dir = await ensureOutsideProtected(session);
  const parent = await NodeFSP.realpath(NodePath.dirname(dir));
  if (parent !== NodePath.dirname(dir))
    return sessionPaths(NodePath.join(parent, NodePath.basename(dir)));
  const truthDir = NodePath.join(parent, "truth");
  if (truthDir === dir) throw new Error("Choose a session name other than truth");
  await ensureOutsideProtected(truthDir);
  for (const path of [dir, truthDir]) {
    const details = await NodeFSP.lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (details && !details.isDirectory())
      throw new Error("Session and truth must be real directories");
  }
  const privateFile = (ext: string) => NodePath.join(truthDir, NodePath.basename(dir) + ext);
  return {
    dir,
    truthDir,
    journal: NodePath.join(dir, "journal.jsonl"),
    truth: privateFile(".jsonl"),
    timeline: privateFile(".tasks.jsonl"),
    pid: NodePath.join(dir, "hands.pid"),
    socket: NodePath.join(dir, "hands.socket"),
  };
}

export interface SessionPaths {
  readonly dir: string;
  readonly truthDir: string;
  readonly journal: string;
  readonly truth: string;
  readonly timeline: string;
  readonly pid: string;
  readonly socket: string;
}

export const writeLine = (file: string, value: object) =>
  NodeFSP.appendFile(file, JSON.stringify(value) + "\n", { mode: 0o600 });

export async function readLines<A>(file: string): Promise<A[]> {
  return (await NodeFSP.readFile(file, "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as A);
}

export async function record(
  paths: Pick<SessionPaths, "journal" | "truth">,
  entry: Entry,
  truth: Omit<Truth, keyof Entry> & Partial<Pick<Entry, "before" | "after">>,
) {
  await writeLine(paths.truth, { ...entry, ...truth });
  await writeLine(paths.journal, entry);
}
