import { postAttachments } from "../../../scenarios/chat-messages/attachment-fixtures.ts";
import { KinBillsListResult, KinPulseEvent } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import {
  inbox,
  inboxRows,
  printableGroup,
  reject,
  replace,
  seedFor,
  snapshot,
} from "../../../scenarios/chat-shell/fixture.ts";
import { attentionCount, attentionRecordAside } from "../../../scenarios/other/attention.ts";
import type { SimHandle, SimRule } from "../../../types.ts";
import type { PhoneOverride } from "../chat-shell.ts";
import {
  bills,
  org,
  readOwnerAccess,
  recipe,
  scrollTo,
  scrollToLabel,
  steps,
  tap,
  tapLabel,
  waitFor,
} from "./recipe.ts";

const record = "INV-1";
const billing = "Ambermill print proofs.pdf";
const inkPhoto = "Ambermill paper invoice.png";
const batchId = "sim-ambermill-bills";
const batch = bills + "?batch=" + batchId;
const at = "2026-12-06T09:05:00.000Z";
const listBills = "kin.bills.list";
const decodeBills = Schema.decodeUnknownSync(KinBillsListResult);
const billBatch =
  (dismissed: boolean, picture = false) =>
  async (sim: SimHandle) => {
    const { agents, people } = await seedFor(sim);
    const { homeCurrency } = await readOwnerAccess(sim);
    if (!homeCurrency) throw new Error("The fixture team has no default bill currency");
    const chatId = agents.finance!.ownerChatId;
    const photo = picture ? await postAttachments(sim, [inkPhoto], "") : null;
    const attachment = photo?.attachments?.[0];
    if (picture && (!photo || !attachment || attachment.type !== "image"))
      throw new Error("No invented invoice photo was posted to the fixture");
    const rows = [
      {
        name: billing,
        state: "unreadable",
        read: {},
        problem: "The printed amount was too faint.",
      },
      { name: "Ambermill bindery.pdf", state: "reading", read: {} },
      {
        name: "Ambermill card stock.pdf",
        state: "read",
        read: {
          vendor: "Ambermill paper",
          amount: "42.00",
          currency: homeCurrency,
          date: "2026-12-06",
        },
        expense: { key: "EXP-1", rev: 1, title: "Ambermill card stock", state: "open" },
      },
    ].map((row, index) => ({
      ...row,
      batchId,
      addedAt: at,
      sha256: String(index + 1).repeat(64),
      file: {
        attachmentId: "sim-bill-" + index,
        name: row.name,
        mimeType: "application/pdf",
        chatId,
        messageId: "sim-bill-list",
      },
    }));
    const billRows =
      photo && attachment
        ? [
            {
              ...rows[0]!,
              name: inkPhoto,
              file: {
                attachmentId: attachment.id,
                name: inkPhoto,
                mimeType: "image/png",
                chatId: photo.chatId,
                messageId: photo.messageId,
              },
            },
            ...rows.slice(1),
          ]
        : rows;
    await sim.addRule(
      replace(
        listBills,
        decodeBills({
          batches: [
            {
              batchId,
              addedBy: people.owner!.personId,
              addedAt: at,
              chatId,
              widgetId: "sim-bill-widget",
              bills: dismissed ? 0 : 3,
              states: {
                reading: dismissed ? 0 : 1,
                read: dismissed ? 0 : 1,
                kept: 0,
                dropped: 0,
                duplicate: 0,
                unreadable: dismissed ? 0 : 1,
              },
            },
          ],
          bills: dismissed ? [] : billRows,
        }),
      ),
    );
  };
const billRulesHit = [listBills + ":replace"];
const dismissBill = "Dismiss: " + billing;
const billBatchRecipe = {
  setup: billBatch(false),
  ruleHits: billRulesHit,
};
const look = steps(
  waitFor("Money"),
  tap("Money"),
  scrollToLabel("To look at"),
  tapLabel("To look at"),
);
const pulseMethod = "kin.pulse.subscribe";
const pulseCodec = Schema.toCodecJson(KinPulseEvent);
const encodePulse = Schema.encodeUnknownSync(pulseCodec);
const decodePulse = Schema.decodeUnknownSync(pulseCodec);
const wirePulse = (rule: SimRule): SimRule =>
  rule.match.method === pulseMethod && rule.action.kind === "replace"
    ? { ...rule, action: { ...rule.action, value: encodePulse(rule.action.value) } }
    : rule;
const moneyRules = (attentionCount(1).rules ?? []).map(wirePulse);
const moneySnapshot = moneyRules.find((rule) => rule.match.method === pulseMethod)?.action;
if (moneySnapshot?.kind !== "replace") throw new Error("No seeded attention snapshot");
const money = decodePulse(moneySnapshot.value);
if (money._tag !== "snapshot") throw new Error("Expected an attention snapshot");
const fact = money.read.facts[0]!;
const pending = "The print workshop is still waiting on this deposit";
const showAlongside = (text: string, alongside: string) => ({
  text,
  alongside: [{ text: alongside, inViewport: true as const }],
});
const asideRules = attentionRecordAside.rules
  .filter((rule) => rule.match.method === pulseMethod)
  .map(wirePulse);
const readOnlyFact = replace(
  pulseMethod,
  encodePulse({
    ...money,
    read: {
      ...money.read,
      facts: [
        {
          ...fact,
          subject: { kind: "agent", key: "print-watch", title: "Print monitoring needs attention" },
        },
      ],
    },
  }),
);
const scroll = (text: string) => ({ text, scroll: "down" as const });
const setAside = org + "/work/" + record;

export const collectionRecipes: Readonly<Record<string, PhoneOverride>> = {
  "bills.picture": recipe(
    batch,
    {
      text: `Open ${inkPhoto}`,
      type: "Button",
      exact: true,
      rendered: { component: "ExpoImage" },
      scroll: "down",
    },
    { setup: billBatch(false, true), ruleHits: billRulesHit },
  ),
  "bills.many": recipe(batch, showAlongside(billing, "Read again"), billBatchRecipe),
  "bills.all-dismissed": recipe(batch, "Every bill added that day was dismissed.", {
    setup: billBatch(true),
    ruleHits: billRulesHit,
  }),
  "bills.action-problem": recipe(batch, "The paper bill couldn't be dismissed.", {
    ...billBatchRecipe,
    rules: null,
    setup: async (sim) => {
      await billBatch(false)(sim);
      await sim.addRule(
        reject("kin.bills.dismiss", "invalid_state", "The paper bill couldn't be dismissed."),
      );
    },
    ruleHits: [...billRulesHit, "kin.bills.dismiss:invalid_state"],
    steps: steps(scrollTo(dismissBill), tap(dismissBill)),
  }),
  "attention.item": recipe("kin", pending, { rules: moneyRules, steps: look }),
  "attention.item-no-open": recipe(
    "kin",
    {
      text: "Print monitoring needs attention",
      type: "StaticText",
      alongside: [{ text: pending }],
    },
    {
      rules: [readOnlyFact],
      steps: look,
    },
  ),
  "attention.section": recipe("kin", showAlongside("Needs attention", pending), {
    rules: moneyRules,
    steps: look,
  }),
  "attention.aside-note": recipe(setAside, scroll("Set aside until lifted"), { rules: asideRules }),
  "attention.aside-liftable": recipe(
    setAside,
    { text: "Set aside until lifted", type: "Button", scroll: "down" },
    {
      rules: asideRules,
    },
  ),
  "attention.undo-aside": recipe(
    "kin",
    { text: "Undo", type: "Button", alongside: [{ text: "Set aside until lifted" }] },
    {
      rules: asideRules,
      steps: steps(...look, scrollToLabel("Handled"), tapLabel("Handled")),
    },
  ),
  "avatar.kinds": recipe(
    "kin",
    {
      text: "Ambermill proof planning",
      alongside: [
        { text: "Chief of staff", inViewport: true },
        { text: "Zoya Sheikh", inViewport: true },
      ],
      rendered: { host: "RNSVGPath" },
      scroll: "down",
    },
    {
      setup: async (sim) => {
        const seed = await seedFor(sim);
        const group = await printableGroup(sim, "Ambermill proof planning");
        const pair = (await sim.rpc("owner", "kin.chats.withPerson", {
          personId: seed.people.zoya!.personId,
        })) as { readonly chatId: string };
        const ids = [seed.agents.chief!.ownerChatId, pair.chatId, group];
        const rows = await inboxRows(sim);
        const chosen = ids.map((id) => rows.find((row) => row.chatId === id));
        if (chosen.some((row) => row === undefined))
          throw new Error("Expected inventoried agent, person and group rows");
        await sim.addRule(
          replace(
            inbox,
            snapshot(
              chosen.map((row) => ({
                ...row!,
                preview: "The print proofs are ready.",
                sentAt: at,
                unread: 1,
              })),
            ),
          ),
        );
      },
      ruleHits: [inbox + ":replace"],
    },
  ),
};
