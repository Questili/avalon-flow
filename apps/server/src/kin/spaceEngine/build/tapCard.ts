import {
  KinChatError,
  KinChatId,
  KinWakeupId,
  KinWidgetId,
  type KinOrgId,
  type KinPersonId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { turnChat } from "../../lead/Audience.ts";
import { KinLevelGate } from "../../lead/LevelGate.ts";
import { ownerLevel } from "../../people/KinAccess.ts";
import { sealPlans } from "../../widgets/cardPlans.ts";
import type { Lead } from "../../work/leadWork.ts";
import type { Cmd } from "../types.ts";
import { SpaceBuildHost } from "./build.ts";

export type SpaceActCardPlan = {
  readonly kind: "space_act";
  readonly personId: KinPersonId;
  readonly requestId: string;
  readonly commands: ReadonlyArray<Cmd>;
};

const offNow = new KinChatError({
  reason: "unavailable",
  message: "Spaces are unavailable right now.",
});

/** Puts a Space write that touches tap-gated fields, moves or posted money in front of a person. */
export const postActTapCard = Effect.fn("SpaceActCard.post")(function* (
  lead: Lead,
  orgId: KinOrgId,
  personId: KinPersonId,
  shown: {
    readonly requestId: string;
    readonly commands: ReadonlyArray<Cmd>;
    readonly question: string;
    readonly detail: string;
    readonly yes: string;
  },
) {
  const chat = yield* turnChat(lead);
  if (chat === undefined) return { posted: false as const };
  const sql = yield* SqlClient.SqlClient;
  const gate = yield* KinLevelGate;
  const chatId = KinChatId.make(chat.chatId);
  const { requestId, commands, question, detail, yes } = shown;
  yield* gate.ask(
    { ...lead, wakeupId: KinWakeupId.make(lead.wakeupId) },
    {
      chatId,
      clientMessageId: `space-act:${requestId}`,
      question,
      detail,
      options: [
        { label: yes, kind: "yes" as const },
        { label: "Not now", kind: "no" as const },
      ],
    },
    (widget) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        sealPlans({
          orgId,
          chatId,
          widgetId: KinWidgetId.make(widget.widgetId),
          now,
          plans: [
            {
              optionId: "option-1",
              plan: { kind: "space_act" as const, personId, requestId, commands },
            },
          ],
        }),
      ).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  );
  return { posted: true as const, card: `${question}\n${detail}` };
});

type SealedCmd =
  | {
      readonly do: "add";
      readonly kind: string;
      readonly as?: string | undefined;
      readonly with: Readonly<Record<string, unknown>>;
      readonly notSameAs?: ReadonlyArray<string> | undefined;
    }
  | {
      readonly do: "edit";
      readonly id: string;
      readonly rev?: number | undefined;
      readonly with: Readonly<Record<string, unknown>>;
    }
  | {
      readonly do: "move";
      readonly id: string;
      readonly rev?: number | undefined;
      readonly by: string;
      readonly with?: Readonly<Record<string, unknown>> | undefined;
    }
  | { readonly do: "reverse"; readonly id: string };

const toCmd = (cmd: SealedCmd): Cmd => {
  if (cmd.do === "add")
    return {
      do: "add",
      kind: cmd.kind,
      with: cmd.with,
      ...(cmd.as === undefined ? {} : { as: cmd.as }),
      ...(cmd.notSameAs === undefined ? {} : { notSameAs: cmd.notSameAs }),
    };
  if (cmd.do === "edit")
    return {
      do: "edit",
      id: cmd.id,
      with: cmd.with,
      ...(cmd.rev === undefined ? {} : { rev: cmd.rev }),
    };
  if (cmd.do === "move")
    return {
      do: "move",
      id: cmd.id,
      by: cmd.by,
      ...(cmd.rev === undefined ? {} : { rev: cmd.rev }),
      ...(cmd.with === undefined ? {} : { with: cmd.with }),
    };
  return { do: "reverse", id: cmd.id };
};

/** A person's tap on a Space write card. Re-checks their access and runs the sealed commands once. */
export const actFromCard = Effect.fn("SpaceActCard.act")(function* (
  tap: { readonly orgId: KinOrgId; readonly personId: KinPersonId },
  plan: {
    readonly personId: KinPersonId;
    readonly requestId: string;
    readonly commands: ReadonlyArray<SealedCmd>;
  },
) {
  const build = yield* SpaceBuildHost;
  if (build === undefined) return yield* offNow;
  const { orgId, personId } = tap;
  const owner = yield* ownerLevel(orgId, personId);
  if (!owner && personId !== plan.personId)
    return {
      title: "Nothing saved",
      text: "Only the person who asked or an owner can confirm this.",
      refused: true as const,
    };
  const who = yield* build.store.who(orgId, { id: personId, owner });
  const done = yield* build.store.act(orgId, who, {
    requestId: plan.requestId,
    via: "tap",
    commands: plan.commands.map(toCmd),
  });
  if ("ok" in done) {
    const n = done.wrote.length;
    return {
      title: "Saved",
      text: n === 1 ? "Saved 1 record." : `Saved ${n} records.`,
    };
  }
  if ("ask" in done)
    return {
      title: "Nothing saved",
      text: "It looks like one that is already here.",
      refused: true as const,
    };
  return {
    title: "Nothing saved",
    text: done.no,
    refused: true as const,
  };
});
