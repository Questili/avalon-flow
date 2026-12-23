import {
  AvalonBankSenderRpcs,
  AvalonChatError,
  AvalonDealRpcs,
  AvalonDocsRpcs,
  AvalonFinanceRpcs,
  AvalonImportRpcs,
  AvalonMoneyAnswerRpcs,
  AvalonMoneyLiveRpcs,
  AvalonPulseRpcs,
  AvalonShellRpcs,
  AvalonSpaceRpcs,
  AvalonStatementRpcs,
  AvalonUiRpcs,
  AvalonWorkRpcs,
  type AvalonSubscriptionRpcTag,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as RpcSchema from "effect/rpc/RpcSchema";
import * as Stream from "effect/Stream";

/** The company's settings, a record's chat and a doc's looked mark, of groups whose other calls are retired. */
const KEPT = [
  "avalon.work.companyProfile",
  "avalon.work.setCompanyProfile",
  "avalon.work.answerCountryCard",
  "avalon.work.discuss",
  "avalon.work.exportLink",
  "avalon.work.looked",
] as const;
type Kept = (typeof KEPT)[number];

type GoalTag = "avalon.goals.list" | "avalon.goals.save";
type DocTag = "avalon.docs.setDefaultRecipe";
const isGoal = (tag: string): tag is GoalTag => tag.startsWith("avalon.goals.");
const every = [
  ...AvalonWorkRpcs,
  ...AvalonDealRpcs,
  ...AvalonImportRpcs,
  ...AvalonFinanceRpcs,
  ...AvalonMoneyAnswerRpcs,
  ...AvalonMoneyLiveRpcs,
  ...AvalonStatementRpcs,
  ...AvalonBankSenderRpcs,
  ...AvalonShellRpcs,
  ...AvalonSpaceRpcs,
  ...AvalonUiRpcs,
  ...AvalonPulseRpcs.filter((rpc) => isGoal(rpc._tag)),
  ...AvalonDocsRpcs.filter((rpc) => rpc._tag === "avalon.docs.setDefaultRecipe"),
];
type Tag = Exclude<
  | (
      | (typeof AvalonWorkRpcs)[number]
      | (typeof AvalonDealRpcs)[number]
      | (typeof AvalonImportRpcs)[number]
      | (typeof AvalonFinanceRpcs)[number]
      | (typeof AvalonMoneyAnswerRpcs)[number]
      | (typeof AvalonMoneyLiveRpcs)[number]
      | (typeof AvalonStatementRpcs)[number]
      | (typeof AvalonBankSenderRpcs)[number]
      | (typeof AvalonShellRpcs)[number]
      | (typeof AvalonSpaceRpcs)[number]
      | (typeof AvalonUiRpcs)[number]
    )["_tag"]
  | GoalTag
  | DocTag,
  Kept
>;

const moved = new AvalonChatError({
  reason: "not_found",
  message: "This moved to Spaces. Open it from there.",
});

/**
 * What the screens from before Spaces call. Their tables have been still since the move, so each
 * one says where its things are now. This goes with those screens and their contracts.
 */
export const retiredRpcs = Object.fromEntries(
  every
    .filter((rpc) => !KEPT.some((kept) => kept === rpc._tag))
    .map((rpc) => [
      rpc._tag,
      RpcSchema.isStreamSchema(rpc.successSchema)
        ? () => Stream.fail(moved)
        : () => Effect.fail(moved),
    ]),
) as unknown as {
  readonly [T in Tag]: () => T extends AvalonSubscriptionRpcTag
    ? Stream.Stream<never, AvalonChatError>
    : Effect.Effect<never, AvalonChatError>;
};
