import { assert, describe, it } from "@effect/vitest";
import {
  AVALON_SPACE_COMMANDS,
  avalonSpaceComposeHome,
  type AvalonSpaceBlock,
  type AvalonSpaceBody,
  type AvalonSpaceField,
  type AvalonSpaceList,
  type AvalonSpaceOpInput,
  type AvalonSpaceWhere,
} from "@t3tools/contracts";

import { blankSpace } from "./composition.ts";
import { chiefLayoutProblems, humanizeTitle, isIdLikeTitle } from "./layoutQuality.ts";
import { applyOps } from "./patch.ts";
import { AVALON_SPACE_PRESETS, registerStarter } from "./presets.ts";

const makeBody = (name: string, blocks: ReadonlyArray<AvalonSpaceBlock>): AvalonSpaceBody => ({
  name,
  version: 1,
  composed: true,
  pages: [{ id: "home", blocks }],
});

const LIST_DEFAULTS = {
  work: { columns: ["title", "state"], layout: "rows" as const },
  deals: { columns: ["title", "stage"], layout: "board" as const, groupBy: "stage" },
  clients: { columns: ["title", "owner"], layout: "rows" as const },
  invoices: { columns: ["title", "state", "amount"], layout: "rows" as const },
  projects: { columns: ["title", "state"], layout: "rows" as const },
};

const listBlock = (
  list: keyof typeof LIST_DEFAULTS,
  id: string,
  title?: string,
): AvalonSpaceBlock => ({
  id,
  type: "list",
  ...(title === undefined ? {} : { title }),
  source: { list },
  ...LIST_DEFAULTS[list],
});

const figureBlock = (
  id: string,
  title: string | undefined,
  list: AvalonSpaceList = "work",
  where?: ReadonlyArray<AvalonSpaceWhere>,
): AvalonSpaceBlock => ({
  id,
  type: "figure",
  ...(title === undefined ? {} : { title }),
  source: { list, ...(where === undefined ? {} : { where }) },
  agg: { op: "count" },
});

const commandSlot = (id: string, slot: string): AvalonSpaceBlock => ({
  id,
  type: "slot",
  slot,
});

const row = (id: string, blocks: ReadonlyArray<AvalonSpaceBlock>): AvalonSpaceBlock => ({
  id,
  type: "container",
  direction: "row",
  blocks,
});

const addOps = (blocks: ReadonlyArray<AvalonSpaceBlock>): ReadonlyArray<AvalonSpaceOpInput> =>
  blocks.map((part) => ({
    op: "add" as const,
    into: "home",
    part: part as unknown as Record<string, unknown>,
  }));

const checkCreate = (
  name: string,
  blocksOrBody: ReadonlyArray<AvalonSpaceBlock> | AvalonSpaceBody,
  opts?: {
    readonly ops?: ReadonlyArray<AvalonSpaceOpInput>;
    readonly controlsOnly?: boolean;
    readonly blank?: boolean;
  },
) => {
  const after = "pages" in blocksOrBody ? blocksOrBody : makeBody(name, blocksOrBody);
  const ops = opts?.ops ?? ("pages" in blocksOrBody ? [] : addOps(blocksOrBody));
  return chiefLayoutProblems({
    before: blankSpace(name),
    after,
    ops,
    creating: !(opts?.blank ?? false),
    blank: opts?.blank ?? false,
    ...(opts?.controlsOnly === undefined ? {} : { controlsOnly: opts.controlsOnly }),
  });
};

const checkEdit = (
  before: AvalonSpaceBody,
  after: AvalonSpaceBody,
  ops: ReadonlyArray<AvalonSpaceOpInput>,
) => chiefLayoutProblems({ before, after, ops, creating: false, blank: false });

describe("chiefLayoutProblems", () => {
  it("accepts a well-shaped Chief Space with figures and work first, main add, and readable titles", () => {
    const blocks: ReadonlyArray<AvalonSpaceBlock> = [
      row("figures", [
        figureBlock("waiting", "Waiting on you", "work", [
          { field: "state", op: "is", value: "waiting" },
        ]),
        figureBlock("late", "Late", "work", [{ field: "due", op: "before", value: "today" }]),
      ]),
      listBlock("work", "proofs", "Proofs"),
      row("actions", [commandSlot("add-task", "newTask")]),
    ];
    assert.deepStrictEqual(checkCreate("Proof studio", blocks), []);
  });

  it("refuses commands placed before work or figures on create and on incremental command move", () => {
    const onCreate = checkCreate("Proof studio", [
      row("actions", [commandSlot("add-task", "newTask")]),
      listBlock("work", "proofs", "Proofs"),
    ]);
    assert.lengthOf(onCreate, 1);
    assert.strictEqual(onCreate[0]?.code, "bad_value");
    assert.strictEqual(onCreate[0]?.part, "actions");
    assert.strictEqual(onCreate[0]?.at, "ops[0]");
    assert.include(onCreate[0]?.message ?? "", "before commands");

    // Incremental move putting an existing command ahead of work returns a ready move fix.
    const onMove = checkEdit(
      makeBody("Proof studio", [
        listBlock("work", "proofs", "Proofs"),
        commandSlot("add-task", "newTask"),
      ]),
      makeBody("Proof studio", [
        commandSlot("add-task", "newTask"),
        listBlock("work", "proofs", "Proofs"),
      ]),
      [{ op: "move", part: "add-task", into: "home", after: "start" }],
    );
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
    const problems1 = checkCreate("Client desk", [
      listBlock("clients", "directory", "Clients"),
      row("bar", [
        commandSlot("import-btn", "importClients"),
        commandSlot("new-client", "newClient"),
      ]),
    ]);
    assert.isTrue(
      problems1.some((one) => one.part === "import-btn" && one.message.includes("main add")),
    );

    // Primary work is tasks (`work`), secondary list is projects; `newProject` before `newTask` is refused.
    const problems2 = checkCreate("Delivery", [
      listBlock("work", "tasks", "Open tasks"),
      listBlock("projects", "projects", "Active projects"),
      row("bar", [commandSlot("add-proj", "newProject"), commandSlot("add-task", "newTask")]),
    ]);
    assert.isTrue(
      problems2.some(
        (one) =>
          one.part === "add-proj" &&
          one.allowed?.includes("newTask") &&
          one.message.includes("primary work"),
      ),
    );

    // Putting `newTask` first passes.
    assert.deepStrictEqual(
      checkCreate("Delivery", [
        listBlock("work", "tasks", "Open tasks"),
        listBlock("projects", "projects", "Active projects"),
        row("bar", [commandSlot("add-task", "newTask"), commandSlot("add-proj", "newProject")]),
      ]),
      [],
    );
  });

  it("caps secondary commands at 3 (4 total) on work pages and refuses unrelated adds", () => {
    const baseMoney = [
      commandSlot("c1", "newInvoice"),
      commandSlot("c2", "newExpense"),
      commandSlot("c3", "newReceipt"),
      commandSlot("c4", "addBills"),
    ];
    // 4 money commands on an invoices page: 1 main + 3 secondary -> allowed.
    assert.deepStrictEqual(
      checkCreate("Billing", [listBlock("invoices", "inv", "Invoices"), row("bar", baseMoney)]),
      [],
    );

    // 5 money commands -> limit error.
    const tooMany = checkCreate("Billing", [
      listBlock("invoices", "inv", "Invoices"),
      row("bar", [...baseMoney, commandSlot("c5", "exchangeRates")]),
    ]);
    assert.isTrue(tooMany.some((one) => one.code === "limit" && one.part === "c5"));

    // Unrelated add (`newInvoice`) on a tasks-only Space is refused even if `controlsOnly: true` is passed.
    const problems = checkCreate(
      "Task board",
      [
        listBlock("work", "tasks", "Open tasks"),
        commandSlot("add-task", "newTask"),
        commandSlot("add-inv", "newInvoice"),
      ],
      { controlsOnly: true },
    );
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

    const blocks: ReadonlyArray<AvalonSpaceBlock> = [
      listBlock("work", "open-tasks", "open_tasks"),
      figureBlock("late-count", undefined),
    ];
    const problems = checkCreate(
      "proof_studio",
      {
        name: "proof_studio",
        version: 1,
        composed: true,
        pages: [
          { id: "home", blocks },
          { id: "client-notes", blocks: [listBlock("clients", "notes-list", "Client notes")] },
        ],
      },
      { ops: [...addOps(blocks), { op: "page.add", page: { id: "client-notes" } }] },
    );
    assert.isTrue(problems.some((one) => one.allowed?.includes("Proof studio")));
    for (const [part, suggested] of [
      ["open-tasks", "Open tasks"],
      ["late-count", "Late count"],
      ["client-notes", "Client notes"],
    ] as const) {
      assert.isTrue(
        problems.some(
          (one) => one.part === part && one.allowed?.includes(suggested) && one.fix !== undefined,
        ),
        part,
      );
    }
  });

  it("refuses command-only pages unless controlsOnly:true, while preserving single setup Cash desk and empty rebuilds", () => {
    const invoiceOnly = [commandSlot("inv-btn", "newInvoice")];
    const refused = checkCreate("Studio desk", invoiceOnly);
    assert.lengthOf(refused, 1);
    assert.strictEqual(refused[0]?.code, "bad_value");
    assert.include(refused[0]?.allowed ?? [], "controlsOnly:true");

    // Explicit `controlsOnly: true` allows single button or full intake board.
    assert.deepStrictEqual(checkCreate("Studio desk", invoiceOnly, { controlsOnly: true }), []);
    assert.deepStrictEqual(
      checkCreate(
        "Intake",
        [
          {
            id: "forms",
            type: "container",
            direction: "column",
            blocks: Object.keys(AVALON_SPACE_COMMANDS).map((slot, i) =>
              commandSlot(`open-${i}`, slot),
            ),
          },
        ],
        { controlsOnly: true },
      ),
      [],
    );

    // Single setup request (legacy Cash desk) stays allowed without `controlsOnly: true`.
    const cashDesk = [commandSlot("setup", "bankAlerts")];
    assert.deepStrictEqual(checkCreate("Cash desk", cashDesk), []);

    // Empty blank rebuild (`ops: []`) stays allowed.
    assert.deepStrictEqual(checkCreate("Ledger", blankSpace("Ledger"), { blank: true }), []);

    // Adding a command to single-setup Cash desk without work or `controlsOnly: true` is refused.
    const turnedButtonOnly = checkEdit(
      makeBody("Cash desk", cashDesk),
      makeBody("Cash desk", [...cashDesk, commandSlot("inv-btn", "newInvoice")]),
      [{ op: "add", into: "home", part: { id: "inv-btn", type: "slot", slot: "newInvoice" } }],
    );
    assert.isTrue(turnedButtonOnly.some((one) => one.allowed?.includes("controlsOnly:true")));
  });

  it("preserves all five starter rebuilds and non-command edits on legacy layouts", () => {
    for (const [id, preset] of Object.entries(AVALON_SPACE_PRESETS)) {
      const expanded = avalonSpaceComposeHome(id, preset);
      const rebuilt: AvalonSpaceBody = { ...expanded, name: `My ${id}`, composed: true };
      const ops: Array<AvalonSpaceOpInput> = rebuilt.pages.flatMap(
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
        checkCreate(rebuilt.name, rebuilt, { ops }),
        [],
        `starter rebuild ${id}`,
      );
    }

    // Legacy layout edit that changes a list layout or adds an untitled figure does not fail.
    const prospects = AVALON_SPACE_PRESETS.prospects!;
    assert.deepStrictEqual(
      checkEdit(prospects, { ...prospects, name: "Rhea Prospects" }, [
        { op: "name", name: "Rhea Prospects" },
      ]),
      [],
    );

    const legacyCashDesk = makeBody("Cash desk", [commandSlot("setup", "bankAlerts")]);
    assert.deepStrictEqual(
      checkEdit(
        legacyCashDesk,
        makeBody("Cash desk", [
          figureBlock("total", undefined, "deals"),
          commandSlot("setup", "bankAlerts"),
        ]),
        [
          {
            op: "add",
            into: "home",
            after: "start",
            part: { id: "total", type: "figure", source: { list: "deals" }, agg: { op: "count" } },
          },
        ],
      ),
      [],
    );

    // Adding a valid command to an existing legacy layout that already had a command before work does not fail on the pre-existing block.
    const legacyBlocks: ReadonlyArray<AvalonSpaceBlock> = [
      commandSlot("old-add", "newDeal"),
      listBlock("deals", "pipeline", "Pipeline"),
      listBlock("clients", "prospects", "Prospects"),
    ];
    assert.deepStrictEqual(
      checkEdit(
        makeBody("Legacy sales", legacyBlocks),
        makeBody("Legacy sales", [...legacyBlocks, commandSlot("new-client", "newClient")]),
        [{ op: "add", into: "home", part: { id: "new-client", type: "slot", slot: "newClient" } }],
      ),
      [],
    );
  });

  it("rejects newly introduced duplicate lists, figures, list.total+sum, and repeated native slots with safe fixes", () => {
    const fieldsOf = (list: AvalonSpaceList): ReadonlyArray<AvalonSpaceField> =>
      list === "deals"
        ? [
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
          ]
        : [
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

    const applyAndCheck = (
      before: AvalonSpaceBody,
      ops: ReadonlyArray<AvalonSpaceOpInput>,
      creating = false,
    ) => {
      const res = applyOps(before, ops, fieldsOf);
      assert.isTrue(res.ok);
      if (!res.ok) throw new Error("expected applyOps to succeed");
      return chiefLayoutProblems({ before, after: res.body, ops, creating, blank: false });
    };

    // D1: same visible list records/conditions despite different sort, title, or layout -> use views.
    const existingRows: AvalonSpaceBlock = {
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
    const duplicateBoard: AvalonSpaceBlock = {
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
    const d1Problems = applyAndCheck(d1Before, addOps([duplicateBoard]));
    assert.lengthOf(d1Problems, 1);
    assert.strictEqual(d1Problems[0]?.part, "tasks-board");
    assert.strictEqual(d1Problems[0]?.at, "ops[0]");
    assert.include(d1Problems[0]?.message ?? "", "views");
    assert.deepStrictEqual(d1Problems[0]?.fix, {
      op: "set",
      part: "tasks-rows",
      props: { views: ["rows", "table", "board"] },
    });
    assert.deepStrictEqual(applyAndCheck(d1Before, [d1Problems[0]!.fix as AvalonSpaceOpInput]), []);

    // D2: two figures with same source scope, aggregation, and groupBy (despite different titles, where order, or sort).
    const d2Problems = checkCreate("Proofs", [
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
    ]);
    assert.lengthOf(d2Problems, 1);
    assert.strictEqual(d2Problems[0]?.part, "fig-b");
    assert.strictEqual(d2Problems[0]?.at, "ops[1]");
    assert.include(d2Problems[0]?.message ?? "", "fig-a");

    // D3: list.total + same-scope sum figure (both on create and on incremental add).
    const sumFigure: AvalonSpaceBlock = {
      id: "bugs",
      type: "figure",
      title: "Open bugs",
      source: { list: "list:releases", where: [{ field: "state", op: "not", value: "dropped" }] },
      agg: { op: "sum", field: "openBugs" },
    };
    const totalList: AvalonSpaceBlock = {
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
    const d3Create = checkCreate("Releases", [sumFigure, totalList]);
    assert.lengthOf(d3Create, 1);
    assert.strictEqual(d3Create[0]?.part, "releases");
    assert.strictEqual(d3Create[0]?.at, "ops[1]");
    assert.include(d3Create[0]?.message ?? "", "bugs");
    assert.isDefined(d3Create[0]?.fix);
    assert.deepStrictEqual(
      applyAndCheck(
        blankSpace("Releases"),
        [addOps([sumFigure])[0]!, d3Create[0]!.fix as AvalonSpaceOpInput],
        true,
      ),
      [],
    );

    // Incremental: adding a same-scope sum figure when a list already has `total` offers `{ op: "set", part, props: { total: null } }`.
    const d3Before = makeBody("Releases", [totalList]);
    const d3AddFig: AvalonSpaceOpInput = {
      op: "add",
      into: "home",
      after: "start",
      part: sumFigure as unknown as Record<string, unknown>,
    };
    const d3Inc = applyAndCheck(d3Before, [d3AddFig]);
    assert.lengthOf(d3Inc, 1);
    assert.strictEqual(d3Inc[0]?.part, "releases");
    assert.strictEqual(d3Inc[0]?.at, "ops[0]");
    assert.deepStrictEqual(d3Inc[0]?.fix, {
      op: "set",
      part: "releases",
      props: { total: null },
    });
    // Sending that fix + the sum figure atomically succeeds.
    assert.deepStrictEqual(
      applyAndCheck(d3Before, [d3Inc[0]!.fix as AvalonSpaceOpInput, d3AddFig]),
      [],
    );

    // D4: repeated identical native work list slot or dealFilters.
    const d4Problems = checkCreate("Ops", [
      { id: "q1", type: "slot", slot: "taskQueue", title: "Task queue" },
      { id: "q2", type: "slot", slot: "taskQueue", title: "Second queue" },
      commandSlot("f1", "dealFilters"),
      commandSlot("f2", "dealFilters"),
    ]);
    assert.lengthOf(d4Problems, 2);
    assert.isTrue(d4Problems.some((one) => one.part === "q2" && one.message.includes("taskQueue")));
    assert.isTrue(
      d4Problems.some((one) => one.part === "f2" && one.message.includes("dealFilters")),
    );
  });

  it("allows filtered comparisons without list caps, per-tab variants, atomic replacements, and Releases shapes", () => {
    // Five differently filtered lists on one page (no arbitrary list cap) + distinct figures.
    assert.deepStrictEqual(
      checkCreate("Task comparison", [
        row("nums", [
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
        ]),
        ...(["open", "doing", "waiting", "done", "dropped"] as const).map(
          (state): AvalonSpaceBlock => ({
            id: `tasks-${state}`,
            type: "list",
            title: `Tasks ${state}`,
            source: { list: "work", where: [{ field: "state", op: "is", value: state }] },
            columns: ["title", "state"],
            layout: "rows",
          }),
        ),
      ]),
      [],
    );

    // Per-tab variants: identical list, figure, and native slot on different tab pages are allowed.
    assert.deepStrictEqual(
      checkCreate("Work views", {
        name: "Work views",
        version: 1,
        composed: true,
        pages: [
          {
            id: "home",
            title: "Rows",
            blocks: [
              figureBlock("open-home", "Open tasks", "work"),
              listBlock("work", "tasks-home", "Open tasks"),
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
      }),
      [],
    );

    // Atomic replacement: adding a replacement list and removing the old one in the same batch succeeds.
    const replacementBoard: AvalonSpaceBlock = {
      id: "new-tasks",
      type: "list",
      title: "Task board",
      source: { list: "work" },
      columns: ["title", "state"],
      layout: "board",
      groupBy: "state",
    };
    assert.deepStrictEqual(
      checkEdit(
        makeBody("Tasks", [listBlock("work", "old-tasks", "Open tasks")]),
        makeBody("Tasks", [replacementBoard]),
        [...addOps([replacementBoard]), { op: "remove", part: "old-tasks" }],
      ),
      [],
    );

    // Register starter parity.
    assert.deepStrictEqual(
      checkCreate(
        "Releases",
        registerStarter("Releases", "list:releases", ["title", "owner", "state", "due"]),
      ),
      [],
    );

    // Releases shape: sum figure over `state in [open, doing, waiting]` does not collide with
    // `list.total` over `state not dropped`, and clearing `total` + container `title` passes.
    const numbersBox: Extract<AvalonSpaceBlock, { readonly type: "container" }> = {
      id: "numbers",
      type: "container",
      direction: "row",
      title: "Release summary",
      blocks: [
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
    };
    const releasesList: Extract<AvalonSpaceBlock, { readonly type: "list" }> = {
      id: "releases",
      type: "list",
      title: "Release schedule",
      layout: "rows",
      source: {
        list: "list:releases",
        where: [{ field: "state", op: "not", value: "dropped" }],
        sort: { field: "due", dir: "asc" },
      },
      columns: ["title", "state", "openBugs"],
      total: "openBugs",
    };
    const releasesActions: Extract<AvalonSpaceBlock, { readonly type: "actions" }> = {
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
    };
    const releasesBody = makeBody("Releases", [numbersBox, releasesActions, releasesList]);
    assert.deepStrictEqual(checkCreate("Releases", releasesBody), []);
    const { title: _t, ...untitledNumbers } = numbersBox;
    const { total: _tot, ...noTotalReleases } = releasesList;
    assert.deepStrictEqual(
      checkEdit(
        releasesBody,
        makeBody("Releases", [untitledNumbers, releasesActions, noTotalReleases]),
        [
          { op: "set", part: "releases", props: { total: null } },
          { op: "set", part: "numbers", props: { title: null } },
        ],
      ),
      [],
    );
  });

  it("handles hidden, nested, and legacy pre-existing duplicates accurately", () => {
    // Hidden duplicate (directly or inside a hidden container) is allowed; revealing it is refused.
    const hiddenContainerBefore = makeBody("Desk", [
      listBlock("work", "tasks-a", "Open tasks"),
      {
        id: "archived-box",
        type: "container",
        hidden: true,
        blocks: [listBlock("work", "tasks-b", "Duplicate tasks")],
      },
    ]);
    assert.deepStrictEqual(
      checkCreate("Desk", hiddenContainerBefore, {
        ops: addOps(hiddenContainerBefore.pages[0]!.blocks),
      }),
      [],
    );
    const revealProblems = checkEdit(
      hiddenContainerBefore,
      makeBody("Desk", [
        listBlock("work", "tasks-a", "Open tasks"),
        {
          id: "archived-box",
          type: "container",
          blocks: [listBlock("work", "tasks-b", "Duplicate tasks")],
        },
      ]),
      [{ op: "set", part: "archived-box", props: { hidden: false } }],
    );
    assert.lengthOf(revealProblems, 1);
    assert.strictEqual(revealProblems[0]?.part, "tasks-b");
    assert.strictEqual(revealProblems[0]?.at, "ops[0]");

    // Nested duplicates across containers (including side column) are caught.
    const nestedProblems = checkCreate("Nested", [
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
    ]);
    assert.lengthOf(nestedProblems, 2);
    assert.isTrue(nestedProblems.some((one) => one.part === "f2"));
    assert.isTrue(nestedProblems.some((one) => one.part === "q2"));

    // Legacy layout with pre-existing duplicate lists allows unrelated edits, while refusing a third duplicate.
    const legacyDupBefore = makeBody("Legacy", [
      listBlock("work", "t1", "Tasks"),
      listBlock("work", "t2", "Tasks copy"),
    ]);
    assert.deepStrictEqual(
      checkEdit(legacyDupBefore, { ...legacyDupBefore, name: "Renamed legacy" }, [
        { op: "name", name: "Renamed legacy" },
      ]),
      [],
    );
    const third = listBlock("work", "t3", "Tasks third");
    const addedThird = checkEdit(
      legacyDupBefore,
      makeBody("Legacy", [...legacyDupBefore.pages[0]!.blocks, third]),
      addOps([third]),
    );
    assert.lengthOf(addedThird, 1);
    assert.strictEqual(addedThird[0]?.part, "t3");

    // Changing `pipeline` layout on legacy `PROSPECTS` does not trip on pre-existing `open-value` + `pipeline.total`.
    const prospects = AVALON_SPACE_PRESETS.prospects!;
    const prospectsRows: AvalonSpaceBody = {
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
      checkEdit(prospects, prospectsRows, [
        { op: "set", part: "pipeline", props: { layout: "rows", groupBy: null } },
      ]),
      [],
    );
  });

  it("closes side-column, container, hiding-work, moving-work, revealing-command, and action-edit bypasses", () => {
    const tasks = listBlock("work", "tasks", "Open tasks");
    const addTask = commandSlot("add-task", "newTask");

    // 1 & 2. Side-column and container bypasses before work.
    const placementBypasses: ReadonlyArray<
      readonly [string, ReadonlyArray<AvalonSpaceBlock>, string, string?]
    > = [
      [
        "Side bypass",
        [{ id: "add-task", type: "slot", slot: "newTask", column: "side" }, tasks],
        "add-task",
        "before commands",
      ],
      ["Main before side", [addTask, { ...tasks, column: "side" }], "add-task"],
      [
        "Inside side",
        [
          tasks,
          { id: "add-task", type: "slot", slot: "newTask", column: "side" },
          { ...figureBlock("waiting", "Waiting", "work"), column: "side" },
        ],
        "add-task",
      ],
      [
        "Inside main",
        [{ ...figureBlock("waiting", "Waiting", "work"), column: "side" }, addTask, tasks],
        "add-task",
      ],
      [
        "Mixed container",
        [
          row("header", [
            commandSlot("filters", "dealFilters"),
            commandSlot("add-deal", "newDeal"),
          ]),
          listBlock("deals", "pipeline", "Pipeline"),
        ],
        "header",
        "before commands",
      ],
      [
        "Empty container",
        [row("header", [{ id: "spacer", type: "container", blocks: [] }, addTask]), tasks],
        "header",
      ],
    ];
    for (const [name, blocks, part, msg] of placementBypasses) {
      assert.isTrue(
        checkCreate(name, blocks).some(
          (one) => one.part === part && (msg === undefined || one.message.includes(msg)),
        ),
        name,
      );
    }

    // 3. Hiding last work turns page into command-only without controlsOnly:true -> refused.
    const workAndAdd = makeBody("Desk", [tasks, addTask]);
    const hideLastWork = checkEdit(
      workAndAdd,
      makeBody("Desk", [{ ...tasks, hidden: true }, addTask]),
      [{ op: "set", part: "tasks", props: { hidden: true } }],
    );
    assert.isTrue(hideLastWork.some((one) => one.allowed?.includes("controlsOnly:true")));

    // 4. Hiding one domain's list leaves its command unrelated -> refused.
    const inv = listBlock("invoices", "inv", "Invoices");
    const addInv = commandSlot("add-inv", "newInvoice");
    const hideInvoices = checkEdit(
      makeBody("Ops", [tasks, inv, addTask, addInv]),
      makeBody("Ops", [tasks, { ...inv, hidden: true }, addTask, addInv]),
      [{ op: "set", part: "inv", props: { hidden: true } }],
    );
    assert.isTrue(
      hideInvoices.some((one) => one.part === "add-inv" && one.message.includes("isn't shown")),
    );

    // 5. Moving work below an existing command -> refused (with safe move fix).
    const moveWorkAfter = checkEdit(workAndAdd, makeBody("Desk", [addTask, tasks]), [
      { op: "move", part: "tasks", into: "home", after: "add-task" },
    ]);
    assert.lengthOf(moveWorkAfter, 1);
    assert.strictEqual(moveWorkAfter[0]?.part, "add-task");
    assert.strictEqual(moveWorkAfter[0]?.at, "ops[0]");
    assert.deepStrictEqual(moveWorkAfter[0]?.fix, {
      op: "move",
      part: "add-task",
      into: "home",
      after: "tasks",
    });

    // 6. Revealing a hidden command before work -> refused.
    const revealBeforeWork = checkEdit(
      makeBody("Desk", [{ id: "add-task", type: "slot", slot: "newTask", hidden: true }, tasks]),
      makeBody("Desk", [addTask, tasks]),
      [{ op: "set", part: "add-task", props: { hidden: false } }],
    );
    assert.isTrue(
      revealBeforeWork.some(
        (one) => one.part === "add-task" && one.at === "ops[0]" && one.message.includes("before"),
      ),
    );

    // 7. Changing `actions.items` to an unrelated domain or exceeding 4 items -> refused.
    const actionsBefore = makeBody("Desk", [
      tasks,
      {
        id: "add",
        type: "actions",
        items: [
          { id: "new-task", label: "New task", op: "record.add", list: "work", ask: ["title"] },
        ],
      },
    ]);
    const invoiceAction = {
      id: "new-inv",
      label: "New invoice",
      op: "record.add" as const,
      list: "invoices" as const,
      ask: ["title"],
    };
    const changeToUnrelated = checkEdit(
      actionsBefore,
      makeBody("Desk", [tasks, { id: "add", type: "actions", items: [invoiceAction] }]),
      [{ op: "set", part: "add", props: { items: [invoiceAction] } }],
    );
    assert.isTrue(
      changeToUnrelated.some((one) => one.part === "add" && one.message.includes("isn't shown")),
    );

    const changeToFiveActions = checkEdit(
      actionsBefore,
      makeBody("Desk", [
        tasks,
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
      [{ op: "set", part: "add", props: { items: [] } }],
    );
    assert.isTrue(changeToFiveActions.some((one) => one.code === "limit" && one.part === "add"));

    // 8. Adding primary add after an existing secondary command violates main-add-first -> refused.
    const clientDir = listBlock("clients", "dir", "Clients");
    const imp = commandSlot("imp", "importClients");
    const addedMainAfterSecondary = checkEdit(
      makeBody("Clients", [clientDir, imp]),
      makeBody("Clients", [clientDir, imp, commandSlot("add-client", "newClient")]),
      [{ op: "add", into: "home", part: { id: "add-client", type: "slot", slot: "newClient" } }],
    );
    assert.isTrue(
      addedMainAfterSecondary.some((one) => one.part === "imp" && one.message.includes("main add")),
    );

    // 9. No invalid `move` fix emitted when `lastWork` did not exist in `before`.
    const newTasks = listBlock("work", "new-tasks", "Open tasks");
    const revealWithNewList = checkEdit(
      makeBody("Desk", [{ id: "add-task", type: "slot", slot: "newTask", hidden: true }]),
      makeBody("Desk", [addTask, newTasks]),
      [{ op: "set", part: "add-task", props: { hidden: false } }, ...addOps([newTasks])],
    );
    assert.lengthOf(revealWithNewList, 1);
    assert.strictEqual(revealWithNewList[0]?.part, "add-task");
    assert.isUndefined(revealWithNewList[0]?.fix);
  });
});
