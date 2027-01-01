// oxlint-disable effecttsgo/node-builtin-import -- runs while the database layer is built, where no file service is given.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../../config.ts";

/**
 * What the script that put an older database back leaves beside it (`ops/avalon/host/went-back.sh`),
 * to be taken in once at the next start.
 */
export const WentBackMark = Schema.Struct({
  history: Schema.String.check(Schema.isMinLength(8), Schema.isMaxLength(64)),
  road: Schema.String,
  lost: Schema.Literals(["after_copy", "nothing"]),
  /** The last minute the copy's server was alive; null for a copy too old to say. */
  copyAt: Schema.NullOr(Schema.Int),
  putBackAt: Schema.Int,
  /** The database it replaced, while that still exists. */
  replaced: Schema.NullOr(Schema.String),
});
export type WentBackMark = typeof WentBackMark.Type;
const decodeMark = Schema.decodeUnknownOption(Schema.fromJsonString(WentBackMark));

const MARK = "avalon-went-back.json";
const ALIVE = "avalon-last-alive";

/** The folder the company's database is in; absent in a test that has no folder of its own. */
export const dataDir = Effect.serviceOption(ServerConfig.ServerConfig).pipe(
  Effect.map(Option.map((config) => config.stateDir)),
  Effect.map(Option.getOrUndefined),
);

const read = (dir: string, name: string) => {
  const file = NodePath.join(dir, name);
  return NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8") : undefined;
};

/** The mark left in `dir`. One that can't be read still says that an older database was put back. */
export const readMark = (dir: string, now: number): WentBackMark | undefined => {
  const text = read(dir, MARK);
  if (text === undefined) return undefined;
  return Option.getOrElse(decodeMark(text), () => ({
    // The same each time it is read, so a start cut off here doesn't take it in twice.
    history: NodeCrypto.createHash("sha256").update(text).digest("hex").slice(0, 32),
    road: "unknown",
    lost: "after_copy" as const,
    copyAt: null,
    putBackAt: now,
    replaced: null,
  }));
};

export const removeMark = (dir: string) => NodeFS.rmSync(NodePath.join(dir, MARK), { force: true });

/** When this folder's server was last alive, kept outside the database so that going back shows. */
export const readAlive = (dir: string) => {
  const at = Number(read(dir, ALIVE) ?? Number.NaN);
  return Number.isSafeInteger(at) && at > 0 ? at : undefined;
};

export const writeAlive = (dir: string, at: number) => {
  const file = NodePath.join(dir, ALIVE);
  NodeFS.writeFileSync(`${file}.next`, String(at), { mode: 0o600 });
  NodeFS.renameSync(`${file}.next`, file);
};
