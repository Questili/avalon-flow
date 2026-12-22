import {
  EnvironmentId,
  formatAvalonWhen,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonImportApplied,
  type AvalonImportCheck,
  type AvalonImportMapping,
  type AvalonImportRuns,
  type AvalonImportUndone,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  runs: null as unknown,
  check: null as unknown as (...args: Array<unknown>) => unknown,
  apply: null as unknown as (...args: Array<unknown>) => unknown,
  undo: null as unknown as (...args: Array<unknown>) => unknown,
}));

vi.mock(import("./useAvalonImport"), () => ({
  useAvalonImportRuns: (() => ({
    state: { _tag: "ready", value: state.runs, stale: false },
    refresh: () => {},
  })) as never,
  useAvalonImportSend: (() => ({
    check: async (input: unknown) => ({ ok: true, value: state.check(input) }),
    apply: async (input: unknown) => ({ ok: true, value: state.apply(input) }),
    undo: async (batch: unknown) => ({ ok: true, value: state.undo(batch) }),
  })) as never,
}));

import "~/index.css";
import { render } from "../../test/render";
import { AvalonImportView } from "./AvalonImport";

// Invented company and clients only.
const rhea = AvalonPersonId.make("rhea");
const target = { environmentId: EnvironmentId.make("env-1"), orgId: AvalonOrgId.make("org-1") };
const names = { people: new Map([[rhea, "Rhea"]]), agents: new Map(), me: rhea, zone: "UTC" };

const proposal: AvalonImportCheck = {
  batch: "fabc",
  clientReview: "a".repeat(64),
  rows: 3,
  columns: [
    { header: "Company", sample: "Invented Kestrel Freight", target: "client.name" },
    { header: "Fax", sample: "Met at stand B12", target: "skip" },
  ],
  mapping: { columns: ["client.name", "skip"] },
  asks: { currency: false, dateFormat: false, dateExamples: [] },
  checked: false,
  will: { prospects: 0, clients: 0, contacts: 0, deals: 0 },
  matched: 0,
  matches: [],
  decide: [],
  stages: [],
  companyStages: [],
  homeCurrency: "EUR",
  ownersUnknown: 0,
  leftOut: [],
  more: 0,
  notImported: [],
  ready: false,
};
const checked: AvalonImportCheck = {
  ...proposal,
  mapping: { columns: ["client.name", "client.notes"] },
  checked: true,
  will: { prospects: 1, clients: 1, contacts: 0, deals: 0 },
  matched: 1,
  matches: [
    {
      source: "r2",
      name: "Invented Kestrel Freight",
      key: "C-1",
      existing: "Invented Kestrel Freight",
      by: "name",
      detail: "the same name",
      decision: "same",
      kept: [],
    },
  ],
  decide: [
    {
      source: "r3",
      name: "Invented Lumen Grove (Oslo)",
      rows: 1,
      candidates: [{ key: "C-2", name: "Invented Lumen Grove" }],
      decision: null,
    },
  ],
};
const applied: AvalonImportApplied = {
  batch: "fabc",
  added: { prospects: 1, clients: 1, contacts: 0, deals: 0 },
  matched: 1,
  filled: 0,
  leftOut: [],
  more: 0,
  noticed: { noNextStep: 0, datesPassed: 0 },
};
const undone: AvalonImportUndone = {
  batch: "fabc",
  removed: { clients: 2, contacts: 0, deals: 0, other: 0 },
  restored: 0,
  kept: [],
};

function setup() {
  state.runs = {
    runs: [
      {
        batch: "fold",
        file: "old-crm-companies.csv",
        by: rhea,
        at: "2026-11-12T09:00:00.000Z",
        added: { clients: 214, contacts: 61, deals: 0, other: 0 },
        undone: null,
      },
    ],
  } satisfies AvalonImportRuns;
  state.check = vi.fn((input: unknown) => {
    const { mapping, decisions } = input as {
      mapping?: AvalonImportMapping;
      decisions?: { clients?: { r3?: string } };
    };
    if (!mapping) return proposal;
    return decisions?.clients?.r3 === "new"
      ? {
          ...checked,
          clientReview: "b".repeat(64),
          decide: [{ ...checked.decide[0]!, decision: "new" }],
        }
      : checked;
  });
  state.apply = vi.fn(() => applied);
  state.undo = vi.fn(() => undone);
  return { check: state.check, apply: state.apply, undo: state.undo };
}

const pick = async (trigger: string, option: string) => {
  await userEvent.click(page.getByRole("combobox", { name: trigger }));
  await userEvent.click(page.getByRole("option", { name: option }));
};

describe("AvalonImportView", () => {
  it("picks a file, changes a column, decides a close name, imports, and undoes", async () => {
    const host = setup();
    await using screen = await render(
      <AvalonImportView {...target} directory={names as never} onOpenDeals={() => {}} />,
    );
    await expect
      .element(
        screen.getByText(
          `old-crm-companies.csv · Rhea · ${formatAvalonWhen(Date.parse("2026-11-12T09:00:00.000Z"), "date")} · 214 clients and 61 contacts`,
        ),
      )
      .toBeVisible();

    const file = new File(["Company,Fax\nInvented Kestrel Freight,x\n"], "old-crm.csv", {
      type: "text/csv",
    });
    await userEvent.upload(screen.getByLabelText("Choose a file"), file);
    await expect.element(screen.getByText("old-crm.csv · 3 rows")).toBeVisible();
    expect(host.check).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ mapping: expect.anything() }),
    );

    await pick("Fax Goes to", "Notes");
    await userEvent.click(screen.getByRole("button", { name: "Check 3 rows" }));
    expect(host.check).toHaveBeenLastCalledWith(
      expect.objectContaining({ mapping: { columns: ["client.name", "client.notes"] } }),
    );
    await expect.element(screen.getByText("What will happen")).toBeVisible();
    const importButton = screen.getByRole("button", { name: "Import", exact: true });
    await expect.element(importButton).toBeDisabled();

    await pick("Invented Lumen Grove (Oslo) Decide", "A new one");
    await expect.element(importButton).toBeEnabled();
    await userEvent.click(importButton);
    expect(host.apply).toHaveBeenCalledWith(
      expect.objectContaining({
        batch: "fabc",
        clientReview: "b".repeat(64),
        decisions: { clients: { r3: "new" } },
        mapping: { columns: ["client.name", "client.notes"] },
      }),
    );
    await expect
      .element(
        screen.getByText("1 prospect and 1 client are in Avalon Flow. 1 matched what you had."),
      )
      .toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Undo this import" }));
    expect(host.undo).toHaveBeenCalledWith("fabc");
    await expect.element(screen.getByText("Removed 2 clients.")).toBeVisible();
  });

  it("previews a new client instead of updating the only company with the same name", async () => {
    const host = setup();
    state.check = vi.fn((value: unknown) => {
      const input = value as {
        mapping?: AvalonImportMapping;
        decisions?: { clients?: { r2?: string } };
      };
      const create = input.decisions?.clients?.r2 === "new";
      return input.mapping === undefined
        ? { ...proposal, rows: 1 }
        : ({
            ...checked,
            rows: 1,
            mapping: input.mapping,
            will: { ...proposal.will, clients: create ? 1 : 0 },
            matched: create ? 0 : 1,
            matches: [
              { ...checked.matches[0]!, canCreate: true, decision: create ? "new" : "same" },
            ],
            decide: [],
            ready: true,
          } satisfies AvalonImportCheck);
    });
    await using screen = await render(
      <AvalonImportView {...target} directory={names as never} onOpenDeals={null} />,
    );
    const file = new File(["Company,Fax\nInvented Kestrel Freight,x\n"], "clients.csv");
    await userEvent.upload(screen.getByLabelText("Choose a file"), file);
    await userEvent.click(screen.getByRole("button", { name: "Check 1 row" }));
    const trigger = "Invented Kestrel Freight Matched by";
    await pick(trigger, "A new one");
    const additions = page.getByRole("listitem").filter({ hasText: "new clients" });
    await expect.element(additions.getByText("1", { exact: true })).toBeVisible();
    await pick(trigger, "Same company");
    expect(state.check).toHaveBeenLastCalledWith(
      expect.objectContaining({ decisions: { clients: { r2: "C-1" } } }),
    );
    await expect.element(additions.getByText("0", { exact: true })).toBeVisible();
    await pick(trigger, "A new one");
    await userEvent.click(screen.getByRole("button", { name: "Import", exact: true }));
    expect(host.apply).toHaveBeenCalledWith(
      expect.objectContaining({ decisions: { clients: { r2: "new" } } }),
    );
  });

  it("requires an explicit amount for an ambiguous deal and applies only the last checked choice", async () => {
    const host = setup();
    const mapping: AvalonImportMapping = {
      columns: ["client.name", "deal.value"],
      currency: "KWD",
    };
    const asks = {
      ...proposal.asks,
      amountExamples: [
        { line: 2, source: "12,500", dot: "KWD 12,500.000", comma: "KWD 12.500" },
        { line: 3, source: "15,750", dot: "KWD 15,750.000", comma: "KWD 15.750" },
      ],
    };
    state.check = vi.fn((value: unknown) => {
      const input = value as { readonly mapping?: AvalonImportMapping };
      return {
        ...proposal,
        rows: 2,
        columns: [
          proposal.columns[0]!,
          { header: "Amount", sample: "12,500", target: "deal.value" },
        ],
        checked: !!input.mapping,
        mapping: input.mapping ?? mapping,
        asks: { ...asks, decimalMark: input.mapping?.decimalMark === undefined },
        ready: input.mapping?.decimalMark !== undefined,
        will: { ...proposal.will, clients: 2, deals: 2 },
      } satisfies AvalonImportCheck;
    });
    await using screen = await render(
      <AvalonImportView {...target} directory={names as never} onOpenDeals={null} />,
    );
    const file = new File(
      ['Company,Amount\nInvented Kestrel Freight,"12,500"\nInvented Amber,"15,750"\n'],
      "deals.csv",
      {
        type: "text/csv",
      },
    );
    await userEvent.upload(screen.getByLabelText("Choose a file"), file);
    await userEvent.click(screen.getByRole("button", { name: "Check 2 rows" }));
    const bringIn = screen.getByRole("button", { name: "Import", exact: true });
    await expect.element(bringIn).toBeDisabled();
    await expect.element(screen.getByText(/row 2.*12,500/i)).toBeVisible();
    const dot = screen.getByRole("radio", { name: /KWD 12,500.000/ });
    const comma = screen.getByRole("radio", { name: /KWD 12\.500/ });
    await expect.element(dot).not.toBeChecked();
    await expect.element(comma).not.toBeChecked();
    await userEvent.click(dot);
    await expect.element(dot).toBeChecked();
    await expect.element(screen.getByText(/Row 3: .*15,750.*KWD 15,750\.000/)).toBeVisible();
    await userEvent.click(comma);
    await expect.element(comma).toBeChecked();
    await expect.element(screen.getByText(/Row 3: .*15,750.*KWD 15\.750/)).toBeVisible();
    await expect.element(bringIn).toBeEnabled();
    await userEvent.click(bringIn);
    expect(host.apply).toHaveBeenCalledWith(
      expect.objectContaining({ mapping: { ...mapping, decimalMark: "," } }),
    );
  });

  it("opened while an import runs, shows whose and how far, holds Undo, and says where one stopped", async () => {
    setup();
    state.runs = {
      runs: [
        {
          batch: "fold",
          file: "old-crm-companies.csv",
          by: rhea,
          at: "2026-11-12T09:00:00.000Z",
          added: { clients: 120, contacts: 0, deals: 0, other: 0 },
          undone: null,
          stopped: { done: 300, of: 500 },
        },
      ],
      running: [
        {
          action: "apply",
          batch: "fbig",
          file: "big-crm.csv",
          by: rhea,
          at: "2026-11-12T10:00:00.000Z",
          done: 31_000,
          of: 50_000,
        },
      ],
    } satisfies AvalonImportRuns;
    await using screen = await render(
      <AvalonImportView {...target} directory={names as never} onOpenDeals={() => {}} />,
    );
    await expect
      .element(screen.getByText("Rhea · big-crm.csv · Adding 31,000 of 50,000 rows"))
      .toBeVisible();
    await expect
      .element(
        screen.getByText(
          "Stopped after 300 of 500 rows when Avalon Flow stopped. Import the file again to bring in the rest, or undo what came in.",
        ),
      )
      .toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Undo this import" })).toBeDisabled();
  });
});
