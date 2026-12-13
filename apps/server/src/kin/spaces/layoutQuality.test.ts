import { assert, describe, it } from "@effect/vitest";
import {
  KIN_SPACE_COMMANDS,
  kinSpaceComposeHome,
  type KinSpaceBlock,
  type KinSpaceBody,
  type KinSpaceOpInput,
} from "@t3tools/contracts";

import { blankSpace } from "./composition.ts";
import { chiefLayoutProblems, humanizeTitle, isIdLikeTitle } from "./layoutQuality.ts";
import { KIN_SPACE_PRESETS } from "./presets.ts";

const makeBody = (name: string, blocks: ReadonlyArray<KinSpaceBlock>): KinSpaceBody => ({
  name,
  version: 1,
  composed: true,
  pages: [{ id: "home", blocks }],
});

const tasksList = (id = "tasks", title: string | undefined = "Open tasks"): KinSpaceBlock => ({
  id,
  type: "list",
  ...(title === undefined ? {} : { title }),
  source: { list: "work" },
  columns: ["title", "state"],
  layout: "rows",
});

const dealsList = (id = "pipeline", title: string | undefined = "Pipeline"): KinSpaceBlock => ({
  id,
  type: "list",
  ...(title === undefined ? {} : { title }),
  source: { list: "deals" },
  columns: ["title", "stage"],
  layout: "board",
  groupBy: "stage",
});

const clientsList = (id = "clients", title: string | undefined = "Clients"): KinSpaceBlock => ({
  id,
  type: "list",
  ...(title === undefined ? {} : { title }),
  source: { list: "clients" },
  columns: ["title", "owner"],
  layout: "rows",
});

const invoicesList = (id = "invoices", title: string | undefined = "Invoices"): KinSpaceBlock => ({
  id,
  type: "list",
  ...(title === undefined ? {} : { title }),
  source: { list: "invoices" },
  columns: ["title", "state", "amount"],
  layout: "rows",
});

const projectsList = (id = "projects", title: string | undefined = "Projects"): KinSpaceBlock => ({
  id,
  type: "list",
  ...(title === undefined ? {} : { title }),
  source: { list: "projects" },
  columns: ["title", "state"],
  layout: "rows",
});

const figureBlock = (
  id: string,
  title: string | undefined,
  list: "work" | "deals" | "clients" | "projects" | "invoices" = "work",
): KinSpaceBlock => ({
  id,
  type: "figure",
  ...(title === undefined ? {} : { title }),
  source: { list },
  agg: { op: "count" },
});

const commandSlot = (id: string, slot: string): KinSpaceBlock => ({
  id,
  type: "slot",
  slot,
});

const addOps = (blocks: ReadonlyArray<KinSpaceBlock>): ReadonlyArray<KinSpaceOpInput> =>
  blocks.map((part) => ({
    op: "add" as const,
    into: "home",
    part: part as unknown as Record<string, unknown>,
  }));

describe("chiefLayoutProblems", () => {
  it("accepts a well-shaped Chief Space with figures and work first, main add, and readable titles", () => {
    const blocks: ReadonlyArray<KinSpaceBlock> = [
      {
        id: "figures",
        type: "container",
        direction: "row",
        blocks: [figureBlock("waiting", "Waiting on you"), figureBlock("late", "Late")],
      },
      tasksList("proofs", "Proofs"),
      {
        id: "actions",
        type: "container",
        direction: "row",
        blocks: [commandSlot("add-task", "newTask")],
      },
    ];
    const problems = chiefLayoutProblems({
      before: blankSpace("Proof studio"),
      after: makeBody("Proof studio", blocks),
      ops: addOps(blocks),
      creating: true,
      blank: false,
    });
    assert.deepStrictEqual(problems, []);
  });

  it("refuses commands placed before work or figures on create and on incremental command move", () => {
    const badBlocks: ReadonlyArray<KinSpaceBlock> = [
      {
        id: "actions",
        type: "container",
        direction: "row",
        blocks: [commandSlot("add-task", "newTask")],
      },
      tasksList("proofs", "Proofs"),
    ];
    const onCreate = chiefLayoutProblems({
      before: blankSpace("Proof studio"),
      after: makeBody("Proof studio", badBlocks),
      ops: addOps(badBlocks),
      creating: true,
      blank: false,
    });
    assert.lengthOf(onCreate, 1);
    assert.strictEqual(onCreate[0]?.code, "bad_value");
    assert.strictEqual(onCreate[0]?.part, "actions");
    assert.strictEqual(onCreate[0]?.at, "ops[0]");
    assert.include(onCreate[0]?.message ?? "", "before commands");

    // Incremental move putting an existing command ahead of work returns a ready move fix.
    const before = makeBody("Proof studio", [
      tasksList("proofs", "Proofs"),
      commandSlot("add-task", "newTask"),
    ]);
    const after = makeBody("Proof studio", [
      commandSlot("add-task", "newTask"),
      tasksList("proofs", "Proofs"),
    ]);
    const onMove = chiefLayoutProblems({
      before,
      after,
      ops: [{ op: "move", part: "add-task", into: "home", after: "start" }],
      creating: false,
      blank: false,
    });
    assert.lengthOf(onMove, 1);
    assert.strictEqual(onMove[0]?.part, "add-task");
    assert.deepStrictEqual(onMove[0]?.fix, {
      op: "move",
      part: "add-task",
      into: "home",
      after: "proofs",
    });
  });

  it("refuses secondary utility commands before primary adds and off-primary adds before the page's main add", () => {
    const secondaryFirst: ReadonlyArray<KinSpaceBlock> = [
      clientsList("directory", "Clients"),
      {
        id: "bar",
        type: "container",
        direction: "row",
        blocks: [
          commandSlot("import-btn", "importClients"),
          commandSlot("new-client", "newClient"),
        ],
      },
    ];
    const problems1 = chiefLayoutProblems({
      before: blankSpace("Client desk"),
      after: makeBody("Client desk", secondaryFirst),
      ops: addOps(secondaryFirst),
      creating: true,
      blank: false,
    });
    assert.isTrue(
      problems1.some((one) => one.part === "import-btn" && one.message.includes("main add")),
    );

    // Primary work is tasks (`work`), secondary list is projects; `newProject` before `newTask` is refused.
    const wrongDomainFirst: ReadonlyArray<KinSpaceBlock> = [
      tasksList("tasks", "Open tasks"),
      projectsList("projects", "Active projects"),
      {
        id: "bar",
        type: "container",
        direction: "row",
        blocks: [commandSlot("add-proj", "newProject"), commandSlot("add-task", "newTask")],
      },
    ];
    const problems2 = chiefLayoutProblems({
      before: blankSpace("Delivery"),
      after: makeBody("Delivery", wrongDomainFirst),
      ops: addOps(wrongDomainFirst),
      creating: true,
      blank: false,
    });
    assert.isTrue(
      problems2.some(
        (one) =>
          one.part === "add-proj" &&
          one.allowed?.includes("newTask") &&
          one.message.includes("primary work"),
      ),
    );

    // Putting `newTask` first passes.
    const mainFirst: ReadonlyArray<KinSpaceBlock> = [
      tasksList("tasks", "Open tasks"),
      projectsList("projects", "Active projects"),
      {
        id: "bar",
        type: "container",
        direction: "row",
        blocks: [commandSlot("add-task", "newTask"), commandSlot("add-proj", "newProject")],
      },
    ];
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: blankSpace("Delivery"),
        after: makeBody("Delivery", mainFirst),
        ops: addOps(mainFirst),
        creating: true,
        blank: false,
      }),
      [],
    );
  });

  it("caps secondary commands at 3 (4 total) on work pages and refuses unrelated adds", () => {
    // 4 money commands on an invoices page: 1 main + 3 secondary -> allowed.
    const fourMoney: ReadonlyArray<KinSpaceBlock> = [
      invoicesList("inv", "Invoices"),
      {
        id: "bar",
        type: "container",
        direction: "row",
        blocks: [
          commandSlot("c1", "newInvoice"),
          commandSlot("c2", "newExpense"),
          commandSlot("c3", "newReceipt"),
          commandSlot("c4", "addBills"),
        ],
      },
    ];
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: blankSpace("Billing"),
        after: makeBody("Billing", fourMoney),
        ops: addOps(fourMoney),
        creating: true,
        blank: false,
      }),
      [],
    );

    // 5 money commands -> limit error.
    const fiveMoney: ReadonlyArray<KinSpaceBlock> = [
      invoicesList("inv", "Invoices"),
      {
        id: "bar",
        type: "container",
        direction: "row",
        blocks: [
          commandSlot("c1", "newInvoice"),
          commandSlot("c2", "newExpense"),
          commandSlot("c3", "newReceipt"),
          commandSlot("c4", "addBills"),
          commandSlot("c5", "exchangeRates"),
        ],
      },
    ];
    const tooMany = chiefLayoutProblems({
      before: blankSpace("Billing"),
      after: makeBody("Billing", fiveMoney),
      ops: addOps(fiveMoney),
      creating: true,
      blank: false,
    });
    assert.isTrue(tooMany.some((one) => one.code === "limit" && one.part === "c5"));

    // Unrelated add (`newInvoice`) on a tasks-only Space is refused even if `controlsOnly: true` is passed.
    const unrelated: ReadonlyArray<KinSpaceBlock> = [
      tasksList("tasks", "Open tasks"),
      commandSlot("add-task", "newTask"),
      commandSlot("add-inv", "newInvoice"),
    ];
    const problems = chiefLayoutProblems({
      before: blankSpace("Task board"),
      after: makeBody("Task board", unrelated),
      ops: addOps(unrelated),
      creating: true,
      blank: false,
      controlsOnly: true,
    });
    assert.isTrue(
      problems.some(
        (one) =>
          one.code === "bad_value" &&
          one.part === "add-inv" &&
          one.allowed?.includes("newTask") &&
          one.message.includes("isn't shown"),
      ),
    );
  });

  it("refuses id-like titles and missing titles on create/rebuild, with humanized fixes", () => {
    assert.isTrue(isIdLikeTitle("open-tasks"));
    assert.isTrue(isIdLikeTitle("waiting_on_you"));
    assert.isTrue(isIdLikeTitle("taskQueue"));
    assert.isTrue(isIdLikeTitle("newInvoice"));
    assert.isTrue(isIdLikeTitle("list:bookings"));
    assert.isTrue(isIdLikeTitle("xSpace9a2f"));
    assert.isTrue(isIdLikeTitle("pipeline", "pipeline"));
    assert.isFalse(isIdLikeTitle("Pipeline", "pipeline"));
    assert.isFalse(isIdLikeTitle("Follow-ups"));
    assert.isFalse(isIdLikeTitle("Q4 Pipeline"));
    assert.strictEqual(humanizeTitle("open-tasks"), "Open tasks");
    assert.strictEqual(humanizeTitle("taskQueue"), "Task queue");
    assert.strictEqual(humanizeTitle("list:bookings"), "Bookings");

    const blocks: ReadonlyArray<KinSpaceBlock> = [
      tasksList("open-tasks", "open_tasks"),
      figureBlock("late-count", undefined),
    ];
    const problems = chiefLayoutProblems({
      before: blankSpace("proof_studio"),
      after: {
        name: "proof_studio",
        version: 1,
        composed: true,
        pages: [
          { id: "home", blocks },
          { id: "client-notes", blocks: [clientsList("notes-list", "Client notes")] },
        ],
      },
      ops: [...addOps(blocks), { op: "page.add", page: { id: "client-notes" } }],
      creating: true,
      blank: false,
    });
    assert.isTrue(problems.some((one) => one.allowed?.includes("Proof studio")));
    assert.isTrue(
      problems.some(
        (one) =>
          one.part === "open-tasks" && one.allowed?.includes("Open tasks") && one.fix !== undefined,
      ),
    );
    assert.isTrue(
      problems.some(
        (one) =>
          one.part === "late-count" && one.allowed?.includes("Late count") && one.fix !== undefined,
      ),
    );
    assert.isTrue(
      problems.some(
        (one) =>
          one.part === "client-notes" &&
          one.allowed?.includes("Client notes") &&
          one.fix !== undefined,
      ),
    );
  });

  it("refuses command-only pages unless controlsOnly:true, while preserving single setup Cash desk and empty rebuilds", () => {
    const invoiceOnly = [commandSlot("inv-btn", "newInvoice")];
    const refused = chiefLayoutProblems({
      before: blankSpace("Studio desk"),
      after: makeBody("Studio desk", invoiceOnly),
      ops: addOps(invoiceOnly),
      creating: true,
      blank: false,
    });
    assert.lengthOf(refused, 1);
    assert.strictEqual(refused[0]?.code, "bad_value");
    assert.include(refused[0]?.allowed ?? [], "controlsOnly:true");

    // Explicit `controlsOnly: true` allows single button or full intake board.
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: blankSpace("Studio desk"),
        after: makeBody("Studio desk", invoiceOnly),
        ops: addOps(invoiceOnly),
        creating: true,
        blank: false,
        controlsOnly: true,
      }),
      [],
    );
    const allCommands: ReadonlyArray<KinSpaceBlock> = [
      {
        id: "forms",
        type: "container",
        direction: "column",
        blocks: Object.keys(KIN_SPACE_COMMANDS).map((slot, i) => commandSlot(`open-${i}`, slot)),
      },
    ];
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: blankSpace("Intake"),
        after: makeBody("Intake", allCommands),
        ops: addOps(allCommands),
        creating: true,
        blank: false,
        controlsOnly: true,
      }),
      [],
    );

    // Single setup request (legacy Cash desk) stays allowed without `controlsOnly: true`.
    const cashDesk = [commandSlot("setup", "bankAlerts")];
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: blankSpace("Cash desk"),
        after: makeBody("Cash desk", cashDesk),
        ops: addOps(cashDesk),
        creating: true,
        blank: false,
      }),
      [],
    );

    // Empty blank rebuild (`ops: []`) stays allowed.
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: blankSpace("Ledger"),
        after: blankSpace("Ledger"),
        ops: [],
        creating: false,
        blank: true,
      }),
      [],
    );

    // Adding a command to single-setup Cash desk without work or `controlsOnly: true` is refused.
    const turnedButtonOnly = chiefLayoutProblems({
      before: makeBody("Cash desk", cashDesk),
      after: makeBody("Cash desk", [...cashDesk, commandSlot("inv-btn", "newInvoice")]),
      ops: [{ op: "add", into: "home", part: { id: "inv-btn", type: "slot", slot: "newInvoice" } }],
      creating: false,
      blank: false,
    });
    assert.isTrue(turnedButtonOnly.some((one) => one.allowed?.includes("controlsOnly:true")));
  });

  it("preserves all five starter rebuilds and non-command edits on legacy layouts", () => {
    for (const [id, preset] of Object.entries(KIN_SPACE_PRESETS)) {
      const expanded = kinSpaceComposeHome(id, preset);
      const rebuilt: KinSpaceBody = { ...expanded, name: `My ${id}`, composed: true };
      const ops: Array<KinSpaceOpInput> = rebuilt.pages.flatMap(
        ({ id: pageId, blocks, ...rest }) => [
          ...(pageId === "home"
            ? []
            : [{ op: "page.add" as const, page: { id: pageId, ...rest } }]),
          ...blocks.map((part) => ({
            op: "add" as const,
            into: pageId,
            part: part as unknown as Record<string, unknown>,
          })),
        ],
      );
      assert.deepStrictEqual(
        chiefLayoutProblems({
          before: blankSpace(rebuilt.name),
          after: rebuilt,
          ops,
          creating: true,
          blank: false,
        }),
        [],
        `starter rebuild ${id}`,
      );
    }

    // Legacy layout edit that changes a list layout or adds an untitled figure does not fail.
    const prospects = KIN_SPACE_PRESETS.prospects!;
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: prospects,
        after: { ...prospects, name: "Rhea Prospects" },
        ops: [{ op: "name", name: "Rhea Prospects" }],
        creating: false,
        blank: false,
      }),
      [],
    );

    const legacyCashDesk = makeBody("Cash desk", [commandSlot("setup", "bankAlerts")]);
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: legacyCashDesk,
        after: makeBody("Cash desk", [
          figureBlock("total", undefined, "deals"),
          commandSlot("setup", "bankAlerts"),
        ]),
        ops: [
          {
            op: "add",
            into: "home",
            after: "start",
            part: { id: "total", type: "figure", source: { list: "deals" }, agg: { op: "count" } },
          },
        ],
        creating: false,
        blank: false,
      }),
      [],
    );

    // Adding a valid command to an existing legacy layout that already had a command before work does not fail on the pre-existing block.
    const legacyBefore = makeBody("Legacy sales", [
      commandSlot("old-add", "newDeal"),
      dealsList("pipeline", "Pipeline"),
      clientsList("prospects", "Prospects"),
    ]);
    const legacyAfter = makeBody("Legacy sales", [
      commandSlot("old-add", "newDeal"),
      dealsList("pipeline", "Pipeline"),
      clientsList("prospects", "Prospects"),
      commandSlot("new-client", "newClient"),
    ]);
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: legacyBefore,
        after: legacyAfter,
        ops: [
          { op: "add", into: "home", part: { id: "new-client", type: "slot", slot: "newClient" } },
        ],
        creating: false,
        blank: false,
      }),
      [],
    );
  });
});
