// oxlint-disable t3code/avalon-untranslated-copy, t3code/avalon-one-format -- made-up records, never shown to a person
import {
  avalonCurrency,
  type AvalonEngineBlockView,
  type AvalonEngineCard,
  type AvalonEngineCell,
  type AvalonEngineColumn,
  type AvalonEngineDoable,
  type AvalonEngineFigure,
  type AvalonEngineFormField,
  type AvalonEngineListBlock,
  type AvalonEnginePageView,
  type AvalonEngineRow,
  type AvalonEngineValueType,
} from "@t3tools/contracts";

/** Made-up pages for building and checking the blocks. No screen a person uses shows these. */
export const AVALON_ENGINE_SAMPLE_TODAY = "2026-12-22";

const text: AvalonEngineValueType = { _tag: "text" };
const longText: AvalonEngineValueType = { _tag: "text", long: true };
const phone: AvalonEngineValueType = { _tag: "text", as: "phone" };
const money: AvalonEngineValueType = { _tag: "money" };
const day: AvalonEngineValueType = { _tag: "date", time: false };
const time: AvalonEngineValueType = { _tag: "date", time: true };
const person: AvalonEngineValueType = { _tag: "person", many: false };
const people: AvalonEngineValueType = { _tag: "person", many: true };
const file: AvalonEngineValueType = { _tag: "file", many: false };
const count = (unit: string): AvalonEngineValueType => ({ _tag: "number", unit });
const link = (kind: string): AvalonEngineValueType => ({ _tag: "link", kind, many: false });
const choice = (...labels: ReadonlyArray<string>): AvalonEngineValueType => ({
  _tag: "choice",
  of: labels.map((label) => ({ id: label.toLowerCase().replaceAll(" ", "_"), label })),
});

const column = (
  name: string,
  label: string,
  type: AvalonEngineValueType,
  is: "typed" | "worked" | "locked" = "typed",
): AvalonEngineColumn => ({
  name,
  label,
  type,
  worked: is === "worked",
  editable: is === "typed",
});
const field = (
  name: string,
  label: string,
  type: AvalonEngineValueType,
  need = false,
  start?: AvalonEngineCell,
): AvalonEngineFormField => ({
  name,
  label,
  type,
  need,
  ...(start === undefined ? {} : { start }),
});
const doable = (
  id: string,
  kind: string,
  label: string,
  more: {
    readonly asks?: ReadonlyArray<AvalonEngineFormField>;
    readonly confirm?: boolean;
    readonly to?: string;
  } = {},
): AvalonEngineDoable => ({
  id,
  kind,
  label,
  asks: more.asks ?? [],
  confirm: more.confirm ?? false,
  ...(more.to === undefined ? {} : { to: more.to }),
});

const PEOPLE = {
  asha: "Dr Asha Rao",
  vikram: "Dr Vikram Shah",
  meera: "Meera Nair",
  zoya: "Zoya Khan",
  arjun: "Arjun Patel",
  rhea: "Rhea Kapoor",
} as const;
const who = (...ids: ReadonlyArray<keyof typeof PEOPLE>): AvalonEngineCell => ({
  _tag: "people",
  who: ids.map((id) => ({ id: `person_${id}`, name: PEOPLE[id] })),
});
const to = (id: string | null, title: string): AvalonEngineCell => ({
  _tag: "links",
  to: [{ id, title }],
});
const amounts = (...each: ReadonlyArray<readonly [number, string]>): AvalonEngineCell => ({
  _tag: "money",
  amounts: each.map(([major, currency]) => ({
    minor: Math.round(major * 10 ** avalonCurrency(currency).decimals),
    currency,
  })),
});
const amount = (major: number, currency = "INR") => amounts([major, currency]);
const row = (
  id: string,
  title: string,
  cells: Readonly<Record<string, AvalonEngineCell>>,
  more: Partial<Pick<AvalonEngineRow, "can" | "done" | "late" | "rev">> = {},
): AvalonEngineRow => ({
  id,
  kind: id.slice(0, id.lastIndexOf(":")),
  rev: 1,
  title,
  cells,
  can: [],
  ...more,
});
const figure = (
  name: string,
  label: string,
  type: AvalonEngineValueType,
  value: AvalonEngineCell,
  more: Partial<Pick<AvalonEngineFigure, "period" | "parts" | "from">> = {},
): AvalonEngineFigure => ({ name, label, type, value, ...more });
const list = (
  block: Omit<AvalonEngineListBlock, "_tag" | "count" | "views" | "can"> &
    Partial<Pick<AvalonEngineListBlock, "count" | "views" | "can">>,
): AvalonEngineListBlock => ({
  _tag: "list",
  views: ["rows"],
  can: [],
  count: block.rows.length,
  ...block,
});
const card = (
  space: string,
  name: string,
  screens: AvalonEngineCard["screens"],
  kinds: ReadonlyArray<
    readonly [
      kind: string,
      one: string,
      many: string,
      stages?: ReadonlyArray<readonly [string, string]>,
    ]
  >,
): AvalonEngineCard => ({
  space,
  name,
  version: 3,
  screens,
  kinds: kinds.map(([kind, one, many, stages = []]) => ({
    kind,
    one,
    many,
    stages: stages.map(([id, label]) => ({ id, label })),
  })),
  paused: false,
});
const page = (
  space: AvalonEngineCard,
  screen: string,
  title: string,
  blocks: ReadonlyArray<AvalonEngineBlockView>,
  about?: AvalonEnginePageView["about"],
): AvalonEnginePageView => ({
  space,
  screen: { id: screen, title },
  seq: 418,
  ...(about === undefined ? {} : { about }),
  blocks,
});

const TREATMENTS = choice("Physiotherapy", "Speech", "Skin");
const VISIT_STAGE = choice("Booked", "Done", "Missed", "Cancelled");
const clinicCard = card(
  "clinic",
  "Clinic",
  [
    { id: "home", label: "Today" },
    { id: "patient", label: "Patient" },
  ],
  [
    ["patients", "Patient", "Patients"],
    ["packages", "Package", "Packages"],
    [
      "appointments",
      "Appointment",
      "Appointments",
      [
        ["booked", "Booked"],
        ["done", "Done"],
        ["missed", "Missed"],
        ["cancelled", "Cancelled"],
      ],
    ],
    ["payments", "Payment", "Payments"],
  ],
);
const bookAppointment = doable("add", "appointments", "Book appointment", {
  asks: [
    field("patient", "Patient", link("patients"), true),
    field("doctor", "Doctor", person, true),
    field("at", "When", time, true),
    field("minutes", "Lasts", count("min"), false, 30),
    field("package", "Package", link("packages"), true),
    field("notes", "Notes", longText),
  ],
});
const visitMoves = [
  doable("edit", "appointments", "Change"),
  doable("finish", "appointments", "Mark done", {
    asks: [field("notes", "Notes", longText)],
    to: "done",
  }),
  doable("no_show", "appointments", "Didn't come", { to: "missed" }),
  doable("cancel", "appointments", "Cancel visit", { to: "cancelled" }),
];
const visit = (
  id: number,
  at: string,
  patient: string,
  doctor: "asha" | "vikram",
  treatment: string,
  minutes = 30,
  late = false,
) =>
  row(
    `appointments:${id}`,
    patient,
    {
      at: `${AVALON_ENGINE_SAMPLE_TODAY}T${at}`,
      patient: to(`patients:${id}`, patient),
      doctor: who(doctor),
      package: to(`packages:${id}`, treatment),
      minutes,
      stage: "booked",
    },
    { can: ["edit", "finish", "no_show", "cancel"], ...(late ? { late } : {}) },
  );

/** A clinic's day: a calendar with a time column, by doctor. */
const clinicDay = page(clinicCard, "home", "Today", [
  {
    _tag: "figures",
    id: "home.now",
    items: [
      figure("visits", "Visits", count("visits"), 4, { period: "Today" }),
      figure("no_shows", "Didn't come", count("visits"), 1, { period: "This week" }),
      figure("taken", "Taken", money, amount(18500), { period: "Today" }),
      figure("owed", "Still owed", money, amount(64200)),
    ],
  },
  {
    _tag: "buttons",
    id: "home.do",
    can: [
      bookAppointment,
      doable("add", "patients", "Add patient", {
        asks: [field("name", "Name", text, true), field("phone", "Phone", phone, true)],
      }),
    ],
  },
  list({
    id: "home.day",
    label: "Booked today",
    kind: "appointments",
    views: ["calendar", "rows", "board"],
    columns: [
      column("at", "When", time),
      column("patient", "Patient", link("patients")),
      column("doctor", "Doctor", person),
      column("package", "Package", link("packages")),
      column("stage", "Stage", VISIT_STAGE, "locked"),
    ],
    by: "doctor",
    on: "at",
    lasts: "minutes",
    can: [bookAppointment, ...visitMoves],
    facts: { due: "at" },
    rows: [
      visit(1, "09:30", "Omar Sheikh", "vikram", "Skin", 15, true),
      visit(2, "11:00", "Tara Menon", "asha", "Physiotherapy", 45),
      visit(3, "11:30", "Ishaan Bose", "vikram", "Skin"),
      visit(4, "14:00", "Leela Fernandes", "asha", "Speech"),
      visit(5, "16:15", "Kabir Anand", "asha", "Physiotherapy", 60),
    ],
    count: 5,
    empty: "Nothing booked today.",
  }),
]);

/** A patient's own page: the packages show what is left, and visits don't repeat the name. */
const patientRow = row(
  "patients:2",
  "Tara Menon",
  { phone: "+91 98450 11223", born: "1991-04-17", history: "Knee surgery in 2024." },
  { can: ["edit"] },
);
const clinicPatient = page(
  clinicCard,
  "patient",
  "Tara Menon",
  [
    {
      _tag: "record",
      id: "patient.top",
      columns: [
        column("phone", "Phone", phone),
        column("born", "Born", day),
        column("history", "History", longText),
      ],
      row: patientRow,
    },
    list({
      id: "patient.packages",
      label: "Packages",
      kind: "packages",
      columns: [
        column("treatment", "Treatment", TREATMENTS, "locked"),
        column("left", "Sessions left", count("sessions"), "worked"),
        column("expires", "Ends", day),
        column("owed", "Owed", money, "worked"),
      ],
      facts: { level: { left: "left", of: "sessions" } },
      rows: [
        row("packages:2", "Physiotherapy", {
          treatment: "physiotherapy",
          left: 3,
          sessions: 6,
          expires: "2027-03-01",
          owed: amount(4500),
        }),
        row(
          "packages:9",
          "Speech",
          { treatment: "speech", left: 0, sessions: 10, expires: "2026-09-30", owed: amount(0) },
          { done: true },
        ),
      ],
      empty: "No packages yet",
    }),
    list({
      id: "patient.visits",
      label: "Visits",
      kind: "appointments",
      columns: [
        column("at", "When", time),
        column("doctor", "Doctor", person),
        column("stage", "Stage", VISIT_STAGE, "locked"),
      ],
      on: "at",
      facts: { due: "at" },
      can: visitMoves,
      rows: [
        row(
          "appointments:2",
          "Tara Menon",
          { at: "2026-12-22T11:00", doctor: who("asha"), stage: "booked" },
          { can: ["edit", "finish", "no_show", "cancel"] },
        ),
        row(
          "appointments:71",
          "Tara Menon",
          { at: "2026-12-15T11:00", doctor: who("asha"), stage: "done" },
          { done: true },
        ),
        row(
          "appointments:64",
          "Tara Menon",
          { at: "2026-12-08T11:00", doctor: who("vikram"), stage: "missed" },
          { done: true },
        ),
      ],
      empty: "No visits yet",
    }),
  ],
  { row: patientRow, can: [doable("edit", "patients", "Change")], facts: {} },
);

const INVOICE_STATUS = choice("Draft", "Sent", "Part paid", "Overdue", "Paid", "Void");
const invoicesCard = card(
  "invoices",
  "Invoices",
  [
    { id: "home", label: "Invoices" },
    { id: "invoice", label: "Invoice" },
  ],
  [
    [
      "invoices",
      "Invoice",
      "Invoices",
      [
        ["draft", "Draft"],
        ["sent", "Sent"],
        ["void", "Void"],
      ],
    ],
    ["lines", "Line", "Lines"],
    ["payments", "Payment", "Payments"],
  ],
);
const sendInvoice = doable("send", "invoices", "Send invoice", {
  asks: [
    field("issued", "Issued", day, true, AVALON_ENGINE_SAMPLE_TODAY),
    field("due", "Due", day, true),
  ],
  confirm: true,
  to: "sent",
});
const voidInvoice = doable("void", "invoices", "Cancel invoice", {
  asks: [field("void_reason", "Why", text)],
  confirm: true,
  to: "void",
});
const addInvoice = doable("add", "invoices", "New invoice", {
  asks: [field("client", "Client", link("clients"), true), field("due", "Due", day)],
});
const recordPayment = doable("add", "payments", "Record payment", {
  asks: [
    field("invoice", "Invoice", link("invoices"), true, to("invoices:41", "INV-2026-0041")),
    field("how", "How", choice("Cash", "Tax withheld", "Refund", "Written off"), true, "cash"),
    field("amount", "Amount", money, true, amount(24000)),
    field("paid_on", "Paid on", day, true, AVALON_ENGINE_SAMPLE_TODAY),
    field("proof", "Proof", file),
  ],
});
const invoice = (
  id: number,
  client: string,
  status: string,
  due: string | null,
  owed: AvalonEngineCell,
  total: AvalonEngineCell,
  more: Partial<Pick<AvalonEngineRow, "can" | "late">> = {},
) =>
  row(
    `invoices:${id}`,
    status === "draft" ? "New invoice" : `INV-2026-${String(id).padStart(4, "0")}`,
    {
      number: status === "draft" ? null : `INV-2026-${String(id).padStart(4, "0")}`,
      client: to(`clients:${id}`, client),
      status,
      due,
      owed,
      total,
    },
    { can: status === "draft" ? ["send", "void"] : ["void"], ...more },
  );
const invoiceColumns = [
  column("number", "Number", text, "worked"),
  column("client", "Client", link("clients")),
  column("status", "Status", INVOICE_STATUS, "worked"),
  column("due", "Due", day),
  column("owed", "Owed", money, "worked"),
];
const invoiceLevel = { level: { left: "owed", of: "total" }, due: "due" };

const invoiceList = page(invoicesCard, "home", "Invoices", [
  {
    _tag: "figures",
    id: "home.now",
    items: [
      figure("owed", "Owed to you", money, amount(268000)),
      figure("overdue", "Overdue", money, amount(24000)),
      figure("received", "Received", money, amount(210000), { period: "This month" }),
    ],
  },
  { _tag: "buttons", id: "home.do", can: [addInvoice, recordPayment] },
  list({
    id: "home.open",
    label: "Open",
    kind: "invoices",
    columns: invoiceColumns,
    can: [addInvoice, sendInvoice, voidInvoice],
    facts: invoiceLevel,
    total: amount(268000),
    groups: [
      { value: "overdue", label: "Overdue", count: 1, total: amount(24000) },
      { value: "part_paid", label: "Part paid", count: 1, total: amount(80000) },
      { value: "sent", label: "Sent", count: 1, total: amount(164000) },
      { value: "draft", label: "Draft", count: 1, total: amount(0) },
    ],
    rows: [
      invoice(41, "Nila Foods", "overdue", "2026-12-15", amount(24000), amount(59000), {
        late: true,
      }),
      invoice(44, "Harbour Studio", "part_paid", "2026-12-30", amount(80000), amount(120000)),
      invoice(46, "Kaveri Textiles", "sent", "2027-01-05", amount(164000), amount(164000)),
      invoice(47, "Oak and Pine", "draft", null, amount(0), amount(42000)),
    ],
    empty: "No open invoices",
  }),
  {
    _tag: "bars",
    id: "home.months",
    label: "Received by month",
    series: [
      figure("received", "Received", money, amount(612000), {
        period: "Last 4 months",
        parts: [
          { key: "2026-09", value: amount(96000) },
          { key: "2026-10", value: amount(174000) },
          { key: "2026-11", value: amount(132000) },
          { key: "2026-12", value: amount(210000) },
        ],
      }),
    ],
  },
]);

const invoiceRow = row(
  "invoices:41",
  "INV-2026-0041",
  {
    client: to("clients:41", "Nila Foods"),
    status: "overdue",
    due: "2026-12-15",
    total: amount(59000),
    cash: amount(30000),
    withheld: amount(5000),
    owed: amount(24000),
  },
  { can: ["void", "add"], late: true, rev: 6 },
);
const invoiceRecord = page(
  invoicesCard,
  "invoice",
  "INV-2026-0041",
  [
    {
      _tag: "record",
      id: "invoice.top",
      columns: [
        column("client", "Client", link("clients"), "locked"),
        column("status", "Status", INVOICE_STATUS, "worked"),
        column("due", "Due", day, "locked"),
        column("total", "Total", money, "worked"),
        column("cash", "Received", money, "worked"),
        column("withheld", "Tax withheld", money, "worked"),
        column("owed", "Owed", money, "worked"),
      ],
      row: invoiceRow,
    },
    { _tag: "buttons", id: "invoice.do", can: [recordPayment, voidInvoice] },
    list({
      id: "invoice.lines",
      label: "Lines",
      kind: "lines",
      columns: [
        column("what", "What", text, "locked"),
        column("qty", "Quantity", { _tag: "number" }, "locked"),
        column("rate", "Rate", money, "locked"),
        column("amount", "Amount", money, "worked"),
      ],
      facts: {},
      total: amount(50000),
      rows: [
        row("lines:1", "Logo", {
          what: "Logo",
          qty: 1,
          rate: amount(35000),
          amount: amount(35000),
        }),
        row("lines:2", "Menu cards", {
          what: "Menu cards",
          qty: 300,
          rate: amount(50),
          amount: amount(15000),
        }),
      ],
      empty: "No lines yet",
    }),
    list({
      id: "invoice.paid",
      label: "Payments",
      kind: "payments",
      columns: [
        column("paid_on", "Paid on", day, "locked"),
        column("how", "How", choice("Cash", "Tax withheld", "Refund", "Written off"), "locked"),
        column("amount", "Amount", money, "locked"),
        column("proof", "Proof", file, "locked"),
      ],
      can: [recordPayment, doable("reverse", "payments", "Reverse payment", { confirm: true })],
      facts: { posted: true },
      total: amount(35000),
      rows: [
        row(
          "payments:8",
          "2026-12-10",
          {
            paid_on: "2026-12-10",
            how: "cash",
            amount: amount(30000),
            proof: { _tag: "files", files: [{ id: "file_8", name: "bank-10-dec.pdf" }] },
          },
          { can: ["reverse"] },
        ),
        row(
          "payments:9",
          "2026-12-10",
          { paid_on: "2026-12-10", how: "tax_withheld", amount: amount(5000), proof: null },
          { can: ["reverse"] },
        ),
      ],
      empty: "Nothing paid yet",
    }),
  ],
  { row: invoiceRow, stage: "sent", can: [recordPayment, voidInvoice], facts: invoiceLevel },
);

const TASK_STAGE: Extract<AvalonEngineValueType, { readonly _tag: "choice" }> = {
  _tag: "choice",
  of: [
    { id: "open", label: "Not started" },
    { id: "doing", label: "In progress" },
    { id: "waiting", label: "Waiting" },
    { id: "done", label: "Done", done: true },
    { id: "dropped", label: "Dropped", done: true },
  ],
};
const tasksCard = card(
  "tasks",
  "Tasks",
  [
    { id: "home", label: "Tasks" },
    { id: "task", label: "Task" },
  ],
  [
    ["tasks", "Task", "Tasks", TASK_STAGE.of.map((one) => [one.id, one.label] as const)],
    ["steps", "Step", "Steps"],
  ],
);
const addTask = doable("add", "tasks", "New task", {
  asks: [
    field("what", "What", text, true),
    field("owner", "Owner", person, true, who("rhea")),
    field("due", "Due", time),
  ],
});
const taskMoves = [
  doable("edit", "tasks", "Change"),
  doable("start", "tasks", "Start", { to: "doing" }),
  doable("wait", "tasks", "Wait on someone", {
    asks: [field("waiting_on", "Waiting on", person)],
    to: "waiting",
  }),
  doable("finish", "tasks", "Mark done", { to: "done" }),
  doable("drop", "tasks", "Drop", { to: "dropped" }),
  doable("reopen", "tasks", "Reopen", { to: "open" }),
];
const task = (
  id: number,
  what: string,
  owner: keyof typeof PEOPLE,
  stage: string,
  due: string | null,
  project: string | null,
  more: Partial<Pick<AvalonEngineRow, "late" | "done">> = {},
) =>
  row(
    `tasks:${id}`,
    what,
    {
      what,
      owner: who(owner),
      stage,
      due,
      project: project === null ? null : to("projects:3", project),
    },
    {
      can: more.done ? ["reopen"] : ["edit", "start", "wait", "finish", "drop"],
      ...more,
    },
  );
const taskFacts = { tick: "finish", due: "due" };
const taskBoard = page(tasksCard, "home", "Tasks", [
  {
    _tag: "figures",
    id: "home.now",
    items: [
      figure("late", "Late", count("tasks"), 1),
      figure("open", "Open", count("tasks"), 5),
      figure("to_confirm", "To confirm", count("tasks"), 0),
    ],
  },
  { _tag: "buttons", id: "home.do", can: [addTask] },
  list({
    id: "home.team",
    label: "Everyone's",
    kind: "tasks",
    views: ["board", "rows", "calendar"],
    columns: [
      column("what", "What", text),
      column("owner", "Owner", person),
      column("stage", "Stage", TASK_STAGE, "locked"),
      column("due", "Due", time),
      column("project", "Project", link("projects")),
    ],
    by: "stage",
    on: "due",
    can: [addTask, ...taskMoves],
    facts: taskFacts,
    groups: [
      { value: "open", label: "Not started", count: 2 },
      { value: "doing", label: "In progress", count: 2 },
      { value: "waiting", label: "Waiting", count: 1 },
      { value: "done", label: "Done", count: 1 },
      { value: "dropped", label: "Dropped", count: 1 },
    ],
    rows: [
      task(1, "Print the banner", "zoya", "doing", "2026-12-20", "Diwali stall", { late: true }),
      task(2, "Book the van", "arjun", "open", "2026-12-24T09:00", "Diwali stall"),
      task(3, "Ask Harbour Studio for the final logo", "rhea", "waiting", "2026-12-23", null),
      task(4, "Renew the domain", "rhea", "open", null, null),
      task(5, "Photograph the new menu", "zoya", "doing", "2027-01-04", "Nila website"),
      task(6, "Send the contract", "rhea", "done", "2026-12-18", "Nila website", { done: true }),
      task(7, "Hire a second van", "arjun", "dropped", null, "Diwali stall", { done: true }),
    ],
    empty: "No tasks yet",
  }),
]);

const PROJECT_STAGE = choice("Planned", "Active", "Finished");
const projectsCard = card(
  "projects",
  "Projects",
  [
    { id: "home", label: "Projects" },
    { id: "project", label: "Project" },
  ],
  [
    [
      "projects",
      "Project",
      "Projects",
      [
        ["planned", "Planned"],
        ["active", "Active"],
        ["finished", "Finished"],
      ],
    ],
    ["milestones", "Milestone", "Milestones"],
  ],
);
const projectRow = row(
  "projects:3",
  "Nila website",
  {
    client: to("clients:41", "Nila Foods"),
    lead: who("rhea"),
    team: who("rhea", "zoya", "arjun"),
    stage: "active",
    ends: "2027-01-31",
    budget: amount(180000),
  },
  { can: ["edit", "finish"], rev: 12 },
);
const projectPage = page(
  projectsCard,
  "project",
  "Nila website",
  [
    {
      _tag: "record",
      id: "project.top",
      columns: [
        column("client", "Client", link("clients")),
        column("lead", "Lead", person),
        column("team", "Team", people),
        column("stage", "Stage", PROJECT_STAGE, "locked"),
        column("ends", "Ends", day),
        column("budget", "Budget", money),
      ],
      row: projectRow,
    },
    list({
      id: "project.milestones",
      label: "Milestones",
      kind: "milestones",
      columns: [
        column("what", "What", text),
        column("due", "Due", day),
        column("stage", "Stage", choice("Ahead", "Reached"), "locked"),
      ],
      can: [
        doable("add", "milestones", "Add milestone", {
          asks: [field("what", "What", text, true), field("due", "Due", day)],
        }),
        doable("reach", "milestones", "Mark reached", { to: "reached" }),
      ],
      facts: { tick: "reach", due: "due" },
      rows: [
        row(
          "milestones:1",
          "Design agreed",
          { what: "Design agreed", due: "2026-12-05", stage: "reached" },
          { done: true },
        ),
        row(
          "milestones:2",
          "Menu live",
          { what: "Menu live", due: "2027-01-10", stage: "ahead" },
          { can: ["reach"] },
        ),
      ],
      empty: "No milestones yet",
    }),
    list({
      id: "linked.tasks",
      label: "Tasks",
      from: "Tasks",
      kind: "tasks",
      columns: [
        column("what", "What", text),
        column("owner", "Owner", person),
        column("due", "Due", time),
        column("stage", "Stage", TASK_STAGE, "locked"),
      ],
      by: "stage",
      can: [addTask, ...taskMoves],
      facts: taskFacts,
      rows: [
        task(5, "Photograph the new menu", "zoya", "doing", "2027-01-04", "Nila website"),
        task(8, "Write the About page", "arjun", "open", null, "Nila website"),
        task(6, "Send the contract", "rhea", "done", "2026-12-18", "Nila website", { done: true }),
      ],
      empty: "No tasks yet",
    }),
    list({
      id: "linked.invoices",
      label: "Invoices",
      from: "Invoices",
      kind: "invoices",
      columns: invoiceColumns,
      facts: invoiceLevel,
      total: amount(24000),
      rows: [
        invoice(41, "Nila Foods", "overdue", "2026-12-15", amount(24000), amount(59000), {
          late: true,
          can: [],
        }),
      ],
      empty: "No invoices yet",
    }),
  ],
  {
    row: projectRow,
    stage: "active",
    can: [
      doable("edit", "projects", "Change"),
      doable("finish", "projects", "Finish project", { confirm: true, to: "finished" }),
    ],
    facts: { due: "ends" },
  },
);

const addStock = doable("add", "items", "Add item", {
  asks: [field("name", "Name", text, true), field("reorder_at", "Reorder at", count("pieces"))],
});
const emptySpace = page(
  card("stock", "Stock", [{ id: "home", label: "Stock" }], [["items", "Item", "Items"]]),
  "home",
  "Stock",
  [
    {
      _tag: "figures",
      id: "home.now",
      items: [
        figure("low", "Running low", count("items"), 0),
        figure("worth", "Worth", money, { _tag: "money", amounts: [] }),
      ],
    },
    { _tag: "buttons", id: "home.do", can: [addStock] },
    list({
      id: "home.items",
      label: "Items",
      kind: "items",
      columns: [
        column("name", "Name", text),
        column("on_hand", "On hand", count("pieces"), "worked"),
        column("worth", "Worth", money, "worked"),
      ],
      can: [addStock],
      facts: { level: { left: "on_hand", of: "reorder_at" } },
      rows: [],
      empty: "No items yet",
    }),
  ],
);

const DEAL_STAGE = choice("Talking", "Quoted", "Agreed", "Lost");
const LONG_CLIENT =
  "Thiruvananthapuram International Cooperative Handloom and Handicrafts Exporters Society";
const deal = (
  id: number,
  what: string,
  client: string,
  stage: string,
  worth: AvalonEngineCell,
  answer: string,
) =>
  row(
    `deals:${id}`,
    what,
    { what, client: to(`clients:${id}`, client), owner: who("meera"), stage, answer, worth },
    { can: ["edit"], ...(stage === "lost" ? { done: true } : {}) },
  );
const longNames = page(
  card(
    "deals",
    "Export deals and long-running tenders",
    [{ id: "home", label: "Everything we have quoted for this year" }],
    [
      [
        "deals",
        "Deal",
        "Deals",
        [
          ["talking", "Talking"],
          ["quoted", "Quoted"],
          ["agreed", "Agreed"],
          ["lost", "Lost"],
        ],
      ],
    ],
  ),
  "home",
  "Everything we have quoted for this year",
  [
    {
      _tag: "figures",
      id: "home.now",
      items: [
        figure(
          "worth",
          "Worth of every deal that hasn't been lost",
          money,
          amounts([12450000, "INR"], [84500.5, "EUR"], [9800000, "JPY"], [1250.75, "KWD"]),
        ),
        figure("won", "Agreed", money, amounts([84500.5, "EUR"], [310000, "INR"]), {
          period: "This financial year",
        }),
      ],
    },
    list({
      id: "home.deals",
      label: "Deals",
      kind: "deals",
      views: ["rows", "board"],
      columns: [
        column("what", "What", text),
        column("client", "Client", link("clients")),
        column("owner", "Looked after by", person),
        column("stage", "Stage", DEAL_STAGE, "locked"),
        column("answer", "Answer expected", day),
        column("worth", "Worth", money),
      ],
      by: "stage",
      can: [doable("edit", "deals", "Change")],
      facts: {},
      total: amounts([12450000, "INR"], [84500.5, "EUR"], [9800000, "JPY"]),
      rows: [
        deal(
          1,
          "Uniforms, table linen and seasonal gift boxes for all eleven hotels, delivered in four lots",
          LONG_CLIENT,
          "quoted",
          amount(12450000),
          "2027-02-28",
        ),
        deal(
          2,
          "Donaudampfschifffahrtsgesellschaftskapitänsmützen",
          "Österreichische Handelsgesellschaft für Textilwaren mbH",
          "agreed",
          amount(84500.5, "EUR"),
          "2027-01-15",
        ),
        deal(
          3,
          "秋冬コレクションの刺繍見本",
          "株式会社山田織物",
          "talking",
          amount(9800000, "JPY"),
          "2027-03-31",
        ),
        deal(
          4,
          "معرض الكويت للمنسوجات",
          "شركة الخليج",
          "lost",
          amount(1250.75, "KWD"),
          "2026-11-30",
        ),
      ],
      count: 212,
      next: "after:4",
      empty: "No deals yet",
    }),
  ],
);

/** A designer on an invoice sees the client's name but can't open it, and no amounts at all. */
const seesLittle = page(invoicesCard, "home", "Invoices", [
  list({
    id: "home.open",
    label: "Open",
    kind: "invoices",
    columns: [
      column("number", "Number", text, "worked"),
      column("client", "Client", link("clients"), "locked"),
      column("status", "Status", INVOICE_STATUS, "worked"),
    ],
    facts: {},
    rows: [
      row("invoices:41", "INV-2026-0041", {
        number: "INV-2026-0041",
        client: to(null, ""),
        status: "overdue",
      }),
      row("invoices:44", "INV-2026-0044", {
        number: "INV-2026-0044",
        client: to(null, ""),
        status: "part_paid",
      }),
    ],
    empty: "No open invoices",
  }),
]);

export const AVALON_ENGINE_SAMPLES = {
  clinicDay,
  clinicPatient,
  invoiceList,
  invoiceRecord,
  taskBoard,
  projectPage,
  emptySpace,
  longNames,
  seesLittle,
} as const satisfies Readonly<Record<string, AvalonEnginePageView>>;
export type AvalonEngineSampleName = keyof typeof AVALON_ENGINE_SAMPLES;
