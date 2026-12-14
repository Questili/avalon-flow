import { assert, describe, it } from "@effect/vitest";
import {
  KIN_SPACE_COMMANDS,
  kinSpaceComposeHome,
  type KinSpaceBlock,
  type KinSpaceBody,
  type KinSpaceField,
  type KinSpaceList,
  type KinSpaceOpInput,
  type KinSpaceWhere,
} from "@t3tools/contracts";

import { blankSpace } from "./composition.ts";
import { chiefLayoutProblems, humanizeTitle, isIdLikeTitle } from "./layoutQuality.ts";
import { applyOps } from "./patch.ts";
import { KIN_SPACE_PRESETS, registerStarter } from "./presets.ts";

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
  list: KinSpaceList = "work",
  where?: ReadonlyArray<KinSpaceWhere>,
): KinSpaceBlock => ({
  id,
  type: "figure",
  ...(title === undefined ? {} : { title }),
  source: { list, ...(where === undefined ? {} : { where }) },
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
        blocks: [
          figureBlock("waiting", "Waiting on you", "work", [
            { field: "state", op: "is", value: "waiting" },
          ]),
          figureBlock("late", "Late", "work", [{ field: "due", op: "before", value: "today" }]),
        ],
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

  it("rejects newly introduced duplicate lists, figures, list.total+sum, and repeated native slots with safe fixes", () => {
    const fieldsOf = (list: KinSpaceList): ReadonlyArray<KinSpaceField> => {
      if (list === "deals") {
        return [
          { name: "title", label: "Deal", kind: "text", writes: true },
          {
            name: "stage",
            label: "Stage",
            kind: "choice",
            writes: true,
            options: [{ id: "new", name: "New" }],
          },
          { name: "value", label: "Value", kind: "money", writes: true },
          { name: "expected", label: "Expected", kind: "date", writes: true },
        ];
      }
      return [
        { name: "title", label: "Title", kind: "text", writes: true },
        {
          name: "state",
          label: "State",
          kind: "choice",
          writes: true,
          options: [
            { id: "open", name: "Open" },
            { id: "doing", name: "Doing" },
            { id: "waiting", name: "Waiting" },
          ],
        },
        { name: "due", label: "Due", kind: "date", writes: true },
        { name: "openBugs", label: "Open bugs", kind: "number", writes: true },
      ];
    };

    // D1: same visible list records/conditions despite different sort, title, or layout -> use views.
    const existingRows: KinSpaceBlock = {
      id: "tasks-rows",
      type: "list",
      title: "Open tasks",
      source: {
        list: "work",
        where: [
          { field: "state", op: "in", value: ["open", "doing"] },
          { field: "due", op: "set" },
        ],
        sort: { field: "due", dir: "asc" },
      },
      columns: ["title", "state"],
      layout: "rows",
      views: ["rows", "table"],
    };
    const duplicateBoard: KinSpaceBlock = {
      id: "tasks-board",
      type: "list",
      title: "Tasks by status",
      source: {
        list: "work",
        where: [
          { field: "due", op: "set", value: "ignored" },
          { field: "state", op: "in", value: ["doing", "open"] },
        ],
        sort: { field: "title", dir: "desc" },
      },
      columns: ["title", "state"],
      layout: "board",
      groupBy: "state",
    };
    const d1Before = makeBody("Work desk", [existingRows]);
    const d1Op: KinSpaceOpInput = {
      op: "add",
      into: "home",
      part: duplicateBoard as unknown as Record<string, unknown>,
    };
    const d1After = applyOps(d1Before, [d1Op], fieldsOf);
    assert.isTrue(d1After.ok);
    if (!d1After.ok) return;
    const d1Problems = chiefLayoutProblems({
      before: d1Before,
      after: d1After.body,
      ops: [d1Op],
      creating: false,
      blank: false,
    });
    assert.lengthOf(d1Problems, 1);
    assert.strictEqual(d1Problems[0]?.part, "tasks-board");
    assert.strictEqual(d1Problems[0]?.at, "ops[0]");
    assert.include(d1Problems[0]?.message ?? "", "views");
    assert.deepStrictEqual(d1Problems[0]?.fix, {
      op: "set",
      part: "tasks-rows",
      props: { views: ["rows", "table", "board"] },
    });
    const d1Fixed = applyOps(d1Before, [d1Problems[0]!.fix as KinSpaceOpInput], fieldsOf);
    assert.isTrue(d1Fixed.ok);
    if (!d1Fixed.ok) return;
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: d1Before,
        after: d1Fixed.body,
        ops: [d1Problems[0]!.fix as KinSpaceOpInput],
        creating: false,
        blank: false,
      }),
      [],
    );

    // D2: two figures with same source scope, aggregation, and groupBy (despite different titles, where order, or sort).
    const dupFigures: ReadonlyArray<KinSpaceBlock> = [
      {
        id: "fig-a",
        type: "figure",
        title: "Waiting tasks",
        source: {
          list: "work",
          where: [
            { field: "state", op: "is", value: "waiting" },
            { field: "title", op: "has", value: "Proof" },
          ],
          sort: { field: "due", dir: "asc" },
        },
        agg: { op: "count" },
      },
      {
        id: "fig-b",
        type: "figure",
        title: "Proofs waiting",
        source: {
          list: "work",
          where: [
            { field: "title", op: "has", value: "proof" },
            { field: "state", op: "in", value: ["waiting"] },
          ],
          sort: { field: "title", dir: "desc" },
        },
        agg: { op: "count" },
      },
    ];
    const d2Problems = chiefLayoutProblems({
      before: blankSpace("Proofs"),
      after: makeBody("Proofs", dupFigures),
      ops: addOps(dupFigures),
      creating: true,
      blank: false,
    });
    assert.lengthOf(d2Problems, 1);
    assert.strictEqual(d2Problems[0]?.part, "fig-b");
    assert.strictEqual(d2Problems[0]?.at, "ops[1]");
    assert.include(d2Problems[0]?.message ?? "", "fig-a");

    // D3: list.total + same-scope sum figure (both on create and on incremental add).
    const sumFigure: KinSpaceBlock = {
      id: "bugs",
      type: "figure",
      title: "Open bugs",
      source: { list: "list:releases", where: [{ field: "state", op: "not", value: "dropped" }] },
      agg: { op: "sum", field: "openBugs" },
    };
    const totalList: KinSpaceBlock = {
      id: "releases",
      type: "list",
      title: "Release schedule",
      source: {
        list: "list:releases",
        where: [{ field: "state", op: "not", value: "dropped" }],
        sort: { field: "due", dir: "asc" },
      },
      columns: ["title", "openBugs"],
      layout: "rows",
      total: "openBugs",
    };
    const d3Create = chiefLayoutProblems({
      before: blankSpace("Releases"),
      after: makeBody("Releases", [sumFigure, totalList]),
      ops: addOps([sumFigure, totalList]),
      creating: true,
      blank: false,
    });
    assert.lengthOf(d3Create, 1);
    assert.strictEqual(d3Create[0]?.part, "releases");
    assert.strictEqual(d3Create[0]?.at, "ops[1]");
    assert.include(d3Create[0]?.message ?? "", "bugs");
    assert.isDefined(d3Create[0]?.fix);
    const fixedCreateOps: ReadonlyArray<KinSpaceOpInput> = [
      addOps([sumFigure])[0]!,
      d3Create[0]!.fix as KinSpaceOpInput,
    ];
    const d3CreateFixed = applyOps(blankSpace("Releases"), fixedCreateOps, fieldsOf);
    assert.isTrue(d3CreateFixed.ok);
    if (!d3CreateFixed.ok) return;
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: blankSpace("Releases"),
        after: d3CreateFixed.body,
        ops: fixedCreateOps,
        creating: true,
        blank: false,
      }),
      [],
    );

    // Incremental: adding a same-scope sum figure when a list already has `total` offers `{ op: "set", part, props: { total: null } }`.
    const d3Before = makeBody("Releases", [totalList]);
    const d3AddFig: KinSpaceOpInput = {
      op: "add",
      into: "home",
      after: "start",
      part: sumFigure as unknown as Record<string, unknown>,
    };
    const d3IncAfter = applyOps(d3Before, [d3AddFig], fieldsOf);
    assert.isTrue(d3IncAfter.ok);
    if (!d3IncAfter.ok) return;
    const d3Inc = chiefLayoutProblems({
      before: d3Before,
      after: d3IncAfter.body,
      ops: [d3AddFig],
      creating: false,
      blank: false,
    });
    assert.lengthOf(d3Inc, 1);
    assert.strictEqual(d3Inc[0]?.part, "releases");
    assert.strictEqual(d3Inc[0]?.at, "ops[0]");
    assert.deepStrictEqual(d3Inc[0]?.fix, {
      op: "set",
      part: "releases",
      props: { total: null },
    });
    // Sending that fix + the sum figure atomically succeeds.
    const d3AtomicOps = [d3Inc[0]!.fix as KinSpaceOpInput, d3AddFig];
    const d3Atomic = applyOps(d3Before, d3AtomicOps, fieldsOf);
    assert.isTrue(d3Atomic.ok);
    if (!d3Atomic.ok) return;
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: d3Before,
        after: d3Atomic.body,
        ops: d3AtomicOps,
        creating: false,
        blank: false,
      }),
      [],
    );

    // D4: repeated identical native work list slot or dealFilters.
    const dupSlots: ReadonlyArray<KinSpaceBlock> = [
      { id: "q1", type: "slot", slot: "taskQueue", title: "Task queue" },
      { id: "q2", type: "slot", slot: "taskQueue", title: "Second queue" },
      { id: "f1", type: "slot", slot: "dealFilters" },
      { id: "f2", type: "slot", slot: "dealFilters" },
    ];
    const d4Problems = chiefLayoutProblems({
      before: blankSpace("Ops"),
      after: makeBody("Ops", dupSlots),
      ops: addOps(dupSlots),
      creating: true,
      blank: false,
    });
    assert.lengthOf(d4Problems, 2);
    assert.isTrue(d4Problems.some((one) => one.part === "q2" && one.message.includes("taskQueue")));
    assert.isTrue(
      d4Problems.some((one) => one.part === "f2" && one.message.includes("dealFilters")),
    );
  });

  it("allows filtered comparisons without list caps, per-tab variants, atomic replacements, and Releases shapes", () => {
    // Five differently filtered lists on one page (no arbitrary list cap) + distinct figures.
    const comparisonBlocks: ReadonlyArray<KinSpaceBlock> = [
      {
        id: "nums",
        type: "container",
        direction: "row",
        blocks: [
          {
            id: "count-open",
            type: "figure",
            title: "Open count",
            source: { list: "deals" },
            agg: { op: "count" },
          },
          {
            id: "sum-value",
            type: "figure",
            title: "Open value",
            source: { list: "deals" },
            agg: { op: "sum", field: "value" },
          },
          {
            id: "sum-by-stage",
            type: "figure",
            title: "Value by stage",
            source: { list: "deals" },
            agg: { op: "sum", field: "value" },
            groupBy: "stage",
          },
        ],
      },
      ...(["open", "doing", "waiting", "done", "dropped"] as const).map((state): KinSpaceBlock => ({
        id: `tasks-${state}`,
        type: "list",
        title: `Tasks ${state}`,
        source: { list: "work", where: [{ field: "state", op: "is", value: state }] },
        columns: ["title", "state"],
        layout: "rows",
      })),
    ];
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: blankSpace("Task comparison"),
        after: makeBody("Task comparison", comparisonBlocks),
        ops: addOps(comparisonBlocks),
        creating: true,
        blank: false,
      }),
      [],
    );

    // Per-tab variants: identical list, figure, and native slot on different tab pages are allowed.
    const tabbedBody: KinSpaceBody = {
      name: "Work views",
      version: 1,
      composed: true,
      pages: [
        {
          id: "home",
          title: "Rows",
          blocks: [
            figureBlock("open-home", "Open tasks", "work"),
            tasksList("tasks-home", "Open tasks"),
            { id: "queue-home", type: "slot", slot: "taskQueue", title: "Task queue" },
          ],
        },
        {
          id: "board-tab",
          title: "Board",
          blocks: [
            figureBlock("open-board", "Open tasks", "work"),
            {
              id: "tasks-board",
              type: "list",
              title: "Open tasks",
              source: { list: "work" },
              columns: ["title", "state"],
              layout: "board",
              groupBy: "state",
            },
            { id: "queue-board", type: "slot", slot: "taskQueue", title: "Task queue" },
          ],
        },
      ],
    };
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: blankSpace("Work views"),
        after: tabbedBody,
        ops: [],
        creating: true,
        blank: false,
      }),
      [],
    );

    // Atomic replacement: adding a replacement list and removing the old one in the same batch succeeds.
    const replaceBefore = makeBody("Tasks", [tasksList("old-tasks", "Open tasks")]);
    const replacementBoard: KinSpaceBlock = {
      id: "new-tasks",
      type: "list",
      title: "Task board",
      source: { list: "work" },
      columns: ["title", "state"],
      layout: "board",
      groupBy: "state",
    };
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: replaceBefore,
        after: makeBody("Tasks", [replacementBoard]),
        ops: [
          {
            op: "add",
            into: "home",
            part: replacementBoard as unknown as Record<string, unknown>,
          },
          { op: "remove", part: "old-tasks" },
        ],
        creating: false,
        blank: false,
      }),
      [],
    );

    // Register starter parity.
    const reg = registerStarter("Releases", "list:releases", ["title", "owner", "state", "due"]);
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: blankSpace("Releases"),
        after: reg,
        ops: [],
        creating: true,
        blank: false,
      }),
      [],
    );

    // Releases evidence shape (`input-release.json` + `input-simpler.json`):
    // `bugs` figure sums openBugs over `state in [open, doing, waiting]`, while `releases` list has
    // `state not dropped` + `total: "openBugs"` (different scopes -> allowed), and clearing `total`
    // and container title in `input-simpler` is also allowed.
    const releasesBody: KinSpaceBody = {
      name: "Releases",
      version: 1,
      composed: true,
      pages: [
        {
          id: "home",
          blocks: [
            {
              id: "numbers",
              type: "container",
              direction: "row",
              title: "Release summary",
              blocks: [
                figureBlock("signoff", "Needs sign-off", "list:releases", [
                  { field: "state", op: "is", value: "waiting" },
                ]),
                figureBlock("late", "Late", "list:releases", [
                  { field: "due", op: "before", value: "today" },
                  { field: "state", op: "in", value: ["open", "doing", "waiting"] },
                ]),
                figureBlock("soon", "Shipping in 7 days", "list:releases", [
                  { field: "due", op: "after", value: "today-1" },
                  { field: "due", op: "before", value: "today+7" },
                  { field: "state", op: "in", value: ["open", "doing", "waiting"] },
                ]),
                {
                  id: "bugs",
                  type: "figure",
                  title: "Open bugs",
                  source: {
                    list: "list:releases",
                    where: [{ field: "state", op: "in", value: ["open", "doing", "waiting"] }],
                  },
                  agg: { op: "sum", field: "openBugs" },
                },
              ],
            },
            {
              id: "add",
              type: "actions",
              title: "Add release",
              items: [
                {
                  id: "new-release",
                  label: "New release",
                  op: "record.add",
                  list: "list:releases",
                  ask: ["title"],
                },
              ],
            },
            {
              id: "releases",
              type: "list",
              title: "Release schedule",
              layout: "rows",
              groupBy: "state",
              views: ["rows", "board", "calendar"],
              source: {
                list: "list:releases",
                where: [{ field: "state", op: "not", value: "dropped" }],
                sort: { field: "due", dir: "asc" },
              },
              columns: ["title", "state", "owner", "due", "openBugs"],
              total: "openBugs",
              opens: "release",
            },
          ],
        },
        {
          id: "release",
          title: "Release",
          param: "key",
          blocks: [
            {
              id: "details",
              type: "record",
              list: "list:releases",
              fields: ["title", "state", "owner", "due", "openBugs"],
              title: "Release details",
            },
          ],
        },
      ],
    };
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: blankSpace("Releases"),
        after: releasesBody,
        ops: [],
        creating: true,
        blank: false,
      }),
      [],
    );
    const simplerOps: ReadonlyArray<KinSpaceOpInput> = [
      { op: "set", part: "releases", props: { total: null } },
      { op: "set", part: "numbers", props: { title: null } },
    ];
    const simplerAfter: KinSpaceBody = {
      ...releasesBody,
      pages: releasesBody.pages.map((page) =>
        page.id !== "home"
          ? page
          : {
              ...page,
              blocks: page.blocks.map((block) => {
                if (block.id === "numbers" && block.type === "container") {
                  const { title: _t, ...rest } = block;
                  return rest;
                }
                if (block.id === "releases" && block.type === "list") {
                  const { total: _tot, ...rest } = block;
                  return rest;
                }
                return block;
              }),
            },
      ),
    };
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: releasesBody,
        after: simplerAfter,
        ops: simplerOps,
        creating: false,
        blank: false,
      }),
      [],
    );
  });

  it("handles hidden, nested, and legacy pre-existing duplicates accurately", () => {
    // Hidden duplicate (directly or inside a hidden container) is allowed; revealing it is refused.
    const hiddenContainerBefore = makeBody("Desk", [
      tasksList("tasks-a", "Open tasks"),
      {
        id: "archived-box",
        type: "container",
        hidden: true,
        blocks: [tasksList("tasks-b", "Duplicate tasks")],
      },
    ]);
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: blankSpace("Desk"),
        after: hiddenContainerBefore,
        ops: addOps(hiddenContainerBefore.pages[0]!.blocks),
        creating: true,
        blank: false,
      }),
      [],
    );
    const revealedAfter = makeBody("Desk", [
      tasksList("tasks-a", "Open tasks"),
      {
        id: "archived-box",
        type: "container",
        blocks: [tasksList("tasks-b", "Duplicate tasks")],
      },
    ]);
    const revealProblems = chiefLayoutProblems({
      before: hiddenContainerBefore,
      after: revealedAfter,
      ops: [{ op: "set", part: "archived-box", props: { hidden: false } }],
      creating: false,
      blank: false,
    });
    assert.lengthOf(revealProblems, 1);
    assert.strictEqual(revealProblems[0]?.part, "tasks-b");
    assert.strictEqual(revealProblems[0]?.at, "ops[0]");

    // Nested duplicates across containers (including side column) are caught.
    const nestedDups: ReadonlyArray<KinSpaceBlock> = [
      {
        id: "main-box",
        type: "container",
        blocks: [
          figureBlock("f1", "Open tasks", "work"),
          { id: "q1", type: "slot", slot: "taskQueue", title: "Task queue" },
        ],
      },
      {
        id: "side-box",
        type: "container",
        column: "side",
        blocks: [
          figureBlock("f2", "All tasks", "work"),
          { id: "q2", type: "slot", slot: "taskQueue", title: "Queue copy" },
        ],
      },
    ];
    const nestedProblems = chiefLayoutProblems({
      before: blankSpace("Nested"),
      after: makeBody("Nested", nestedDups),
      ops: addOps(nestedDups),
      creating: true,
      blank: false,
    });
    assert.lengthOf(nestedProblems, 2);
    assert.isTrue(nestedProblems.some((one) => one.part === "f2"));
    assert.isTrue(nestedProblems.some((one) => one.part === "q2"));

    // Legacy layout with pre-existing duplicate lists and `PROSPECTS` pre-existing `open-value` + `pipeline.total`
    // allows unrelated edits, while refusing a newly added third duplicate.
    const legacyDupBefore = makeBody("Legacy", [
      tasksList("t1", "Tasks"),
      tasksList("t2", "Tasks copy"),
    ]);
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: legacyDupBefore,
        after: { ...legacyDupBefore, name: "Renamed legacy" },
        ops: [{ op: "name", name: "Renamed legacy" }],
        creating: false,
        blank: false,
      }),
      [],
    );
    const addedThird = chiefLayoutProblems({
      before: legacyDupBefore,
      after: makeBody("Legacy", [
        tasksList("t1", "Tasks"),
        tasksList("t2", "Tasks copy"),
        tasksList("t3", "Tasks third"),
      ]),
      ops: [
        {
          op: "add",
          into: "home",
          part: tasksList("t3", "Tasks third") as unknown as Record<string, unknown>,
        },
      ],
      creating: false,
      blank: false,
    });
    assert.lengthOf(addedThird, 1);
    assert.strictEqual(addedThird[0]?.part, "t3");

    // Changing `pipeline` layout on legacy `PROSPECTS` does not trip on pre-existing `open-value` + `pipeline.total`.
    const prospects = KIN_SPACE_PRESETS.prospects!;
    const prospectsRows: KinSpaceBody = {
      ...prospects,
      pages: prospects.pages.map((page) =>
        page.id !== "home"
          ? page
          : {
              ...page,
              blocks: page.blocks.map((block) => {
                if (block.id !== "pipeline" || block.type !== "list") return block;
                const { groupBy: _g, ...rest } = block;
                return { ...rest, layout: "rows" as const };
              }),
            },
      ),
    };
    assert.deepStrictEqual(
      chiefLayoutProblems({
        before: prospects,
        after: prospectsRows,
        ops: [{ op: "set", part: "pipeline", props: { layout: "rows", groupBy: null } }],
        creating: false,
        blank: false,
      }),
      [],
    );
  });

  it("closes side-column, container, hiding-work, moving-work, revealing-command, and action-edit bypasses", () => {
    // 1. Side-column bypasses: command in side before main work, main command before side work,
    //    command before work inside side column, and command before work inside main column.
    const sideFirst: ReadonlyArray<KinSpaceBlock> = [
      { id: "add-task", type: "slot", slot: "newTask", column: "side" },
      tasksList("tasks", "Open tasks"),
    ];
    assert.isTrue(
      chiefLayoutProblems({
        before: blankSpace("Side bypass"),
        after: makeBody("Side bypass", sideFirst),
        ops: addOps(sideFirst),
        creating: true,
        blank: false,
      }).some((one) => one.part === "add-task" && one.message.includes("before commands")),
    );

    const mainCmdBeforeSideWork: ReadonlyArray<KinSpaceBlock> = [
      commandSlot("add-task", "newTask"),
      { ...tasksList("tasks", "Open tasks"), column: "side" },
    ];
    assert.isTrue(
      chiefLayoutProblems({
        before: blankSpace("Main before side"),
        after: makeBody("Main before side", mainCmdBeforeSideWork),
        ops: addOps(mainCmdBeforeSideWork),
        creating: true,
        blank: false,
      }).some((one) => one.part === "add-task"),
    );

    const cmdBeforeSideWork: ReadonlyArray<KinSpaceBlock> = [
      tasksList("tasks", "Open tasks"),
      { id: "add-task", type: "slot", slot: "newTask", column: "side" },
      { ...figureBlock("waiting", "Waiting", "work"), column: "side" },
    ];
    assert.isTrue(
      chiefLayoutProblems({
        before: blankSpace("Inside side"),
        after: makeBody("Inside side", cmdBeforeSideWork),
        ops: addOps(cmdBeforeSideWork),
        creating: true,
        blank: false,
      }).some((one) => one.part === "add-task"),
    );

    const cmdBeforeMainWorkWhenSideFirst: ReadonlyArray<KinSpaceBlock> = [
      { ...figureBlock("waiting", "Waiting", "work"), column: "side" },
      commandSlot("add-task", "newTask"),
      tasksList("tasks", "Open tasks"),
    ];
    assert.isTrue(
      chiefLayoutProblems({
        before: blankSpace("Inside main"),
        after: makeBody("Inside main", cmdBeforeMainWorkWhenSideFirst),
        ops: addOps(cmdBeforeMainWorkWhenSideFirst),
        creating: true,
        blank: false,
      }).some((one) => one.part === "add-task"),
    );

    // 2. Container bypasses: mixed `[dealFilters, newDeal]` and `[emptyContainer, newTask]` before work.
    const mixedContainer: ReadonlyArray<KinSpaceBlock> = [
      {
        id: "header",
        type: "container",
        direction: "row",
        blocks: [commandSlot("filters", "dealFilters"), commandSlot("add-deal", "newDeal")],
      },
      dealsList("pipeline", "Pipeline"),
    ];
    assert.isTrue(
      chiefLayoutProblems({
        before: blankSpace("Mixed container"),
        after: makeBody("Mixed container", mixedContainer),
        ops: addOps(mixedContainer),
        creating: true,
        blank: false,
      }).some((one) => one.part === "header" && one.message.includes("before commands")),
    );

    const emptyContainerBypass: ReadonlyArray<KinSpaceBlock> = [
      {
        id: "header",
        type: "container",
        direction: "row",
        blocks: [
          { id: "spacer", type: "container", blocks: [] },
          commandSlot("add-task", "newTask"),
        ],
      },
      tasksList("tasks", "Open tasks"),
    ];
    assert.isTrue(
      chiefLayoutProblems({
        before: blankSpace("Empty container"),
        after: makeBody("Empty container", emptyContainerBypass),
        ops: addOps(emptyContainerBypass),
        creating: true,
        blank: false,
      }).some((one) => one.part === "header"),
    );

    // 3. Hiding last work turns page into command-only without controlsOnly:true -> refused.
    const workAndAdd = makeBody("Desk", [
      tasksList("tasks", "Open tasks"),
      commandSlot("add-task", "newTask"),
    ]);
    const hideLastWork = chiefLayoutProblems({
      before: workAndAdd,
      after: makeBody("Desk", [
        { ...tasksList("tasks", "Open tasks"), hidden: true },
        commandSlot("add-task", "newTask"),
      ]),
      ops: [{ op: "set", part: "tasks", props: { hidden: true } }],
      creating: false,
      blank: false,
    });
    assert.isTrue(hideLastWork.some((one) => one.allowed?.includes("controlsOnly:true")));

    // 4. Hiding one domain's list leaves its command unrelated -> refused.
    const twoDomains = makeBody("Ops", [
      tasksList("tasks", "Open tasks"),
      invoicesList("inv", "Invoices"),
      commandSlot("add-task", "newTask"),
      commandSlot("add-inv", "newInvoice"),
    ]);
    const hideInvoices = chiefLayoutProblems({
      before: twoDomains,
      after: makeBody("Ops", [
        tasksList("tasks", "Open tasks"),
        { ...invoicesList("inv", "Invoices"), hidden: true },
        commandSlot("add-task", "newTask"),
        commandSlot("add-inv", "newInvoice"),
      ]),
      ops: [{ op: "set", part: "inv", props: { hidden: true } }],
      creating: false,
      blank: false,
    });
    assert.isTrue(
      hideInvoices.some((one) => one.part === "add-inv" && one.message.includes("isn't shown")),
    );

    // 5. Moving work below an existing command -> refused (with safe move fix).
    const moveWorkAfter = chiefLayoutProblems({
      before: workAndAdd,
      after: makeBody("Desk", [
        commandSlot("add-task", "newTask"),
        tasksList("tasks", "Open tasks"),
      ]),
      ops: [{ op: "move", part: "tasks", into: "home", after: "add-task" }],
      creating: false,
      blank: false,
    });
    assert.lengthOf(moveWorkAfter, 1);
    assert.strictEqual(moveWorkAfter[0]?.part, "add-task");
    assert.strictEqual(moveWorkAfter[0]?.at, "ops[0]");
    assert.deepStrictEqual(moveWorkAfter[0]?.fix, {
      op: "move",
      part: "add-task",
      into: "home",
      after: "tasks",
    });

    // 6. Revealing a hidden command before work or an unrelated hidden command -> refused.
    const hiddenCmdBefore = makeBody("Desk", [
      { id: "add-task", type: "slot", slot: "newTask", hidden: true },
      tasksList("tasks", "Open tasks"),
    ]);
    const revealBeforeWork = chiefLayoutProblems({
      before: hiddenCmdBefore,
      after: makeBody("Desk", [
        commandSlot("add-task", "newTask"),
        tasksList("tasks", "Open tasks"),
      ]),
      ops: [{ op: "set", part: "add-task", props: { hidden: false } }],
      creating: false,
      blank: false,
    });
    assert.isTrue(
      revealBeforeWork.some(
        (one) => one.part === "add-task" && one.at === "ops[0]" && one.message.includes("before"),
      ),
    );

    // 7. Changing `actions.items` to an unrelated domain or exceeding 4 items -> refused.
    const actionsBefore = makeBody("Desk", [
      tasksList("tasks", "Open tasks"),
      {
        id: "add",
        type: "actions",
        items: [
          { id: "new-task", label: "New task", op: "record.add", list: "work", ask: ["title"] },
        ],
      },
    ]);
    const changeToUnrelated = chiefLayoutProblems({
      before: actionsBefore,
      after: makeBody("Desk", [
        tasksList("tasks", "Open tasks"),
        {
          id: "add",
          type: "actions",
          items: [
            {
              id: "new-inv",
              label: "New invoice",
              op: "record.add",
              list: "invoices",
              ask: ["title"],
            },
          ],
        },
      ]),
      ops: [
        {
          op: "set",
          part: "add",
          props: {
            items: [
              {
                id: "new-inv",
                label: "New invoice",
                op: "record.add",
                list: "invoices",
                ask: ["title"],
              },
            ],
          },
        },
      ],
      creating: false,
      blank: false,
    });
    assert.isTrue(
      changeToUnrelated.some((one) => one.part === "add" && one.message.includes("isn't shown")),
    );

    const changeToFiveActions = chiefLayoutProblems({
      before: actionsBefore,
      after: makeBody("Desk", [
        tasksList("tasks", "Open tasks"),
        {
          id: "add",
          type: "actions",
          items: Array.from({ length: 5 }, (_, i) => ({
            id: `act-${i}`,
            label: `Add task ${i + 1}`,
            op: "record.add" as const,
            list: "work" as const,
            ask: ["title"],
          })),
        },
      ]),
      ops: [{ op: "set", part: "add", props: { items: [] } }],
      creating: false,
      blank: false,
    });
    assert.isTrue(changeToFiveActions.some((one) => one.code === "limit" && one.part === "add"));

    // 8. Adding primary add after an existing secondary command violates main-add-first -> refused.
    const secondaryOnlyBefore = makeBody("Clients", [
      clientsList("dir", "Clients"),
      commandSlot("imp", "importClients"),
    ]);
    const addedMainAfterSecondary = chiefLayoutProblems({
      before: secondaryOnlyBefore,
      after: makeBody("Clients", [
        clientsList("dir", "Clients"),
        commandSlot("imp", "importClients"),
        commandSlot("add-client", "newClient"),
      ]),
      ops: [
        {
          op: "add",
          into: "home",
          part: { id: "add-client", type: "slot", slot: "newClient" },
        },
      ],
      creating: false,
      blank: false,
    });
    assert.isTrue(
      addedMainAfterSecondary.some((one) => one.part === "imp" && one.message.includes("main add")),
    );

    // 9. No invalid `move` fix emitted when `lastWork` did not exist in `before`.
    const hiddenOnlyCmd = makeBody("Desk", [
      { id: "add-task", type: "slot", slot: "newTask", hidden: true },
    ]);
    const revealWithNewList = chiefLayoutProblems({
      before: hiddenOnlyCmd,
      after: makeBody("Desk", [
        commandSlot("add-task", "newTask"),
        tasksList("new-tasks", "Open tasks"),
      ]),
      ops: [
        { op: "set", part: "add-task", props: { hidden: false } },
        {
          op: "add",
          into: "home",
          part: tasksList("new-tasks", "Open tasks") as unknown as Record<string, unknown>,
        },
      ],
      creating: false,
      blank: false,
    });
    assert.lengthOf(revealWithNewList, 1);
    assert.strictEqual(revealWithNewList[0]?.part, "add-task");
    assert.isUndefined(revealWithNewList[0]?.fix);
  });
});
