import {
  EnvironmentId,
  AvalonListId,
  AvalonOrgId,
  AvalonRecordId,
  type AvalonRecordDetail,
} from "@t3tools/contracts";
import { avalonInvoiceView } from "@t3tools/client-runtime/avalon/avalonInvoices";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonInvoiceFigures, AvalonInvoicePayments } from "./AvalonInvoice";

// Invented company, bank and amounts only.
const target = { environmentId: EnvironmentId.make("env-1"), orgId: AvalonOrgId.make("org-1") };
const now = new Date("2026-11-20T10:00:00Z");
const inr = (minor: number) => ({ minor, currency: "INR" });
const invoice = (patch: Partial<AvalonRecordDetail>) =>
  ({
    recordId: AvalonRecordId.make("rec-inv"),
    orgId: target.orgId,
    key: "INV-8",
    title: "Website build",
    state: "waiting",
    list: AvalonListId.make("invoices"),
    amount: inr(95_000_00),
    balance: inr(95_000_00),
    received: inr(0),
    fields: {},
    links: [],
    payments: [],
    changes: [],
    notes: "",
    bankKnown: { through: "2026-10-31" },
    ...patch,
  }) as unknown as AvalonRecordDetail;

describe("an invoice's page", () => {
  it("reads as not recorded as paid, and each payment says where it came from", async () => {
    const names = { people: new Map([["rhea", "Rhea"]]), agents: new Map() };
    const unpaid = avalonInvoiceView(invoice({}), null, now, names);
    const part = avalonInvoiceView(
      invoice({
        balance: inr(45_000_00),
        received: inr(50_000_00),
        payments: [
          {
            paymentId: "p1",
            amount: inr(30_000_00),
            paidOn: "2026-10-12",
            note: "",
            recordedAt: "2026-10-12T00:00:00.000Z",
            voidedAt: null,
            source: { _tag: "statement" },
          },
          {
            paymentId: "p2",
            amount: inr(20_000_00),
            paidOn: "2026-11-18",
            note: "",
            recordedAt: "2026-11-18T00:00:00.000Z",
            voidedAt: null,
            source: { _tag: "person", personId: "rhea" },
          },
        ] as never,
      }),
      null,
      now,
      names,
    );
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonInvoiceFigures invoice={unpaid} />
        <AvalonInvoiceFigures invoice={part} />
        <AvalonInvoicePayments
          {...target}
          itemKey={"INV-8" as never}
          invoice={part}
          actions={{ busy: false, makeReceipt: async () => undefined } as never}
          canPay={false}
          busy={false}
          onTakeBack={() => {}}
          onOpenDoc={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(page.getByText("Not recorded as paid. Bank known to Oct 31."))
      .toBeVisible();
    await expect
      .element(page.getByText("The rest isn't recorded as paid. Bank known to Oct 31."))
      .toBeVisible();
    await expect.element(page.getByText(/from the bank statement$/)).toBeVisible();
    await expect.element(page.getByText(/recorded by Rhea$/)).toBeVisible();
  });
});
