import { KinPersonId, type KinChoiceCardState, type KinSendCard } from "@t3tools/contracts";
import type { SimRule, SimScenario } from "../../types.ts";
import { at, backlogScene } from "./fixtures.ts";

export const choiceQuestion = "When should the printer collect the proofs?";
export const choiceOptions = [
  { optionId: "thursday", label: "Thursday afternoon" },
  { optionId: "friday", label: "Friday morning" },
] as const;

const owner = KinPersonId.make("kin-default-owner");
export const decidedBy = { personId: owner, name: "Rhea Kapoor" };
export const picked = (optionId: string): KinChoiceCardState["answer"] => ({
  optionId,
  personId: owner,
  via: "tap",
  emoji: null,
  answeredAt: at,
});

type ChoiceScene = Pick<SimScenario, "covers" | "steps" | "settle" | "webProof"> & {
  readonly rules?: ReadonlyArray<SimRule>;
  readonly as?: SimScenario["as"];
  readonly chat?: "chief" | "finance";
  readonly state?: Partial<KinChoiceCardState>;
  readonly closed?: boolean;
  readonly awaitsOwner?: boolean;
};

export function choiceScene(
  name: string,
  title: string,
  { state, closed, awaitsOwner, ...scene }: ChoiceScene,
) {
  return backlogScene(name, title, {
    ...scene,
    messages: [{ body: "" }],
    cards: [
      {
        row: 0,
        widget: {
          type: "choice",
          awaiting: awaitsOwner === true ? [owner] : [],
          closedAt: closed === true ? at : null,
          state: {
            question: choiceQuestion,
            detail: "The clinic can check the finish on either day.",
            options: choiceOptions,
            answer: null,
            untilAnswered: true,
            ...state,
          } satisfies KinChoiceCardState,
        },
      },
    ],
  });
}

export const sendQuestion = "Send the updated print delivery details?";
export const sendOptions = [
  { optionId: "send", label: "Confirm", kind: "yes" },
  { optionId: "cancel", label: "Do not send", kind: "no" },
] as const;

export function sendCard(
  name: string,
  title: string,
  {
    mail,
    answer,
    ...scene
  }: Omit<ChoiceScene, "state"> & {
    readonly mail?: Partial<KinSendCard>;
    readonly answer?: KinChoiceCardState["answer"];
  },
) {
  return choiceScene(name, title, {
    ...scene,
    state: {
      question: sendQuestion,
      detail: null,
      options: sendOptions,
      answer: answer ?? null,
      send: {
        service: "Studio mail",
        action: "email",
        from: "studio@ambermill.example",
        to: ["print@mockypress.example"],
        cc: [],
        subject: "Collection time for the new proofs",
        body: "Hi there,\n\nPlease have the matte paper proofs ready from 3:30 on Thursday.\n\nThanks,\nAmbermill",
        attachments: [],
        outcome: null,
        ...mail,
      },
    },
  });
}
