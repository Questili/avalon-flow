import {
  KinOrgId,
  type EnvironmentId,
  type KinEngineCard,
  type KinEngineTransferCheck,
  type KinEngineTransferExport,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { EngineExportPanel } from "./EngineExport";
import { EngineImportPanel, type EngineImportRunner } from "./EngineImport";

const target = {
  environmentId: "env" as EnvironmentId,
  orgId: KinOrgId.make("org"),
};

const space: KinEngineCard = {
  space: "directory",
  name: "Directory",
  version: 1,
  screens: [{ id: "home", label: "Directory" }],
  kinds: [
    { kind: "entries", one: "Entry", many: "Entries", stages: [{ id: "active", label: "Active" }] },
    { kind: "people", one: "Person", many: "People", stages: [] },
  ],
  paused: false,
};

describe("EngineImportPanel & EngineExportPanel", () => {
  it("pastes rows, fixes a row problem inline, resolves a look-alike, imports, and undoes", async () => {
    await page.viewport(1440, 900);
    let appliedCount = 0;
    let undoneBatch: string | null = null;

    const runner: EngineImportRunner = {
      check: async (input) => {
        const fixed = input.edits?.["2"]?.email === "ben@lumen.test";
        const decided = input.lookAlikes?.["1"] !== undefined;
        const ready = fixed && decided;
        const result: KinEngineTransferCheck = {
          batch: "eng-abc123",
          space: input.space,
          kind: input.kind,
          kindLabel: "Entries",
          rows: 2,
          fields: [
            { name: "name", label: "Name", kind: "text", need: true, hasStart: false },
            { name: "email", label: "Email", kind: "text", need: false, hasStart: false },
          ],
          columns: [
            { index: 0, header: "Name", sample: "Orbit Studio", target: "name", guessed: true },
            { index: 1, header: "Email", sample: "bad-email", target: "email", guessed: true },
          ],
          mapping: input.mapping ?? { columns: ["name", "email"] },
          ready,
          willAdd: ready ? 2 : 0,
          skippedCount: 0,
          asks: {
            links: [],
            lookAlikes: decided
              ? []
              : [
                  {
                    row: 1,
                    line: 2,
                    reason: "Looks close to an existing name.",
                    incoming: "Orbit Studio",
                    existing: [{ id: "entries:1", title: "Orbit Studios" }],
                    uniqueBlock: false,
                  },
                ],
          },
          problems: fixed
            ? []
            : [
                {
                  row: 2,
                  line: 3,
                  field: "email",
                  fieldLabel: "Email",
                  value: "bad-email",
                  say: "This needs an email address.",
                },
              ],
          moreProblems: 0,
          preview: [
            {
              row: 1,
              line: 2,
              status: decided ? "ok" : "ask",
              values: { name: "Orbit Studio", email: "ana@orbit.test" },
            },
            {
              row: 2,
              line: 3,
              status: fixed ? "ok" : "problem",
              values: { name: "Lumen Works", email: fixed ? "ben@lumen.test" : "bad-email" },
            },
          ],
          fingerprint: "fp-1",
        };
        return { ok: true, value: result };
      },
      apply: async (input) => {
        appliedCount += 1;
        return {
          ok: true,
          value: {
            batch: input.batch,
            space: input.space,
            kind: input.kind,
            kindLabel: "Entries",
            added: 2,
            skipped: 0,
            seq: 12,
            ids: ["entries:10", "entries:11"],
            repeat: false,
          },
        };
      },
      runs: async () => ({
        ok: true,
        value: {
          runs:
            appliedCount === 0
              ? []
              : [
                  {
                    batch: "eng-abc123",
                    space: "directory",
                    kind: "entries",
                    kindLabel: "Entries",
                    file: "Pasted rows",
                    by: "rhea",
                    byName: "Rhea Kapoor",
                    at: Date.parse("2026-12-22T10:00:00Z"),
                    added: 2,
                    undone:
                      undoneBatch === null
                        ? null
                        : {
                            at: Date.parse("2026-12-22T10:05:00Z"),
                            by: "rhea",
                            byName: "Rhea Kapoor",
                            removed: 2,
                            kept: 0,
                          },
                  },
                ],
        },
      }),
      undo: async (input) => {
        undoneBatch = input.batch;
        return {
          ok: true,
          value: {
            batch: input.batch,
            space: "directory",
            kind: "entries",
            kindLabel: "Entries",
            removed: 2,
            kept: [],
            alreadyUndone: false,
          },
        };
      },
    };

    await using screen = await render(
      <div className="mx-auto max-w-2xl bg-background p-4 text-foreground">
        <EngineImportPanel
          target={target}
          space={space}
          kind="entries"
          online={true}
          runner={runner}
        />
      </div>,
    );

    await screen.getByRole("button", { name: "Paste rows" }).click();
    const box = screen.getByRole("textbox", { name: /Paste from Excel/ });
    await box.fill("Name\tEmail\nOrbit Studio\tana@orbit.test\nLumen Works\tbad-email");
    await screen.getByRole("button", { name: "Check rows" }).click();

    await expect
      .element(screen.getByText("Looks close to an existing name. (Orbit Studios)"))
      .toBeVisible();
    await expect.element(screen.getByText("This needs an email address.")).toBeVisible();

    // Resolve look-alike with Keep both.
    await screen.getByRole("button", { name: "Keep both" }).click();

    // Fix bad email inline.
    const fixInput = screen.getByRole("textbox", { name: "Fix row 2 Email" });
    await fixInput.fill("ben@lumen.test");
    await userEvent.keyboard("{Enter}");

    // Submit button enables once ready.
    const submit = screen.getByRole("button", { name: "Import 2 records" });
    await expect.element(submit).toBeEnabled();
    await submit.click();

    await expect.element(screen.getByText("Import finished")).toBeVisible();
    expect(appliedCount).toBe(1);

    // Undo the batch.
    await screen.getByRole("button", { name: "Undo this import" }).click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByRole("button", { name: "Undo import" }).click();
    await expect.element(screen.getByText(/Removed 2 imported records/)).toBeVisible();
    expect(undoneBatch).toBe("eng-abc123");
  });

  it("exports a list or whole Space cleanly at 390px narrow width", async () => {
    await page.viewport(390, 844);
    const downloads: Array<string> = [];

    const exported: KinEngineTransferExport = {
      space: "directory",
      spaceName: "Directory",
      fileName: "directory-2026-12-22.zip",
      files: [
        {
          kind: "entries",
          label: "Entries",
          fileName: "directory-entries-2026-12-22.csv",
          rows: 3,
          csv: "Name\r\nOrbit",
        },
        {
          kind: "people",
          label: "People",
          fileName: "directory-people-2026-12-22.csv",
          rows: 2,
          csv: "Name\r\nAna",
        },
      ],
      zipBase64: btoa("fake-zip"),
    };

    await using screen = await render(
      <div className="bg-background p-4 text-foreground">
        <EngineExportPanel
          target={target}
          space={space}
          list={{ screen: "home", block: "home.all", label: "All entries" }}
          online={true}
          runner={async () => ({ ok: true, value: exported })}
          onDownload={(name) => downloads.push(name)}
        />
      </div>,
    );

    await screen.getByRole("button", { name: "Whole Space" }).click();
    await screen.getByRole("button", { name: "Download CSV files" }).click();

    await expect.element(screen.getByText("Export ready")).toBeVisible();
    expect(downloads).toEqual(["directory-2026-12-22.zip"]);
    await screen.getByRole("button", { name: "CSV" }).first().click();
    expect(downloads).toEqual(["directory-2026-12-22.zip", "directory-entries-2026-12-22.csv"]);
  });
});
