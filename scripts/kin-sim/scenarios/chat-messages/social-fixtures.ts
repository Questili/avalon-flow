import type { KinSocialCardPost, KinSocialWeekCard } from "@t3tools/contracts";
import type { SimRule, SimScenario } from "../../types.ts";
import { at, backlogScene } from "./fixtures.ts";

type Scene = Pick<SimScenario, "covers" | "steps" | "settle"> & {
  readonly rules?: ReadonlyArray<SimRule>;
};

export function socialPost(
  postId: string,
  caption: string,
  state: KinSocialCardPost["state"],
  extras?: Partial<KinSocialCardPost>,
): KinSocialCardPost {
  return {
    postId,
    caption,
    state,
    account: {
      accountId: "paper-social",
      platform: "linkedin",
      name: "Ambermill Studio",
      handle: "ambermill-studio",
      problem: null,
    },
    media: null,
    at,
    when: "Tue 1 Dec · 10:00 am",
    url: null,
    reason: null,
    undoUntil: null,
    ...extras,
  };
}

export function socialWeek(
  name: string,
  title: string,
  posts: ReadonlyArray<KinSocialCardPost>,
  scene: Scene & {
    readonly state?: Partial<KinSocialWeekCard>;
  },
) {
  const { state, ...options } = scene;
  return backlogScene(name, title, {
    ...options,
    messages: [{ body: "" }],
    cards: [
      {
        row: 0,
        widget: {
          type: "social_week",
          state: {
            text: title,
            groupId: "sim-social-studio",
            group: { kind: "own", label: "Ambermill Studio" },
            title,
            posts,
            digest: "sim-schedule-digest",
            confirmedAt: null,
            clientReview: null,
            replaced: false,
            ...state,
          } satisfies KinSocialWeekCard,
        },
      },
    ],
  });
}
