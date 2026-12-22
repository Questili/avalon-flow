import {
  KinOrgId,
  KinPersonId,
  type EnvironmentId,
  type KinEngineCard,
  type KinEngineFeed,
  type KinEngineFeedPlan,
  type KinEngineFeedTry,
  type KinEngineTransferCheck,
  type KinEngineTransferExport,
} from "@t3tools/contracts";
import * as Redacted from "effect/Redacted";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import type { MailActs } from "./EngineMailPlan";
import { EngineMailFeeds } from "./EngineManageMail";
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

    const opened: Array<unknown> = [];
    const runner: EngineImportRunner = {
      statement: async (input) => {
        opened.push(input.password === undefined ? null : Redacted.value(input.password));
        return input.password === undefined
          ? { ok: true, value: { _tag: "password", wrong: false } }
          : {
              ok: true,
              value: {
                _tag: "table",
                csv: "Name,Email\nOrbit Studio,ana@orbit.test",
                rows: 2,
                currency: "INR",
                said: "Its rows add up to its balances.",
              },
            };
      },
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

    // A locked statement asks for its password, then is mapped like any other table.
    await screen.getByRole("button", { name: "Upload a file" }).click();
    await userEvent.upload(
      screen.getByLabelText("Choose a file"),
      new File(["%PDF"], "october.pdf", { type: "application/pdf" }),
    );
    const lock = screen.getByLabelText(/october.pdf opens with a password/);
    await lock.fill("river-9");
    await screen.getByRole("button", { name: "Open it" }).click();
    await expect.element(screen.getByText("Its rows add up to its balances.")).toBeVisible();
    await expect.element(screen.getByText("Match columns")).toBeVisible();
    expect(opened).toEqual([null, "river-9"]);
  });

  it("maps a sender's mail, turns on only what was tried, and lets an owner settle what waits", async () => {
    await page.viewport(390, 844);
    const saved: Array<KinEngineFeedPlan> = [];
    const turned: Array<{ readonly to: string; readonly mark: string }> = [];
    const done: Array<string> = [];
    const tryOut = async (plan: KinEngineFeedPlan): Promise<KinEngineFeedTry> => ({
      fields: [
        { name: "name", label: "Name", kind: "text", need: true, hasStart: false },
        {
          name: "way",
          label: "Way",
          kind: "choice",
          need: false,
          hasStart: false,
          choices: [
            { id: "in", label: "In" },
            { id: "out", label: "Out" },
          ],
        },
      ],
      samples: [
        {
          subject: "Parcel moved",
          sender: "Lark Couriers",
          received: "2026-12-21 09:30",
          text: "Parcel: Blue crate\nIt was sent out today.",
          values: Object.fromEntries(
            plan.fields.map(({ field }) => [field, field === "name" ? "Blue crate" : "Out"]),
          ),
          problems: [],
          same: [],
        },
      ],
      problems: plan.fields.some(({ field }) => field === "name")
        ? []
        : [{ field: "name", label: "Name", say: "Name has to be filled." }],
      mark: `mark-${plan.fields.length}`,
    });
    const feed: KinEngineFeed = {
      feedId: "feed_1",
      plan: { space: "directory", kind: "entries", address: "old@lark.example", fields: [] },
      mark: "mark-old",
      state: "on",
      why: null,
      onBy: { id: KinPersonId.make("rhea"), name: "Rhea Kapoor" },
      waiting: 0,
      held: 1,
      made: 4,
      updatedAt: 0,
    };
    const held = {
      itemId: "item-1",
      subject: "Parcel moved twice",
      receivedAt: Date.parse("2026-12-21T09:30:00Z"),
      state: "held",
      why: "It looks like a record already there.",
      record: null,
      same: [{ id: "entries:1", title: "Blue crate" }],
    } as const;
    const acts: MailActs = {
      may: true,
      busy: false,
      problem: null,
      clear: () => undefined,
      tryOut,
      save: async (plan) => {
        saved.push(plan);
        return { ...feed, feedId: "feed_2", plan, mark: "mark-2", state: "proposed" };
      },
      turn: async ({ to, mark }) => {
        turned.push({ to, mark });
        return feed;
      },
      items: async () => ({ items: [held] }),
      item: async (change) => {
        done.push(change.do);
        return { ...held, state: "made", why: null, same: [], record: "entries:9" };
      },
    };
    await using screen = await render(
      <div className="flex flex-col gap-6 bg-background p-4 text-foreground">
        <EngineMailFeeds
          target={target}
          space={space}
          zone="Asia/Kolkata"
          online
          feeds={[feed]}
          senders={["alerts@lark.example"]}
          acts={acts}
        />
      </div>,
    );

    await screen.getByRole("button", { name: "Show its mail" }).click();
    await expect.element(screen.getByText("Already there: Blue crate")).toBeVisible();
    await page.screenshot({ path: "mail-list.tmp.png" });
    await screen.getByRole("button", { name: "Add it anyway" }).click();
    await expect.element(screen.getByText("Already there: Blue crate")).not.toBeInTheDocument();
    expect(done).toEqual(["add"]);

    await screen.getByRole("button", { name: "Add a sender" }).click();
    await screen.getByLabelText("Sender's address").fill("alerts@lark.example");
    await screen.getByRole("button", { name: "Show its mail" }).click();
    const on = screen.getByRole("button", { name: "Turn on" });
    await expect.element(on).toBeDisabled();

    await screen.getByLabelText("How to fill Name").click();
    await page.getByRole("option", { name: "Read from the mail" }).click();
    await screen.getByLabelText("Words before Name").fill("Parcel:");
    await screen.getByLabelText("How to fill Way").click();
    await page.getByRole("option", { name: "Choose by words in the mail" }).click();
    await screen.getByLabelText("Words to look for in line 1").fill("sent out");
    await screen.getByLabelText("Way for line 1").click();
    await page.getByRole("option", { name: "Out" }).click();
    await expect.element(on).toBeDisabled();
    await screen.getByRole("button", { name: "Try it on its mail" }).click();
    await expect.element(on).toBeEnabled();
    await page.screenshot({ path: "mail-plan.tmp.png" });

    // A change after the try has to be tried again before it can be turned on.
    await screen.getByLabelText("Only when the subject has").fill("Parcel");
    await expect.element(on).toBeDisabled();
    await screen.getByRole("button", { name: "Try it on its mail" }).click();
    await on.click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Turn on" }).click();
    await expect.element(screen.getByRole("button", { name: "Add a sender" })).toBeVisible();
    expect(saved).toEqual([
      {
        space: "directory",
        kind: "entries",
        address: "alerts@lark.example",
        subject: "Parcel",
        fields: [
          { field: "name", read: { _tag: "from", part: "text", after: "Parcel:" } },
          {
            field: "way",
            read: { _tag: "words", part: "text", pick: [{ has: "sent out", means: "Out" }] },
          },
        ],
      },
    ]);
    expect(turned).toEqual([{ to: "on", mark: "mark-2" }]);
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
