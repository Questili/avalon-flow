// offerLook.ts: an owner asks an agent for a look, sees a record of theirs in it, and says yes with a tap.
import {
  AvalonChatError,
  AvalonChatId,
  type AvalonOrgId,
  type AvalonPersonId,
  AvalonWakeupId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import { AvalonWorkerId } from "@t3tools/contracts/avalonLead";
import { stableStringify } from "@t3tools/shared/relaySigning";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { fileTaken } from "../../gendocs/agentFiles.ts";
import { type DocumentResult, type RecordInput, requesterOf } from "../../gendocs/leadDocuments.ts";
import { turnChat } from "../../lead/Audience.ts";
import { AvalonLevelGate } from "../../lead/LevelGate.ts";
import { isOrgPaused } from "../../lead/orgState.ts";
import { ownerLevel } from "../../people/AvalonAccess.ts";
import { REFUSAL_WORDS } from "../../refusalWords.ts";
import { shortHash } from "../../shortHash.ts";
import { plansOf, type PrintLookPlan, sealPlans } from "../../widgets/cardPlans.ts";
import { setPrintLook } from "../../work/companyProfile.ts";
import { CodingAgentTap } from "../../work/keyCall.ts";
import { leadTool } from "../../work/leadWork.ts";
import { turnOf } from "../build/tools.ts";
import { resolveRecordRef } from "../service/chatRefs.ts";
import { lookRefusal } from "./look.ts";
import { printsHere } from "./recordPdf.ts";

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const denied = (message: string) => new AvalonChatError({ reason: "not_allowed", message });

/** This chat's open cards for a look of this kind's page, newest first. */
const openCards = Effect.fn("SpaceLooks.openCards")(function* (
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  kind: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: AvalonWidgetId }>`SELECT p.widget_id AS id
    FROM avalon_card_plans p JOIN avalon_widgets w USING (org_id, chat_id, widget_id)
    WHERE p.org_id = ${orgId} AND p.chat_id = ${chatId} AND w.closed_at IS NULL
      AND json_extract(p.plan_json, '$.kind') = 'print_look'
      AND json_extract(p.plan_json, '$.of') = ${kind}
    ORDER BY p.created_at DESC, w.rowid DESC`;
  return yield* Effect.forEach(rows, ({ id }) =>
    Effect.map(plansOf(orgId, id), (plans) => {
      const plan = plans.get("option-1");
      return { id, look: plan?.kind === "print_look" ? plan.look : undefined };
    }),
  );
});

/** `avalon_document` with `record` and `look`: what is given changes what the page has, or was last shown in. */
export const changeLook = leadTool("SpaceLooks.change", (lead, input: RecordInput) =>
  Effect.gen(function* () {
    const { record, look: asked = {}, print } = input;
    if (record === undefined || (input.recipe ?? input.file ?? input.doc) !== undefined)
      return yield* invalid("Nothing changed. look goes with record, and print to say which page.");
    const { orgId, asker, own } = yield* turnOf(lead, "avalon_document", input);
    if (yield* isOrgPaused(orgId)) return yield* denied(REFUSAL_WORDS.paused);
    if (!asker.owner || !own)
      return yield* denied("Only an owner who asks for it here can change how pages look.");
    const chat = yield* turnChat(lead);
    const prints = yield* printsHere;
    const ref = yield* resolveRecordRef(orgId, record);
    if (ref === undefined || chat === undefined || Option.isNone(prints))
      return yield* invalid(
        `There is no record "${record}" to show it on. space_find finds its id.`,
      );
    const people = [{ _tag: "person" as const, orgId, personId: asker.personId }];
    const at = {
      orgId,
      space: ref.space,
      record: ref.id,
      ...(print === undefined ? {} : { variant: print }),
    };
    const page = yield* prints.value.lookPage(people, at);
    const chatId = AvalonChatId.make(chat.chatId);
    const older = yield* openCards(orgId, chatId, page.kind);
    const has = older[0]?.look ?? page.look ?? {};
    if (Object.keys(asked).length === 0)
      return {
        recipe: null,
        documents: [],
        look: has,
        next: "This is its look now. Give only what should change.",
      } satisfies typeof DocumentResult.Type;

    const look = { ...has, ...asked };
    const refusal = lookRefusal(look, page.brand);
    if (refusal !== undefined) return yield* invalid(`Nothing changed: ${refusal}.`);
    const drawn = yield* prints.value.preview(people, at, look);
    if (typeof drawn === "string")
      return yield* invalid(`Nothing changed: the page couldn't be drawn in it. ${drawn}`);
    const seal = shortHash([page.kind, stableStringify(look)].join("\n"), 12);
    const title = `Preview: ${page.label} look`;
    const documents = yield* fileTaken(
      lead,
      { ...input, title },
      yield* requesterOf(lead, input.sourceEventId),
      [{ ...drawn, name: `${page.label} look preview.pdf` }],
      {
        jobId: AvalonWorkerId.make(`look-${shortHash(`${lead.wakeupId}:${ref.id}:${seal}`, 32)}`),
        docOrigin: () => `look-preview:${page.kind}`,
        title: () => title,
        summary: `${page.title} in a look that isn't in use yet`,
        sensitive: true,
      },
    );

    const sql = yield* SqlClient.SqlClient;
    const gate = yield* AvalonLevelGate;
    const plan: PrintLookPlan = { kind: "print_look", of: page.kind, look };
    const posted = yield* gate.ask(
      { ...lead, wakeupId: AvalonWakeupId.make(lead.wakeupId) },
      {
        chatId,
        clientMessageId: `print-look:${lead.wakeupId}:${seal}`,
        question: `Use this look for ${page.label} pages?`,
        detail: `The preview is ${page.title}. ${
          page.keeps === "never"
            ? "All of them print in it, older ones too."
            : `Any that already went out keep the look they had${page.keeps === "this" ? ", this one too" : ""}.`
        }${page.hasLogo ? " Check your logo is easy to see on it." : ""}`,
        options: [
          { label: "Use it", kind: "yes" as const },
          { label: "Not now", kind: "no" as const },
        ],
      },
      (widget) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          sealPlans({
            orgId,
            chatId,
            widgetId: AvalonWidgetId.make(widget.widgetId),
            now,
            plans: [{ optionId: "option-1", plan }],
          }),
        ).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
    );
    const replaced = older.map((one) => one.id).filter((id) => id !== posted.widgetId);
    if (replaced.length > 0) yield* gate.closeReplaced(lead, replaced, posted.widgetId);
    return {
      recipe: null,
      documents,
      sensitive: true,
      look,
      next: "The preview and its card are in the chat. Say in one line that it is there to look at. Only their tap on Use it puts it in use: never say it is.",
    } satisfies typeof DocumentResult.Type;
  }),
);

/** An owner's own tap on that card. Whoever taps is asked again whether they are an owner. */
export const takeLook = Effect.fn("SpaceLooks.take")(function* (
  { orgId, personId }: { readonly orgId: AvalonOrgId; readonly personId: AvalonPersonId },
  { of, look }: PrintLookPlan,
) {
  if ((yield* CodingAgentTap) !== undefined || !(yield* ownerLevel(orgId, personId)))
    return yield* denied("Only an owner can put a look in use, by tapping its card.");
  yield* setPrintLook(orgId, personId, of, { look });
  return {
    title: "In use",
    text: "To print plain pages again, open the Space's Manage, Versions.",
  };
});
