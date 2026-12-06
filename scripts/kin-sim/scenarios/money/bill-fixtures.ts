import {
  KIN_DEFAULT_HOME_CURRENCY,
  type KinBillRow,
  type KinBillsListResult,
} from "@t3tools/contracts";

import * as DateTime from "effect/DateTime";

import { billList, replace } from "./fixtures.ts";

const batchId = "sim-paper-week";
const addedAt = "2026-12-02T09:00:00.000Z";
export const batchRoute = `money?bills=${batchId}`;
const sceneFile = {
  attachmentId: "sim-paper-bill",
  chatId: "sim-previous-finance-chat",
  messageId: "sim-paper-bills-message",
  mimeType: "application/pdf",
  name: "Cedar-copyshop-december.pdf",
};
const common = { batchId, addedAt, file: sceneFile };
const read = {
  ...common,
  sha256: "1".repeat(64),
  state: "read",
  read: {
    vendor: "Cedar Copyshop",
    date: "2026-12-01",
    currency: KIN_DEFAULT_HOME_CURRENCY,
    amount: "1245.00",
    number: "SIM-COPY-51",
  },
  expense: { key: "E-61", rev: 1, title: "Printed sample pack", state: "done" },
} satisfies typeof KinBillRow.Encoded;
const unread = {
  ...common,
  file: { ...sceneFile, name: "Moss-paperworks-unreadable.pdf" },
  sha256: "2".repeat(64),
  state: "unreadable",
  read: { vendor: "Moss Paperworks", amount: "382.00", currency: KIN_DEFAULT_HOME_CURRENCY },
  problem: "The amount is clear but the date is not.",
} satisfies typeof KinBillRow.Encoded;

export function batchRules(state: "mixed" | "dismissed" | "many") {
  const bills = state === "dismissed" ? [] : [read, unread];
  const summary = {
    batchId,
    addedAt,
    addedBy: "kin-default-owner",
    chatId: sceneFile.chatId,
    widgetId: "sim-paper-bills-widget",
    bills: bills.length,
    states: {
      read: bills.length ? 1 : 0,
      unreadable: bills.length ? 1 : 0,
      reading: 0,
      kept: 0,
      dropped: 0,
      duplicate: 0,
    },
  } satisfies (typeof KinBillsListResult.Encoded)["batches"][number];
  if (state === "many")
    return [
      {
        ...replace(
          billList,
          {
            batches: [
              {
                ...summary,
                addedAt: DateTime.formatIso(
                  DateTime.subtract(DateTime.makeUnsafe(addedAt), { days: 50 }),
                ),
              },
            ],
            bills: [],
            next: 51,
          } satisfies typeof KinBillsListResult.Encoded,
          { cursor: 50, needsFirst: true },
        ),
        id: "money-bill-batches-earlier",
      },
      replace(
        billList,
        {
          batches: Array.from({ length: 50 }, (_, i) => ({
            ...summary,
            batchId: `sim-paper-week-${i + 1}`,
            addedAt: DateTime.formatIso(
              DateTime.subtract(DateTime.makeUnsafe(addedAt), { days: i }),
            ),
          })),
          bills: [],
          next: 50,
        } satisfies typeof KinBillsListResult.Encoded,
        { needsFirst: true },
      ),
    ];
  return [
    {
      ...replace(
        billList,
        { batches: [summary], bills } satisfies typeof KinBillsListResult.Encoded,
        { batchId },
      ),
      id: "money-bill-batch-detail",
    },
    replace(billList, {
      batches: [summary],
      bills: [],
    } satisfies typeof KinBillsListResult.Encoded),
  ];
}
