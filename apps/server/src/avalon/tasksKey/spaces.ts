import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { ownerLevel } from "../people/AvalonAccess.ts";
import { SpaceBuildHost } from "../spaceEngine/build/build.ts";
import { GUIDE, GUIDE_EXAMPLE } from "../spaceEngine/build/guide.ts";
import {
  checkSpace,
  doCommands,
  draftSpace,
  findRecords,
  mapSpaces,
  SpaceDoInput,
  SpaceFindInput,
  SpaceFindResult,
  SpaceMapResult,
  type SpaceCheckInput,
  type SpaceDraftInput,
  type SpaceMapInput,
  type SpaceTurn,
} from "../spaceEngine/build/tools.ts";
import { homeCurrency } from "../work/companyProfile.ts";
import { MATERIAL } from "../you/projection.ts";
import { keyed, payloadHash, verifyLiveKey } from "./keyed.ts";
import type { LiveTasksKey, TasksKeyHolder } from "./TasksKeys.ts";

const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Spaces are unavailable right now.",
});
const isChatError = Schema.is(AvalonChatError);
const kept = Effect.mapError((error: unknown) => (isChatError(error) ? error : unavailable));

const material = { material: Schema.String };
const [FoundRows, FoundFigure] = SpaceFindResult.members;
// Comments mark the turn that reads them, and a key has no turn to mark, so it isn't offered them.
const { notes: _askNotes, ...findFields } = SpaceFindInput.fields;
const { notes: _foundNotes, ...rowsFields } = FoundRows.fields;
export const KeySpaceMapResult = Schema.Struct({ ...SpaceMapResult.fields, ...material });
export const KeySpaceFindResult = Schema.Union([
  Schema.Struct({ ...rowsFields, ...material }),
  Schema.Struct({ ...FoundFigure.fields, ...material }),
]);

export const KeySpaceFindInput = Schema.Struct({
  ...findFields,
  limit: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })).annotate({
      description: "Rows on this page, 50 at most (default 20).",
    }),
  ),
});

export const KeySpaceDoInput = Schema.Struct({
  commands: SpaceDoInput.fields.commands,
  requestId: Schema.optional(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)).annotate({
      description:
        "Keep this the same on a retry so nothing is saved twice; omit or change it to run again on purpose.",
    }),
  ),
});

const BUILD_REFUSED = "Only an owner or co-owner with an everything key can draft or check Spaces.";

/** True when this key's person is an owner or co-owner, the key reaches everything and Spaces run. */
export const mayBuildSpaces = Effect.fn("AvalonTasksKeySpaces.mayBuild")(function* (
  holder: LiveTasksKey,
) {
  if (holder.reach !== "everything") return false;
  if ((yield* SpaceBuildHost) === undefined) return false;
  return yield* ownerLevel(holder.orgId, holder.personId).pipe(Effect.orElseSucceed(() => false));
});

/** The key's person as the Space tools take them, read again on every call. */
const turnOf = Effect.fn("AvalonTasksKeySpaces.turn")(function* (live: LiveTasksKey) {
  const build = yield* SpaceBuildHost;
  if (build === undefined) return yield* unavailable;
  const { orgId, personId } = live;
  const owner = yield* ownerLevel(orgId, personId);
  return {
    build,
    orgId,
    asker: { orgId, personId, owner, home: yield* homeCurrency(orgId) },
    own: owner && live.reach === "everything",
    wakeupId: null,
    woken: false,
    keyed: true,
  } satisfies SpaceTurn;
}, kept);

const builderOf = Effect.fn("AvalonTasksKeySpaces.builder")(function* (holder: TasksKeyHolder) {
  const turn = yield* turnOf(yield* verifyLiveKey(holder));
  if (!turn.own)
    return yield* new AvalonChatError({ reason: "not_allowed", message: BUILD_REFUSED });
  return turn;
});

export const spaceMap = Effect.fn("AvalonTasksKeySpaces.map")(function* (
  holder: TasksKeyHolder,
  input: typeof SpaceMapInput.Type,
) {
  const turn = yield* turnOf(yield* verifyLiveKey(holder));
  return { ...(yield* mapSpaces(turn, input).pipe(kept)), material: MATERIAL };
});

export const spaceFind = Effect.fn("AvalonTasksKeySpaces.find")(function* (
  holder: TasksKeyHolder,
  { limit, ...input }: typeof KeySpaceFindInput.Type,
) {
  const turn = yield* turnOf(yield* verifyLiveKey(holder));
  return { ...(yield* findRecords(turn, input, limit).pipe(kept)), material: MATERIAL };
});

export const spaceDo = Effect.fn("AvalonTasksKeySpaces.do")(function* (
  holder: TasksKeyHolder,
  { requestId, commands }: typeof KeySpaceDoInput.Type,
) {
  // One transaction with the check that the key is live, so a key revoked midway writes nothing.
  return yield* keyed(holder, (_people, live) =>
    turnOf(live).pipe(
      Effect.flatMap((turn) =>
        doCommands(
          turn,
          { commands },
          {
            requestId: (ready) =>
              requestId === undefined
                ? `key-${live.sessionId}-${SecureRandom.uuidV4Unsafe()}`
                : `key-${live.sessionId}-${payloadHash([requestId, ready]).slice(0, 32)}`,
            via: `key:${live.sessionId}`,
            lead: null,
            onTap: (why) =>
              Effect.succeed({
                ok: false as const,
                say: `Nothing was saved. ${why.join(" ")} Ask them to do it in Avalon Flow; a key can't tap for them.`,
              }),
          },
        ),
      ),
      kept,
    ),
  );
});

export const spaceGuide = Effect.fn("AvalonTasksKeySpaces.guide")(function* (
  holder: TasksKeyHolder,
) {
  yield* builderOf(holder);
  return { guide: GUIDE, example: GUIDE_EXAMPLE };
});

export const spaceDraft = Effect.fn("AvalonTasksKeySpaces.draft")(function* (
  holder: TasksKeyHolder,
  input: typeof SpaceDraftInput.Type,
) {
  return yield* draftSpace(yield* builderOf(holder), input).pipe(kept);
});

export const spaceCheck = Effect.fn("AvalonTasksKeySpaces.check")(function* (
  holder: TasksKeyHolder,
  input: typeof SpaceCheckInput.Type,
) {
  const turn = yield* builderOf(holder);
  const answer = yield* checkSpace(turn, input).pipe(kept);
  if (answer.result !== "passed") return answer;
  const view = yield* turn.build.draft(turn.asker, input.space).pipe(kept);
  if (view.card === null && view.live !== true)
    yield* turn.build.askToPublish(turn.asker, input.space).pipe(kept);
  return {
    ...answer,
    next: "Passed. Open the draft in Avalon Flow to review and publish it. Nothing is live until an owner taps Publish.",
  };
});
