import { avalonImportPlaces } from "@t3tools/client-runtime/avalon/engine/importFile";
import type { AvalonImportCalls } from "@t3tools/client-runtime/avalon/engine/importing";
import type { AvalonMailActs } from "@t3tools/client-runtime/avalon/engine/mailPlan";
import type { AvalonSavedFile } from "@t3tools/client-runtime/avalon/engine/transfer";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import type {
  AvalonEngineFeed,
  AvalonEngineFeedItem,
  AvalonEngineFeedPlan,
  AvalonEngineFeedTry,
} from "@t3tools/contracts/avalonEngineFeeds";
import type {
  AvalonEngineTransferApplyInput,
  AvalonEngineTransferCheck,
  AvalonEngineTransferCheckInput,
  AvalonEngineTransferExport,
  AvalonEngineTransferExportInput,
  AvalonEngineTransferRun,
} from "@t3tools/contracts/avalonEngineTransfer";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Redacted from "effect/Redacted";
import { useRef } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { Menu, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { EngineExportPanel } from "./EngineExport";
import { EngineImportPanel } from "./EngineImport";
import { EngineImportPlaces } from "./EngineImportFile";
import { EngineMailFeeds } from "./EngineManageMail";
import { EngineTransferItems, engineImports } from "./EngineTransferMenu";

const target = { environmentId: "env" as EnvironmentId, orgId: AvalonOrgId.make("org") };
const space: AvalonEngineCard = {
  space: "directory",
  name: "Directory",
  version: 1,
  screens: [{ id: "home", label: "Directory" }],
  kinds: [
    {
      kind: "entries",
      one: "Entry",
      many: "Entries",
      stages: [{ id: "active", label: "Active" }],
      add: true,
    },
    { kind: "people", one: "Person", many: "People", stages: [] },
  ],
  paused: false,
};
const AT = Date.parse("2026-12-22T10:00:00Z");
const BATCH = "imp-abc123";

/** A host with a two-row file: one row looks like a record already here, the other has a bad email. */
function directory() {
  const checks: Array<AvalonEngineTransferCheckInput> = [];
  const applies: Array<AvalonEngineTransferApplyInput> = [];
  const asked: Array<string | undefined> = [];
  const undone: Array<string> = [];
  const opened: Array<string | null> = [];
  let lost = true;
  const run = (
    batch: string,
    over: Partial<AvalonEngineTransferRun> = {},
  ): AvalonEngineTransferRun => ({
    batch,
    space: "directory",
    kind: "entries",
    kindLabel: "Entries",
    file: "Pasted rows",
    by: "rhea",
    byName: "Rhea Kapoor",
    at: AT,
    added: 2,
    undone: null,
    ...over,
  });
  const calls: AvalonImportCalls = {
    statement: async ({ password }) => {
      const said = password === undefined ? null : Redacted.value(password);
      opened.push(said);
      return {
        ok: true,
        value:
          said === "river-9"
            ? {
                _tag: "table",
                csv: "Name,Email\nOrbit Studio,a@o.test",
                rows: 1,
                currency: "INR",
                said: "Its rows add up to its balances.",
              }
            : { _tag: "password", wrong: said !== null },
      };
    },
    fit: async () => ({ ok: true, value: { best: [] } }),
    check: async (input) => {
      checks.push(input);
      const fixed = input.edits?.["2"]?.email === "ben@lumen.test";
      const kept = input.keepBoth?.includes(1) === true;
      const value: AvalonEngineTransferCheck = {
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
        ready: fixed && kept,
        willAdd: fixed && kept ? 2 : 0,
        skippedCount: 0,
        asks: {
          links: [],
          moreLinks: 0,
          lookAlikes: kept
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
          lookAlikeRows: kept ? [] : [1],
        },
        problems: fixed
          ? []
          : [
              {
                row: 2,
                rows: [2],
                line: 3,
                field: "email",
                fieldLabel: "Email",
                value: "bad-email",
                say: "This needs an email address.",
              },
            ],
        moreProblems: 0,
        problemRows: fixed ? [] : [2],
        notices: ["One of these starts out locked."],
        preview: [
          { row: 1, line: 2, status: "ok", values: { name: "Orbit Studio", email: "a@o.test" } },
          { row: 2, line: 3, status: "ok", values: { name: "Lumen Works", email: "b@l.test" } },
        ],
        fingerprint: "fp-1",
      };
      return { ok: true, value };
    },
    apply: async (input) => {
      applies.push(input);
      if (lost) {
        lost = false;
        return { ok: false, problem: "The connection dropped." };
      }
      return {
        ok: true,
        value: {
          batch: BATCH,
          space: input.space,
          kind: input.kind,
          kindLabel: "Entries",
          added: 2,
          skipped: 0,
          seq: 12,
          ids: ["entries:10", "entries:11"],
          repeat: true,
        },
      };
    },
    runs: async ({ before }) => {
      asked.push(before);
      if (before !== undefined)
        return { ok: true, value: { runs: [run("imp-old", { file: "last-year.csv" })] } };
      const left = undone.length === 1 ? 1 : 0;
      const mine = run(BATCH, {
        undone:
          undone.length === 0
            ? null
            : { at: AT, by: "rhea", byName: "Rhea Kapoor", removed: 2 - left, left },
      });
      return { ok: true, value: { runs: applies.length < 2 ? [] : [mine], next: "older" } };
    },
    undo: async ({ batch }) => {
      undone.push(batch);
      const first = undone.length === 1;
      return {
        ok: true,
        value: {
          batch,
          space: "directory",
          kind: "entries",
          kindLabel: "Entries",
          removed: 1,
          left: first ? 1 : 0,
          kept: first
            ? [{ id: "entries:10", title: "Orbit Studio", reason: "Another record links to it." }]
            : [],
        },
      };
    },
  };
  return { calls, checks, applies, asked, undone, opened };
}

describe("a Space's import and export", () => {
  it("settles rows, sends a lost import again as the same one, and undoes it in two goes", async () => {
    await page.viewport(1440, 900);
    const host = directory();
    await using screen = await render(
      <div className="mx-auto max-w-2xl bg-background p-4 text-foreground">
        <EngineImportPanel target={target} space={space} online calls={host.calls} />
      </div>,
    );
    await screen.getByRole("button", { name: "Paste rows" }).click();
    await screen
      .getByRole("textbox", { name: /Paste cells/ })
      .fill("Name\tEmail\nOrbit Studio\ta@o.test\nLumen Works\tbad-email");
    await screen.getByRole("button", { name: "Check rows" }).click();
    expect(host.checks[0]?.kind).toBe("entries");
    await expect
      .element(screen.getByText("Looks close to an existing name. (Orbit Studios)"))
      .toBeVisible();
    await expect.element(screen.getByText("One of these starts out locked.")).toBeVisible();

    await screen.getByRole("button", { name: "Add anyway" }).click();
    await screen.getByRole("textbox", { name: "Row 2 Email" }).fill("ben@lumen.test");
    await userEvent.keyboard("{Enter}");
    const submit = screen.getByRole("button", { name: "Import 2 records" });
    await expect.element(submit).toBeEnabled();
    await submit.click();
    await expect.element(screen.getByText("The connection dropped.")).toBeVisible();
    await submit.click();
    await expect.element(screen.getByText("Import finished")).toBeVisible();
    expect(host.applies.map((one) => one.requestId)).toEqual([
      host.applies[0]!.requestId,
      host.applies[0]!.requestId,
    ]);
    expect(host.applies[1]).toMatchObject({
      keepBoth: [1],
      edits: { "2": { email: "ben@lumen.test" } },
    });

    await screen.getByRole("button", { name: "Undo this import" }).click();
    const sure = page.getByRole("alertdialog").getByRole("button", { name: "Undo import" });
    await sure.click();
    await expect.element(screen.getByText(/1 is still here/)).toBeVisible();
    await expect.element(screen.getByText(/Another record links to it/)).toBeVisible();
    await screen.getByRole("button", { name: "Undo the rest" }).click();
    await sure.click();
    await expect.element(screen.getByText("Undone by Rhea Kapoor", { exact: true })).toBeVisible();
    expect(host.undone).toEqual([BATCH, BATCH]);

    await screen.getByRole("button", { name: "Show earlier" }).click();
    await expect.element(screen.getByText("last-year.csv")).toBeVisible();
    expect(host.asked.at(-1)).toBe("older");
  });

  it("says what comes in beside each record and what is left out, and joins rows that are one", async () => {
    await page.viewport(390, 844);
    const host = directory();
    const checks: Array<AvalonEngineTransferCheckInput> = [];
    const calls: AvalonImportCalls = {
      ...host.calls,
      check: async (input) => {
        checks.push(input);
        const answer = await host.calls.check({
          ...input,
          keepBoth: [1],
          edits: { "2": { email: "ben@lumen.test" } },
        });
        if (!answer.ok) return answer;
        const joined = input.joinRows?.includes(2) === true;
        return {
          ok: true,
          value: {
            ...answer.value,
            fields: [
              ...answer.value.fields,
              {
                name: "people.mail",
                label: "Person's emails",
                kind: "texts",
                need: false,
                hasStart: false,
              },
            ],
            columns: [
              { index: 0, header: "Name", sample: "Orbit", target: "name", guessed: true },
              {
                index: 1,
                header: "Mail",
                sample: "a@o.test",
                target: "people.mail",
                guessed: true,
              },
              { index: 2, header: "City", sample: "Pune", target: "skip", guessed: false },
              { index: 3, header: "", sample: "x", target: "skip", guessed: false },
              { index: 4, header: "Fax", sample: "", target: "skip", guessed: false },
            ],
            ready: joined,
            willAdd: 1,
            beside: [{ kind: "people", label: "People", count: 2 }],
            asks: {
              ...answer.value.asks,
              lookAlikes: joined
                ? []
                : [
                    {
                      row: 2,
                      line: 3,
                      reason: "Row 1 looks like the same one, but Notes differ.",
                      incoming: "Orbit",
                      existing: [],
                      uniqueBlock: false,
                      joins: 1,
                    },
                  ],
              lookAlikeRows: joined ? [] : [2],
            },
          },
        };
      },
    };
    await using screen = await render(
      <div className="bg-background p-4 text-foreground">
        <EngineImportPanel target={target} space={space} online calls={calls} />
      </div>,
    );
    await screen.getByRole("button", { name: "Paste rows" }).click();
    await screen.getByRole("textbox", { name: /Paste cells/ }).fill("Name\tMail\nOrbit\ta@o.test");
    await screen.getByRole("button", { name: "Check rows" }).click();
    await expect.element(screen.getByText("City and Column 4 are left out.")).toBeVisible();
    await expect
      .element(screen.getByRole("combobox", { name: "Where Mail goes" }))
      .toHaveTextContent("Person's emails");
    await screen.getByRole("button", { name: "Same one as row 1" }).click();
    await expect.element(screen.getByText("This adds 1 to Entries and 2 to People.")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Import 3 records" })).toBeEnabled();
    expect(checks.at(-1)?.joinRows).toEqual([2]);
  });

  it("says an import never finished, and tries its file again only while the host holds it", async () => {
    await page.viewport(390, 844);
    const host = directory();
    const upload = { id: "00000000-0000-4000-8000-000000000001", hash: "a".repeat(64) };
    const again: AvalonEngineTransferCheckInput = {
      orgId: target.orgId,
      space: "directory",
      kind: "entries",
      source: { _tag: "upload", name: "failed.csv", upload },
      keepBoth: [1],
    };
    const calls: AvalonImportCalls = {
      ...host.calls,
      runs: async () => ({
        ok: true,
        value: {
          runs: [],
          lost: [
            { batch: "imp-1", file: "failed.csv", again },
            { batch: "imp-2", file: "stopped.csv" },
          ],
        },
      }),
    };
    await using screen = await render(
      <div className="bg-background p-4 text-foreground">
        <EngineImportPanel target={target} space={space} online calls={calls} />
      </div>,
    );
    await expect.element(screen.getByText("Not added: stopped.csv")).toBeVisible();
    await expect.element(screen.getByText("Not added: failed.csv")).toBeVisible();
    await screen.getByRole("button", { name: /^Try .+ again$/ }).click();
    await expect.element(screen.getByText("failed.csv", { exact: true })).toBeVisible();
    expect(host.checks).toEqual([again]);
  });

  it("offers the likeliest places first, and says when nothing stands out", async () => {
    await page.viewport(390, 844);
    const picked: Array<string> = [];
    const places = avalonImportPlaces([space]);
    const list = (best: ReadonlyArray<{ space: string; kind: string }> | null) => (
      <div className="bg-background p-4 text-foreground">
        <EngineImportPlaces
          places={places}
          best={best}
          onPick={(at, kind) => picked.push(`${at.space}:${kind}`)}
        />
      </div>
    );
    await using screen = await render(list(null));
    await expect.element(screen.getByText("Looking at its columns…")).toBeVisible();
    await screen.rerender(list([{ space: "directory", kind: "entries" }]));
    await screen.getByRole("button", { name: "Entries · Directory" }).click();
    expect(picked).toEqual(["directory:entries"]);
    await screen.rerender(list([]));
    await expect.element(screen.getByText(/Nothing stands out/)).toBeVisible();
  });

  it("maps a sender's mail, turns on only what was tried, and lets an owner settle what waits", async () => {
    await page.viewport(390, 844);
    const saved: Array<AvalonEngineFeedPlan> = [];
    const turned: Array<{ readonly to: string; readonly mark: string }> = [];
    const done: Array<string> = [];
    const read = ({ fields, meant = [] }: AvalonEngineFeedPlan) => [
      ...fields.map(({ field }) => field),
      ...meant,
    ];
    const tryOut = async (plan: AvalonEngineFeedPlan): Promise<AvalonEngineFeedTry> => ({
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
            read(plan).map((field) => [field, field === "name" ? "Blue crate" : "Out"]),
          ),
          problems: [],
          same: [],
        },
      ],
      problems: read(plan).includes("name")
        ? []
        : [{ field: "name", label: "Name", say: "Name has to be filled." }],
      mark: `mark-${plan.fields.length}`,
    });
    const feed: AvalonEngineFeed = {
      feedId: "feed_1",
      plan: { space: "directory", kind: "entries", address: "old@lark.example", fields: [] },
      mark: "mark-old",
      state: "on",
      why: null,
      onBy: { id: AvalonPersonId.make("rhea"), name: "Rhea Kapoor" },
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
    const acts: AvalonMailActs = {
      own: false,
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
      ownLines: async () => null,
      ownLinesAdd: async () => null,
      stopShop: async () => null,
      items: async () => ({ items: [held] }),
      item: async (change) => {
        done.push(change.do);
        return { ...held, state: "made", why: null, same: [], record: "entries:9" };
      },
    };
    const typedChanges: Array<boolean> = [];
    await using screen = await render(
      <div className="flex flex-col gap-6 bg-background p-4 text-foreground">
        <EngineMailFeeds
          target={target}
          space={space}
          zone="Asia/Kolkata"
          online
          may
          feeds={[feed]}
          senders={["alerts@lark.example"]}
          acts={acts}
          refresh={() => undefined}
          onTyped={(next) => typedChanges.push(next)}
        />
      </div>,
    );

    await screen.getByRole("button", { name: /needs? a look/ }).click();
    await expect.element(screen.getByText("Already there: Blue crate")).toBeVisible();
    await screen.getByRole("button", { name: "Add it anyway" }).click();
    await expect.element(screen.getByText("Already there: Blue crate")).not.toBeInTheDocument();
    expect(done).toEqual(["add"]);

    await screen.getByRole("button", { name: "Add a sender" }).click();
    await screen.getByLabelText("Sender's address").fill("alerts@lark.example");
    await screen.getByRole("button", { name: "Show its mail" }).click();
    const on = screen.getByRole("button", { name: "Turn on" });
    // Every field starts by meaning, tried already, so there is nothing to set up.
    await expect.element(screen.getByLabelText("How to fill Name")).toHaveTextContent("By meaning");
    await expect.element(on).toBeEnabled();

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
        meant: [],
      },
    ]);
    expect(turned).toEqual([{ to: "on", mark: "mark-2" }]);
    expect(typedChanges.at(-1)).toBe(false);

    // Leaving unsaved mail-plan typing asks before discarding.
    await screen.getByRole("button", { name: "Add a sender" }).click();
    await screen.getByLabelText("Sender's address").fill("draft@lark.example");
    expect(typedChanges.at(-1)).toBe(true);
    await screen.getByRole("button", { name: "All senders" }).click();
    await expect.element(page.getByText("Discard what you typed?")).toBeVisible();
    await page.getByRole("alertdialog").getByRole("button", { name: "Keep editing" }).click();
    await expect
      .element(screen.getByLabelText("Sender's address"))
      .toHaveValue("draft@lark.example");
    await screen.getByRole("button", { name: "All senders" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
    await expect.element(screen.getByRole("button", { name: "Add a sender" })).toBeVisible();
    expect(typedChanges.at(-1)).toBe(false);
  });

  it("sets up one's own mail with a sender alone, and asks once whom it was paid for", async () => {
    await page.viewport(390, 844);
    const saved: Array<AvalonEngineFeedPlan> = [];
    const done: Array<string> = [];
    const plan = { space: "directory", kind: "entries", address: "r@figma.example", fields: [] };
    const feed: AvalonEngineFeed = {
      feedId: "feed_1",
      plan,
      mark: "mark-1",
      state: "on",
      why: null,
      onBy: { id: AvalonPersonId.make("meera"), name: "Meera Iyer" },
      waiting: 0,
      held: 1,
      made: 0,
      updatedAt: 0,
      own: true,
    };
    const held: AvalonEngineFeedItem = {
      itemId: "item-1",
      subject: "Your receipt from Figma",
      receivedAt: Date.parse("2026-12-21T09:30:00Z"),
      state: "held",
      why: "“Figma”: $15, 21 Dec 2026",
      record: null,
      same: [],
      can: ["always", "once", "never"],
      shop: "Figma",
    };
    const acts: AvalonMailActs = {
      own: true,
      may: true,
      busy: false,
      problem: null,
      clear: () => undefined,
      tryOut: async ({ currency }) => ({
        fields: [{ name: "fee", label: "Amount", kind: "money", need: true, hasStart: false }],
        samples: [
          {
            subject: "Your receipt from Figma",
            sender: "Figma",
            received: "2026-12-21 09:30",
            text: "You paid $15.00.",
            values: { fee: "$15.00" },
            problems:
              currency === undefined
                ? [{ field: "fee", label: "Amount", say: "“$15.00” is in another currency." }]
                : [],
            same: [],
          },
        ],
        problems: [],
        mark: "mark-2",
      }),
      save: async (next) => {
        saved.push(next);
        return { ...feed, plan: next, mark: "mark-2", state: "proposed" };
      },
      turn: async () => feed,
      ownLines: async () => null,
      ownLinesAdd: async () => null,
      stopShop: async () => null,
      items: async () => ({ items: [held] }),
      item: async (change) => {
        done.push(change.do);
        const { shop: _asked, ...rest } = held;
        return change.do === "always"
          ? { ...rest, state: "made", why: null, can: ["undo", "never"], record: "entries:9" }
          : { ...rest, state: "skipped", why: "You took it out.", can: ["always"] };
      },
    };
    const shown = (mailbox: boolean, feeds: ReadonlyArray<AvalonEngineFeed>) => (
      <div className="flex flex-col gap-6 bg-background p-4 text-foreground">
        <EngineMailFeeds
          target={target}
          space={{ ...space, ownMail: "entries" }}
          zone="Asia/Kolkata"
          online
          may
          feeds={feeds}
          senders={[]}
          mailbox={mailbox}
          acts={acts}
          refresh={() => undefined}
        />
      </div>
    );
    await using screen = await render(shown(false, []));
    await expect
      .element(screen.getByRole("button", { name: "Connect your mailbox" }))
      .toBeEnabled();
    await expect
      .element(screen.getByRole("button", { name: "Add a sender" }))
      .not.toBeInTheDocument();
    await screen.rerender(shown(true, [feed]));

    await screen.getByRole("button", { name: /^More for/ }).click();
    await page.getByRole("menuitem", { name: "Show its mail" }).click();
    await expect.element(screen.getByText("Did you pay Figma for the company?")).toBeVisible();
    await screen.getByRole("button", { name: "Yes, always" }).click();
    await expect.element(screen.getByRole("button", { name: "Take out" })).toBeVisible();
    // What takes a record away is asked about first, and an answer can be changed.
    await screen.getByRole("button", { name: "Never add this shop" }).click();
    expect(done).toEqual(["always"]);
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Never add this shop" })
      .click();
    await expect.element(screen.getByRole("button", { name: "Yes, always" })).toBeVisible();
    expect(done).toEqual(["always", "never"]);

    await screen.getByRole("button", { name: "Add a sender" }).click();
    await screen.getByLabelText("Sender's address").fill("r@figma.example");
    await screen.getByRole("button", { name: "Show its mail" }).click();
    // Which dollar it was is theirs to say, and all there is to choose.
    const on = screen.getByRole("button", { name: "Turn on" });
    await expect.element(on).toBeDisabled();
    await expect.element(screen.getByText("Where each field comes from")).not.toBeInTheDocument();
    await screen.getByLabelText("Currency of amounts written without one").click();
    await page.getByRole("option", { name: "USD" }).click();
    await screen.getByRole("button", { name: "Try it on its mail" }).click();
    await on.click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Turn on" }).click();
    await expect.element(screen.getByRole("button", { name: "Add a sender" })).toBeVisible();
    expect(saved).toEqual([{ ...plan, meant: [], currency: "USD" }]);
  });

  it("opens one's own statement with its password and adds the ticked lines, on a phone's width", async () => {
    await page.viewport(390, 844);
    const line = (n: number, shop: string, minor: number, more = {}) => ({
      n,
      day: "2020-12-02",
      shop,
      text: `${shop} 88${n}`,
      minor,
      ...more,
    });
    const asked: Array<Parameters<AvalonMailActs["ownLines"]>[1]> = [];
    const sent: Array<Parameters<AvalonMailActs["ownLinesAdd"]>[0]> = [];
    const acts: AvalonMailActs = {
      own: true,
      may: true,
      busy: false,
      problem: null,
      clear: () => undefined,
      tryOut: async () => null,
      save: async () => null,
      turn: async () => null,
      items: async () => ({
        items: [
          {
            itemId: "line_1",
            subject: "Figma, ₹1,268.50, 2 Dec 2020",
            receivedAt: 0,
            state: "made",
            why: null,
            record: "entries:1",
            same: [],
            can: ["undo", "never"],
            paid: { shop: "Figma", minor: 126_850, currency: "INR", day: "2020-12-02" },
          },
        ],
      }),
      item: async () => null,
      ownLines: async (_data, how) => {
        asked.push(how);
        const { password, dates, currency } = how;
        if (password !== "river-9") return { _tag: "password", wrong: password !== undefined };
        if (dates === undefined)
          return {
            _tag: "dates",
            text: "12/02/2020",
            days: [
              { order: "dmy", day: "2020-02-12" },
              { order: "mdy", day: "2020-12-02" },
            ],
          };
        if (currency === undefined) return { _tag: "currency", first: ["INR", "USD"] };
        return {
          _tag: "lines",
          currency: "INR",
          rough: true,
          left: 2,
          balancesDiffer: true,
          seen: ["ride"],
          lines: [
            line(1, "Figma", 126_850, { said: "yes" }),
            line(2, "Cloudloft", -25_000),
            line(3, "Orbit Cabs", 25_000, { counted: true, like: "Ride" }),
            line(4, "Petal & Stem", 90_000, { said: "no" }),
            line(0, "Notely", 9_900, {
              said: "yes",
              maybe: true,
              like: "Notes",
              near: { minor: 1_500, currency: "USD", day: "2020-11-30" },
            }),
            line(70, "Autopay", -500_000, { own: true }),
            ...Array.from({ length: 60 }, (_, at) => line(at + 5, `Shop ${at}`, 1_000)),
          ],
        };
      },
      stopShop: async () => null,
      ownLinesAdd: async (picked) => {
        sent.push(picked);
        return sent.length === 1
          ? { _tag: "counted", lines: [1], seen: ["ride", "new"] }
          : { _tag: "added", count: 1 };
      },
    };
    const list: AvalonEngineFeed = {
      feedId: "lines_1",
      plan: { space: "directory", kind: "entries", address: "statement", fields: [] },
      mark: "mark-1",
      state: "proposed",
      why: null,
      onBy: null,
      waiting: 0,
      held: 0,
      made: 1,
      updatedAt: 0,
      own: true,
    };
    const opened: Array<string> = [];
    const shown = (statement: AvalonEngineFeed | null) => (
      <div className="flex flex-col gap-6 bg-background p-4 text-foreground">
        <EngineMailFeeds
          target={target}
          space={{ ...space, ownMail: "entries" }}
          zone="Asia/Kolkata"
          online
          may
          feeds={[]}
          senders={[]}
          mailbox={false}
          statement={statement}
          acts={acts}
          refresh={() => undefined}
          onRecord={(record) => opened.push(record)}
        />
      </div>
    );
    await using screen = await render(shown(null));
    // It needs no mailbox.
    await screen.getByRole("button", { name: "Pick from a statement" }).click();
    await userEvent.upload(
      screen.getByLabelText("Choose a file"),
      new File(["%PDF"], "november.pdf", { type: "application/pdf" }),
    );
    await screen.getByLabelText(/november.pdf opens with a password/).fill("river-1");
    await screen.getByRole("button", { name: "Open it" }).click();
    await screen.getByLabelText(/That password didn't open november.pdf/).fill("river-9");
    await screen.getByRole("button", { name: "Open it" }).click();
    // Its days read two ways, so they are asked about, with the password still in hand.
    await screen.getByRole("button", { name: "Dec 2, 2020" }).click();
    // Any currency there is can be found by its name, the company's own first.
    await screen.getByLabelText("Which currency is it in?").click();
    await expect.element(page.getByRole("option").first()).toHaveTextContent("Indian RupeeINR");
    await screen.getByLabelText("Which currency is it in?").fill("yen");
    await page.getByRole("option", { name: /Japanese Yen/ }).click();
    expect(asked).toEqual([
      {},
      { password: "river-1" },
      { password: "river-9" },
      { password: "river-9", dates: "mdy" },
      { password: "river-9", dates: "mdy", currency: "JPY" },
    ]);

    // Only the shop they always say yes to is ticked, and not where it may be there already.
    await expect.element(screen.getByText("Some names may look rough.")).toBeVisible();
    await expect.element(screen.getByText(/^Lines left out, .*: 2$/)).toBeVisible();
    await expect.element(screen.getByText(/^The balances in this file don't agree/)).toBeVisible();
    await expect
      .element(screen.getByText("May be already there: Notes, $15, Nov 30, 2020"))
      .toBeVisible();
    await expect.element(screen.getByRole("checkbox", { name: /Notely/ })).not.toBeChecked();
    const figma = screen.getByRole("checkbox", { name: /Figma/ });
    await expect.element(figma).toBeChecked();
    await expect.element(screen.getByText("Orbit Cabs", { exact: true })).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Already added: 1" }).click();
    await expect.element(screen.getByText("Already there: Ride")).toBeVisible();
    await expect.element(screen.getByText("Not payments to a shop: 1")).toBeVisible();
    await expect.element(screen.getByText("Shop 59", { exact: true })).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Show 13 more" }).click();
    await expect.element(screen.getByText("Shop 59", { exact: true })).toBeVisible();
    await screen.getByRole("checkbox", { name: /Cloudloft/ }).click();
    await screen.getByRole("button", { name: "Add 2 (₹1,018.50)" }).click();
    // One was added by another mail meanwhile: nothing went in, and it is no longer ticked.
    await expect.element(screen.getByText(/Nothing was added yet/)).toBeVisible();
    await screen.getByRole("button", { name: "Add 1 (₹1,268.50)" }).click();
    // Back where they began, with what was just added on show.
    await screen.rerender(shown(list));
    await expect.element(screen.getByRole("status")).toHaveTextContent("Added: 1");
    await expect.element(screen.getByText(/^Added: /)).toBeVisible();
    await screen.getByRole("button", { name: "Figma Dec 2, 2020 ₹1,268.50" }).click();
    expect(opened).toEqual(["entries:1"]);
    await screen.getByRole("button", { name: "More for Figma" }).click();
    await page.getByRole("menuitem", { name: "Take out" }).click();
    await expect
      .element(page.getByRole("alertdialog").getByRole("button", { name: "Take out" }))
      .toBeVisible();
    expect(sent.map(({ lines, known }) => [lines.map((one) => one.shop), known])).toEqual([
      [["Figma", "Cloudloft"], ["ride"]],
      [["Figma"], ["ride", "new"]],
    ]);
    // The host sees the lines they left as well: a record that came since may be one of those.
    expect(sent.map(({ rest }) => rest.length)).toEqual([64, 65]);
    expect(sent[0]!.requestId).not.toBe(sent[1]!.requestId);
  });

  it("asks for a statement's password, then checks its rows like any other table", async () => {
    const host = directory();
    await using screen = await render(
      <div className="bg-background p-4 text-foreground">
        <EngineImportPanel target={target} space={space} online calls={host.calls} />
      </div>,
    );
    await userEvent.upload(
      screen.getByLabelText("Choose a file"),
      new File(["%PDF"], "october.pdf", { type: "application/pdf" }),
    );
    await screen.getByLabelText(/october.pdf opens with a password/).fill("river-1");
    await screen.getByRole("button", { name: "Open it" }).click();
    await screen.getByLabelText(/That password didn't open october.pdf/).fill("river-9");
    await screen.getByRole("button", { name: "Open it" }).click();
    await expect.element(screen.getByText("Its rows add up to its balances.")).toBeVisible();
    expect(host.opened).toEqual([null, "river-1", "river-9"]);
    expect(host.checks.map((one) => one.source)).toEqual([
      { _tag: "paste", text: "Name,Email\nOrbit Studio,a@o.test", name: "october.pdf" },
    ]);
  });

  it("disables Import when switching workbook sheets or changing mappings/skips fails re-check", async () => {
    await page.viewport(1440, 900);
    const host = directory();
    const applies: Array<AvalonEngineTransferApplyInput> = [];
    let sheetBFails = true;
    let recheckFails = false;
    let sheetBChecks = 0;
    const calls: AvalonImportCalls = {
      ...host.calls,
      statement: async ({ sheet }) => {
        const current = sheet ?? "Sheet A";
        return {
          ok: true,
          value: {
            _tag: "table",
            csv:
              current === "Sheet A"
                ? "Name,Email\nOrbit Studio,a@o.test"
                : "Name,Email\nLumen Works,b@l.test\nBad Row,bad-email",
            rows: current === "Sheet A" ? 1 : 2,
            said: current === "Sheet A" ? "Sheet A adds up." : "Sheet B adds up.",
            sheet: current,
            sheets: ["Sheet A", "Sheet B"],
          },
        };
      },
      check: async (input) => {
        const text = input.source._tag === "paste" ? input.source.text : "";
        const isSheetB = text.includes("Lumen Works");
        if (isSheetB && sheetBFails) return { ok: false, problem: "Sheet B couldn't be checked." };
        if (recheckFails) return { ok: false, problem: "Couldn't re-check changes." };
        if (isSheetB) sheetBChecks += 1;
        const mapping = input.mapping ?? { columns: ["name", "email"] };
        const skipped = input.skipRows ?? [];
        const answer = await host.calls.check({
          ...input,
          keepBoth: [1],
          edits: { "2": { email: "ben@lumen.test" } },
        });
        if (!answer.ok) return answer;
        const needsSkip = isSheetB && sheetBChecks === 1 && skipped.length === 0;
        return {
          ok: true,
          value: {
            ...answer.value,
            mapping,
            columns: [
              {
                index: 0,
                header: "Name",
                sample: "Orbit Studio",
                target: mapping.columns[0] ?? "name",
                guessed: false,
              },
              {
                index: 1,
                header: "Email",
                sample: "a@o.test",
                target: mapping.columns[1] ?? "email",
                guessed: false,
              },
            ],
            problems: needsSkip
              ? [
                  {
                    row: 2,
                    rows: [2],
                    line: 3,
                    field: "email",
                    fieldLabel: "Email",
                    value: "bad-email",
                    say: "Invalid email.",
                  },
                ]
              : [],
            problemRows: needsSkip ? [2] : [],
            ready: !needsSkip,
            willAdd: skipped.length > 0 ? 1 : 2,
            skippedCount: skipped.length,
            fingerprint: isSheetB
              ? `fp-b-${mapping.columns.join("-")}-skip-${skipped.join(",")}`
              : "fp-a",
          },
        };
      },
      apply: async (input) => {
        applies.push(input);
        return {
          ok: true,
          value: {
            batch: BATCH,
            space: input.space,
            kind: input.kind,
            kindLabel: "Entries",
            added: 2,
            skipped: 0,
            seq: 13,
            ids: ["entries:13"],
            repeat: false,
          },
        };
      },
    };

    await using screen = await render(
      <div className="mx-auto max-w-2xl bg-background p-4 text-foreground">
        <EngineImportPanel target={target} space={space} online calls={calls} />
      </div>,
    );
    await userEvent.upload(
      screen.getByLabelText("Choose a file"),
      new File(["xlsx"], "book.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    );
    await expect.element(screen.getByRole("button", { name: "Import 2 records" })).toBeEnabled();

    // Switch to Sheet B where check fails: Import disables and Sheet A's summary clears.
    await screen.getByLabelText("Sheet").click();
    await page.getByRole("option", { name: "Sheet B" }).click();
    await expect.element(screen.getByText("Sheet B couldn't be checked.")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Import" })).toBeDisabled();
    await expect.element(screen.getByText("Sheet A adds up.")).not.toBeInTheDocument();
    expect(applies).toHaveLength(0);

    // Retry Sheet B once it succeeds, then skip row 2 to become ready.
    sheetBFails = false;
    await screen.getByRole("button", { name: "Try again" }).click();
    await screen.getByRole("button", { name: "Skip row" }).click();
    await expect.element(screen.getByRole("button", { name: "Import 1 record" })).toBeEnabled();

    // Changing skip choices ("Bring them back") while re-check fails disables Import until retried.
    recheckFails = true;
    await screen.getByRole("button", { name: "Bring them back" }).click();
    await expect.element(screen.getByText("Couldn't re-check changes.")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Import" })).toBeDisabled();

    recheckFails = false;
    await screen.getByRole("button", { name: "Try again" }).click();
    await expect.element(screen.getByRole("button", { name: "Import 2 records" })).toBeEnabled();

    // Change a column mapping while check fails: Import disables until re-checked.
    recheckFails = true;
    await screen.getByRole("combobox", { name: "Where Email goes" }).click();
    await page.getByRole("option", { name: "Leave out" }).click();
    await expect.element(screen.getByText("Couldn't re-check changes.")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Import" })).toBeDisabled();

    recheckFails = false;
    await screen.getByRole("button", { name: "Try again" }).click();
    const ready = screen.getByRole("button", { name: "Import 2 records" });
    await expect.element(ready).toBeEnabled();
    await ready.click();
    expect(applies).toHaveLength(1);
    expect(applies[0]?.fingerprint).toBe("fp-b-name-skip-skip-");
    expect(applies[0]?.source).toMatchObject({
      _tag: "paste",
      text: "Name,Email\nLumen Works,b@l.test\nBad Row,bad-email",
    });
  });

  it("clears a failed row skip when the row is kept instead, and keeps a locked PDF across kind changes", async () => {
    await page.viewport(1440, 900);
    const host = directory();
    const checks: Array<AvalonEngineTransferCheckInput> = [];
    const statementKinds: Array<string | undefined> = [];
    let failSkipOnce = true;

    const multiKindSpace: AvalonEngineCard = {
      ...space,
      kinds: space.kinds.map((one) => ({ ...one, add: true })),
    };

    const calls: AvalonImportCalls = {
      ...host.calls,
      statement: async (input) => {
        statementKinds.push(input.into?.kind);
        return host.calls.statement(input);
      },
      check: async (input) => {
        checks.push(input);
        if (input.skipRows?.includes(1) && failSkipOnce) {
          failSkipOnce = false;
          return { ok: false, problem: "Skip check failed." };
        }
        return host.calls.check({
          ...input,
          edits: { "2": { email: "ben@lumen.test" } },
        });
      },
    };

    // 1. Skip row 1 fails -> tap "Add anyway" succeeds -> sends ONLY keepBoth: [1] (no skipRows).
    {
      await using screen = await render(
        <div className="mx-auto max-w-2xl bg-background p-4 text-foreground">
          <EngineImportPanel target={target} space={space} online calls={calls} />
        </div>,
      );
      await screen.getByRole("button", { name: "Paste rows" }).click();
      await screen
        .getByRole("textbox", { name: /Paste cells/ })
        .fill("Name\tEmail\nOrbit Studio\ta@o.test");
      await screen.getByRole("button", { name: "Check rows" }).click();
      await expect.element(screen.getByRole("button", { name: "Skip row" })).toBeVisible();

      await screen.getByRole("button", { name: "Skip row" }).click();
      await expect.element(screen.getByText("Skip check failed.")).toBeVisible();
      await expect.element(screen.getByRole("button", { name: "Import" })).toBeDisabled();

      await screen.getByRole("button", { name: "Add anyway" }).click();
      await expect.element(screen.getByRole("button", { name: "Import 2 records" })).toBeEnabled();
      expect(checks.at(-1)?.keepBoth).toEqual([1]);
      expect(checks.at(-1)?.skipRows).toBeUndefined();
    }

    // 2. Changing "Import into" while a locked PDF awaits its password preserves the prompt and unlocks into the new kind.
    {
      await using screen = await render(
        <div className="mx-auto max-w-2xl bg-background p-4 text-foreground">
          <EngineImportPanel target={target} space={multiKindSpace} online calls={calls} />
        </div>,
      );
      await userEvent.upload(
        screen.getByLabelText("Choose a file"),
        new File(["%PDF"], "locked.pdf", { type: "application/pdf" }),
      );
      await expect.element(screen.getByLabelText(/locked.pdf opens with a password/)).toBeVisible();

      await screen.getByLabelText("Import into").click();
      await page.getByRole("option", { name: "People" }).click();
      await expect.element(screen.getByLabelText(/locked.pdf opens with a password/)).toBeVisible();

      await screen.getByLabelText(/locked.pdf opens with a password/).fill("river-9");
      await screen.getByRole("button", { name: "Open it" }).click();
      await expect.element(screen.getByText("Its rows add up to its balances.")).toBeVisible();
      expect(statementKinds).toEqual(["entries", "people"]);
      expect(checks.at(-1)?.kind).toBe("people");
    }
  });

  it("checks a file it was opened with at once, and offers it again after a failed read", async () => {
    const { calls, checks } = directory();
    let reads = 0;
    const given = {
      name: "Contacts.csv",
      read: async () => {
        reads += 1;
        return reads === 1
          ? ({ ok: false, problem: "Couldn't open that file." } as const)
          : ({ ok: true, data: "TmFtZQ==" } as const);
      },
    };
    await using _screen = await render(
      <EngineImportPanel
        target={target}
        space={space}
        kind="entries"
        given={given}
        online
        calls={calls}
      />,
    );
    await expect.element(page.getByText("Couldn't open that file.")).toBeVisible();
    expect(checks).toEqual([]);
    await page.getByRole("button", { name: "Check Contacts.csv" }).click();
    await expect.element(page.getByText("2 rows for Entries")).toBeVisible();
    expect(checks.map((one) => one.source)).toEqual([
      { _tag: "file", name: "Contacts.csv", data: "TmFtZQ==" },
    ]);
  });

  it("says a chosen file couldn't be opened, and takes the next one", async () => {
    const { calls, checks } = directory();
    await using screen = await render(
      <EngineImportPanel target={target} space={space} kind="entries" online calls={calls} />,
    );
    const gone = new File(["Name"], "Contacts.csv", { type: "text/csv" });
    vi.spyOn(gone, "arrayBuffer").mockRejectedValue(new DOMException("Gone", "NotFoundError"));
    const drop = (file: File) => {
      const event = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "dataTransfer", { value: { files: [file] } });
      screen.getByRole("button", { name: "Choose file" }).element().dispatchEvent(event);
    };
    drop(gone);
    await expect.element(screen.getByRole("alert")).toHaveTextContent("Couldn't open that file.");
    expect(checks).toEqual([]);

    drop(new File(["Name"], "Contacts.csv", { type: "text/csv" }));
    await expect.element(page.getByText("2 rows for Entries")).toBeVisible();
    await expect.element(page.getByText("Couldn't open that file.")).not.toBeInTheDocument();
    expect(checks.map((one) => one.source)).toEqual([
      { _tag: "file", name: "Contacts.csv", data: "TmFtZQ==" },
    ]);
  });

  it("exports a list as it is narrowed, or the whole Space, on a phone's width", async () => {
    await page.viewport(390, 844);
    const saved: Array<AvalonSavedFile> = [];
    const sent: Array<AvalonEngineTransferExportInput> = [];
    const files = [
      { kind: "entries", label: "Entries", fileName: "entries.csv", rows: 3, csv: "Name\r\nOrbit" },
      { kind: "people", label: "People", fileName: "people.csv", rows: 1, csv: "Name\r\nAna" },
    ];
    const answer: AvalonEngineTransferExport = {
      space: "directory",
      spaceName: "Directory",
      fileName: "directory.zip",
      files,
      zipBase64: btoa("zip"),
    };
    const ask = { screen: "home", block: "home.all", search: "orbit" };
    await using screen = await render(
      <div className="bg-background p-4 text-foreground">
        <EngineExportPanel
          target={target}
          space={space}
          list={{ label: "All entries", ask, narrowed: true }}
          online
          call={async (input) => {
            sent.push(input);
            if (input.list === undefined) return { ok: true, value: answer };
            const { zipBase64: _, ...one } = answer;
            return { ok: true, value: { ...one, files: files.slice(0, 1) } };
          }}
          onSave={(file) => saved.push(file)}
        />
      </div>,
    );
    await expect.element(screen.getByText(/Only the records your search/)).toBeVisible();
    await screen.getByRole("button", { name: "Download", exact: true }).click();
    await expect.element(screen.getByText("3 records")).toBeVisible();
    await screen.getByRole("combobox", { name: "What to export" }).click();
    await page.getByRole("option", { name: "Everything in Directory" }).click();
    await screen.getByRole("button", { name: "Download", exact: true }).click();
    await expect.element(screen.getByText("1 record", { exact: true })).toBeVisible();
    expect(sent.map((one) => one.list)).toEqual([ask, undefined]);
    expect(saved.map((one) => one.name)).toEqual(["entries.csv", "directory.zip"]);
    expect(Array.from(saved[0]!.bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("offers Import only to who may add, and neither from a device that can't change things", async () => {
    function Items(props: { readonly may: boolean; readonly space: typeof space }) {
      const trigger = useRef<HTMLButtonElement>(null);
      return (
        <Menu defaultOpen>
          <MenuTrigger ref={trigger}>Menu</MenuTrigger>
          <MenuPopup>
            <EngineTransferItems
              online
              imports={engineImports(props.space)}
              exports
              {...props}
              onOpen={() => undefined}
            />
          </MenuPopup>
        </Menu>
      );
    }
    const item = (name: string) => page.getByRole("menuitem", { name });
    {
      await using _screen = await render(<Items may space={space} />);
      await expect.element(item("Import")).toBeVisible();
    }
    {
      const kinds = space.kinds.map(({ add: _, ...kind }) => kind);
      await using _screen = await render(<Items may space={{ ...space, kinds }} />);
      await expect.element(item("Export")).toBeVisible();
      expect(item("Import").elements()).toHaveLength(0);
    }
    await using _screen = await render(<Items may={false} space={space} />);
    await expect.element(item("Export")).toHaveAttribute("aria-disabled", "true");
    await expect.element(item("Import")).toHaveAttribute("aria-disabled", "true");
  });
});
