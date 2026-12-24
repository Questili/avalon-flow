// offerLook.ts: an agent's change to how a record's pages look, and the owner's yes to it.
import {
  AvalonChatError,
  AvalonChatId,
  AvalonOrgId,
  type AvalonPersonId,
  AvalonWakeupId,
  AvalonWidgetId,
  AvalonWorkerId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { stringify } from "yaml";

import type { LookOf } from "../../../gendocs/recipe.ts";
import { putLook } from "../../../gendocs/recipeLabels.ts";
import { AvalonWorkspace, type CheckedRecipe } from "../../../gendocs/workspace.ts";
import { turnChat } from "../../../lead/Audience.ts";
import { AvalonLevelGate } from "../../../lead/LevelGate.ts";
import { ownerLevel } from "../../../people/AvalonAccess.ts";
import { type PrintLookPlan, sealPlans } from "../../../widgets/cardPlans.ts";
import type { Lead } from "../../../work/leadWork.ts";
import { turnOf } from "../../build/tools.ts";
import { resolveRecordRef } from "../../service/chatRefs.ts";
import type { PrintDocumentData } from "../layout.ts";
import { printsHere } from "../recordPdf.ts";
import { PRINT_TEMPLATE } from "../template.ts";
import { lookFor, lookOfPage, type Look } from "./looks.ts";

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

const laidOut = (data: PrintDocumentData) => `${JSON.stringify(data, null, 2)}\n`;

type Asked = {
  readonly record: string;
  readonly print?: string | undefined;
  readonly recipe?: string | undefined;
};

/** The page an agent names by its record: what it holds, and the look it has or would get. */
export const lookAsked = Effect.fn("SpaceLooks.asked")(function* (lead: Lead, input: Asked) {
  const { orgId, asker } = yield* turnOf(lead, "avalon_document", input);
  if (!asker.owner) return yield* invalid("Only an owner can change how pages look.");
  const prints = yield* printsHere;
  const ref = yield* resolveRecordRef(orgId, input.record);
  if (Option.isNone(prints) || ref === undefined)
    return yield* invalid(`There is no record "${input.record}" to change the page of.`);
  const people = [{ _tag: "person" as const, orgId, personId: asker.personId }];
  const read = (look?: Look) =>
    prints.value.lookedAt(
      people,
      {
        orgId,
        space: ref.space,
        record: ref.id,
        ...(input.print === undefined ? {} : { variant: input.print }),
      },
      look,
    );
  const page = yield* read();
  const has = yield* lookOfPage(yield* AvalonWorkspace, orgId, page.space, page.page, undefined);
  const name =
    input.recipe ??
    has?.name ??
    `${`${page.space}-${page.page}`
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, "-")
      .slice(0, 35)
      .replace(/-$/, "")}-look`;
  const front = stringify({
    name,
    kind: "look",
    title: `${page.label} look`.slice(0, 60),
    description: `How ${page.label} pages look.`.slice(0, 300),
    space: page.space,
    page: page.page,
  });
  const looks = yield* (yield* AvalonWorkspace).recipes(AvalonOrgId.make(orgId));
  return {
    name,
    page,
    /** The page as this change would print it, or why it wouldn't. */
    drawn: (change: CheckedRecipe) =>
      lookFor([change.recipe], page.space, page.page) === undefined
        ? Effect.succeed(
            `its RECIPE.md isn't for this record's page: space ${page.space}, page ${page.page}`,
          )
        : Effect.map(read({ orgId, name, commit: change.commit }), ({ drawn }) => drawn!),
    /** What the folder starts with: the look there is, else the plain page. */
    files: {
      "in/page.json": laidOut(page.data),
      ...(looks.some((one) => one.name === name)
        ? {}
        : {
            [`recipes/${name}/RECIPE.md`]: `---\n${front}---\n`,
            [`recipes/${name}/template.typ`]: PRINT_TEMPLATE,
          }),
    },
  };
});

/** What an agent is told about a look's folder, instead of all a recipe can be. */
export const LOOK_GUIDE = `recipes/<name>/template.typ lays out the page in Typst 0.15, with no packages or network. It reads json("/inputs.json"): in/page.json is that data for this record, and the template there shows every key, any of which can be null or empty on another record.
Change only how it looks. Everything the data says is printed as given, a label right before its value and a row's cells side by side, with no number of your own. Only a whole amount's zero cents may go. The logo is image("files/" + d.company.logo). Fonts: Poppins, Mukta, Libertinus Serif, New Computer Modern, DejaVu Sans Mono, or a font file in the folder.
In RECIPE.md, without page it is for every page of that Space, and without space for every Space. If recipes/ holds their older design, take the look from it.`;

const pagesOf = ({ space, page }: LookOf, label: string, spaceName: string) =>
  page !== null
    ? `${label} pages`
    : space !== null
      ? `every page in ${spaceName}`
      : "every page your Spaces print";

/** Puts the owner's yes under the preview, sealed to exactly what it showed. */
export const offerLook = Effect.fn("SpaceLooks.offer")(function* (
  lead: Lead,
  asked: Effect.Success<ReturnType<typeof lookAsked>>,
  { recipe, commit }: CheckedRecipe,
  jobId: AvalonWorkerId,
) {
  const chat = yield* turnChat(lead);
  if (chat === undefined) return yield* invalid("There is no chat here to put the card in.");
  const orgId = AvalonOrgId.make(lead.orgId);
  const chatId = AvalonChatId.make(chat.chatId);
  const sql = yield* SqlClient.SqlClient;
  const gate = yield* AvalonLevelGate;
  yield* (yield* AvalonWorkspace).offerLook(orgId, recipe.name, commit);
  const older = yield* sql<{ id: string }>`SELECT p.widget_id AS id
    FROM avalon_card_plans p JOIN avalon_widgets w USING (org_id, chat_id, widget_id)
    WHERE p.org_id = ${orgId} AND p.chat_id = ${chatId} AND w.closed_at IS NULL
      AND json_extract(p.plan_json, '$.kind') = 'print_look'
      AND json_extract(p.plan_json, '$.recipe') = ${recipe.name}`;
  const { label, spaceName, title } = asked.page;
  const plan: PrintLookPlan = { kind: "print_look", recipe: recipe.name, tree: commit, jobId };
  const posted = yield* gate.ask(
    { ...lead, wakeupId: AvalonWakeupId.make(lead.wakeupId) },
    {
      chatId,
      clientMessageId: `print-look:${lead.wakeupId}:${commit}`,
      question: `Use this look for ${pagesOf(recipe.look!, label, spaceName)}?`,
      detail: `The preview is ${title}. What already went out keeps the look it had.`,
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
  const replaced = older
    .map(({ id }) => AvalonWidgetId.make(id))
    .filter((id) => id !== posted.widgetId);
  if (replaced.length > 0) yield* gate.closeReplaced(lead, replaced, posted.widgetId);
});

/** An owner's tap on that card. Whoever taps is asked again whether they are an owner. */
export const takeLook = Effect.fn("SpaceLooks.take")(function* (
  tap: { readonly orgId: AvalonOrgId; readonly personId: AvalonPersonId },
  { recipe, tree, jobId }: PrintLookPlan,
) {
  const { orgId, personId } = tap;
  const workspace = yield* Effect.serviceOption(AvalonWorkspace);
  if (Option.isNone(workspace))
    return yield* new AvalonChatError({
      reason: "unavailable",
      message: "Looks are unavailable right now.",
    });
  if (!(yield* ownerLevel(orgId, personId)))
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "Only an owner can change how pages look.",
    });
  const put = yield* putLook(orgId, recipe, tree, personId).pipe(
    Effect.provideService(AvalonWorkspace, workspace.value),
  );
  if (put._tag === "refused")
    return { title: "Nothing changed", text: `Nothing changed: ${put.reason}.`, refused: true };
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  yield* sql`UPDATE avalon_doc_jobs SET collected_at = ${now}, removed_at = ${now}
    WHERE org_id = ${orgId} AND worker_id = ${jobId}`;
  yield* workspace.value.discard(orgId, AvalonWorkerId.make(jobId));
  return { title: "In use", text: "Undo it, or go back to plain pages, in Manage under Versions." };
});
