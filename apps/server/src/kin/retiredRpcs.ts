import {
  KinBankSenderRpcs,
  KinChatError,
  KinDealRpcs,
  KinDocsRpcs,
  KinFinanceRpcs,
  KinImportRpcs,
  KinMoneyAnswerRpcs,
  KinMoneyLiveRpcs,
  KinPulseRpcs,
  KinShellRpcs,
  KinSpaceRpcs,
  KinStatementRpcs,
  KinUiRpcs,
  KinWorkRpcs,
  type KinSubscriptionRpcTag,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as RpcSchema from "effect/rpc/RpcSchema";
import * as Stream from "effect/Stream";

/** The company's settings, a record's chat and a doc's looked mark, of groups whose other calls are retired. */
const KEPT = [
  "kin.work.companyProfile",
  "kin.work.setCompanyProfile",
  "kin.work.answerCountryCard",
  "kin.work.discuss",
  "kin.work.exportLink",
  "kin.work.looked",
] as const;
type Kept = (typeof KEPT)[number];

type GoalTag = "kin.goals.list" | "kin.goals.save";
type DocTag = "kin.docs.setDefaultRecipe";
const isGoal = (tag: string): tag is GoalTag => tag.startsWith("kin.goals.");
const every = [
  ...KinWorkRpcs,
  ...KinDealRpcs,
  ...KinImportRpcs,
  ...KinFinanceRpcs,
  ...KinMoneyAnswerRpcs,
  ...KinMoneyLiveRpcs,
  ...KinStatementRpcs,
  ...KinBankSenderRpcs,
  ...KinShellRpcs,
  ...KinSpaceRpcs,
  ...KinUiRpcs,
  ...KinPulseRpcs.filter((rpc) => isGoal(rpc._tag)),
  ...KinDocsRpcs.filter((rpc) => rpc._tag === "kin.docs.setDefaultRecipe"),
];
type Tag = Exclude<
  | (
      | (typeof KinWorkRpcs)[number]
      | (typeof KinDealRpcs)[number]
      | (typeof KinImportRpcs)[number]
      | (typeof KinFinanceRpcs)[number]
      | (typeof KinMoneyAnswerRpcs)[number]
      | (typeof KinMoneyLiveRpcs)[number]
      | (typeof KinStatementRpcs)[number]
      | (typeof KinBankSenderRpcs)[number]
      | (typeof KinShellRpcs)[number]
      | (typeof KinSpaceRpcs)[number]
      | (typeof KinUiRpcs)[number]
    )["_tag"]
  | GoalTag
  | DocTag,
  Kept
>;

const moved = new KinChatError({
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
  readonly [T in Tag]: () => T extends KinSubscriptionRpcTag
    ? Stream.Stream<never, KinChatError>
    : Effect.Effect<never, KinChatError>;
};
