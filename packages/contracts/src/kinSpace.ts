import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { IsoDateTime, NonNegativeInt } from "./baseSchemas.ts";
import { KinChatError, KinOrgId } from "./kinChat.ts";
import { KinListsResult, KinMoneySummary } from "./kinFinance.ts";
import { KinCash, KinOutlook } from "./kinMoneyAnswers.ts";

/**
 * A space: what one screen shows, as data. Its blocks come from a closed kit the clients ship;
 * each names what it reads from a closed list of the host's per-viewer reads. A definition holds
 * no data and no authority: the host still decides, per viewer, what each read returns.
 */

/** The one space stored so far. */
const KIN_SPACE_IDS = ["money"] as const;
export const KinSpaceId = Schema.Literals(KIN_SPACE_IDS);
export type KinSpaceId = typeof KinSpaceId.Type;

// One line a person reads: no line breaks, controls, or direction and other format marks.
const KinSpaceLabel = Schema.String.check(
  Schema.makeFilter(
    (text: string) =>
      (text.trim().length > 0 && text.length <= 80 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text)) ||
      "a label of one line, 1 to 80 characters",
  ),
);
const KinSpaceBlockId = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/));

/** Shared by every block: where it sits on a wide screen, and whether it is left out. */
const placed = {
  id: KinSpaceBlockId,
  /** A wide screen has two columns; narrower, `side` follows `main`. Absent is `main`. */
  column: Schema.optionalKey(Schema.Literals(["main", "side"])),
  hidden: Schema.optionalKey(Schema.Literal(true)),
};

/** The bank's own figure per currency, large, opening what it is made of. */
export const KinSpaceHero = Schema.Struct({
  ...placed,
  type: Schema.Literal("figure"),
  of: Schema.Literal("bank.balance"),
  label: Schema.optionalKey(KinSpaceLabel),
});

/** Rows the host lists: the bank's newest lines, or who is owed and who holds money. */
export const KinSpaceList = Schema.Struct({
  ...placed,
  type: Schema.Literal("list"),
  of: Schema.Literals(["bank.recent", "partners"]),
  title: Schema.optionalKey(KinSpaceLabel),
});

/** A figure drawn as one row: its words on the left, its amounts on the right. */
export const KinSpaceFigureRow = Schema.Struct({
  id: KinSpaceBlockId,
  hidden: Schema.optionalKey(Schema.Literal(true)),
  type: Schema.Literal("figure"),
  of: Schema.Literals(["owed.clients", "owed.you", "month", "outlook.next30"]),
  label: Schema.optionalKey(KinSpaceLabel),
});
/** What is waiting on this viewer here, one row when there is something. */
export const KinSpaceNeedsYouRow = Schema.Struct({
  id: KinSpaceBlockId,
  hidden: Schema.optionalKey(Schema.Literal(true)),
  type: Schema.Literal("needsYou"),
  of: Schema.Literal("money"),
  label: Schema.optionalKey(KinSpaceLabel),
});
/** A row that opens one of the space's own pages. Opening is all it does. */
export const KinSpaceLinkRow = Schema.Struct({
  id: KinSpaceBlockId,
  hidden: Schema.optionalKey(Schema.Literal(true)),
  type: Schema.Literal("link"),
  opens: Schema.Literals(["more"]),
  label: Schema.optionalKey(KinSpaceLabel),
  line: Schema.optionalKey(KinSpaceLabel),
});
export const KinSpaceRow = Schema.Union([KinSpaceFigureRow, KinSpaceNeedsYouRow, KinSpaceLinkRow]);
export type KinSpaceRow = typeof KinSpaceRow.Type;

/** Rows under one optional title, drawn as one grouped card. */
export const KinSpaceGroup = Schema.Struct({
  ...placed,
  type: Schema.Literal("group"),
  title: Schema.optionalKey(KinSpaceLabel),
  rows: Schema.Array(KinSpaceRow).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
});

/** The kit a definition may be written in. Adding a kind is a code change on every client. */
export const KinSpaceBlock = Schema.Union([KinSpaceHero, KinSpaceList, KinSpaceGroup]);
export type KinSpaceBlock = typeof KinSpaceBlock.Type;
const KIN_SPACE_BLOCK_TYPES = ["figure", "list", "group"] as const;

/**
 * A block a newer host wrote that this client has no renderer for: read, never written. It is
 * drawn as "update the app to see this" instead of failing the whole space.
 */
export const KinSpaceUnknownBlock = Schema.Struct({
  id: Schema.String,
  type: Schema.String.check(
    Schema.makeFilter(
      (type: string) =>
        !(KIN_SPACE_BLOCK_TYPES as ReadonlyArray<string>).includes(type) ||
        "a known block must decode in full",
    ),
  ),
  column: Schema.optionalKey(Schema.Literals(["main", "side"])),
  hidden: Schema.optionalKey(Schema.Boolean),
});
export type KinSpaceUnknownBlock = typeof KinSpaceUnknownBlock.Type;
export const KinSpaceBlockRead = Schema.Union([KinSpaceBlock, KinSpaceUnknownBlock]);
export type KinSpaceBlockRead = typeof KinSpaceBlockRead.Type;

/** What is written: a name and blocks in the kit, ids unique. */
export const KinSpaceBody = Schema.Struct({
  name: KinSpaceLabel,
  blocks: Schema.Array(KinSpaceBlock).check(Schema.isMinLength(1), Schema.isMaxLength(24)),
}).check(
  Schema.makeFilter((body) => {
    const ids = body.blocks.flatMap((block) => [
      block.id,
      ...(block.type === "group" ? block.rows.map((row) => row.id) : []),
    ]);
    return new Set(ids).size === ids.length || "every block and row id is different";
  }),
);
export type KinSpaceBody = typeof KinSpaceBody.Type;
/** What is read: as written, with blocks from a newer kit kept as unknown. */
export const KinSpaceBodyRead = Schema.Struct({
  name: Schema.String,
  blocks: Schema.Array(KinSpaceBlockRead),
});
export type KinSpaceBodyRead = typeof KinSpaceBodyRead.Type;

/** The space as stored: `rev` 0 is the preset nobody has changed. */
export const KinSpaceDefinition = Schema.Struct({
  space: KinSpaceId,
  rev: NonNegativeInt,
  body: KinSpaceBodyRead,
  changedAt: Schema.NullOr(IsoDateTime),
});
export type KinSpaceDefinition = typeof KinSpaceDefinition.Type;

/**
 * What the host read for this viewer, only for blocks the definition shows. Each is the read of
 * the same name (`kin.work.money` without its rows, `kin.work.cash`, `kin.work.outlook`,
 * `kin.work.lists`); absent where the viewer may not read it, exactly as that read refuses.
 */
export const KinSpaceData = Schema.Struct({
  summary: Schema.optionalKey(KinMoneySummary),
  cash: Schema.optionalKey(KinCash),
  outlook: Schema.optionalKey(KinOutlook),
  lists: Schema.optionalKey(KinListsResult),
  /** Invoices and quotes switched on for the company. */
  invoicesOn: Schema.Boolean,
});
export type KinSpaceData = typeof KinSpaceData.Type;

export const KinSpaceView = Schema.Struct({
  definition: KinSpaceDefinition,
  data: KinSpaceData,
});
export type KinSpaceView = typeof KinSpaceView.Type;

export const KinSpaceSubscribeInput = Schema.Struct({ orgId: KinOrgId, space: KinSpaceId });
export type KinSpaceSubscribeInput = typeof KinSpaceSubscribeInput.Type;

/** A new version, written only over the revision the writer read. */
export const KinSpaceSetInput = Schema.Struct({
  orgId: KinOrgId,
  space: KinSpaceId,
  rev: NonNegativeInt,
  body: KinSpaceBody,
  /** In the changer's words, kept with the version. */
  why: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
});
export type KinSpaceSetInput = typeof KinSpaceSetInput.Type;
export const KinSpaceSetResult = Schema.Struct({ rev: NonNegativeInt });

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);
export const KinSpaceRpcs = [
  Rpc.make("kin.space.subscribe", {
    payload: KinSpaceSubscribeInput,
    success: KinSpaceView,
    error,
    stream: true,
  }),
  Rpc.make("kin.space.set", {
    payload: KinSpaceSetInput,
    success: KinSpaceSetResult,
    error,
  }),
] as const;

export const KIN_SPACE_RPC_SCOPES = {
  "kin.space.subscribe": AuthKinChatScope,
  "kin.space.set": AuthKinChatScope,
} as const;
