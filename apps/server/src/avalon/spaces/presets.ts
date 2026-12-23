import {
  avalonSpaceStarterEntries,
  type AvalonSpaceHomeKind,
  type AvalonSpaceBody,
  type AvalonSpaceRegister,
} from "@t3tools/contracts";

/**
 * The shipped spaces, read while a company has changed nothing (revision 0), so nothing is seeded
 * and Undo back past the first change is the shipped one again. Names and labels are English data;
 * the company renames them in the definition, as it names its own lists.
 */
const PROSPECTS: AvalonSpaceBody = {
  name: "Prospects",
  version: 1,
  pages: [
    {
      id: "home",
      blocks: [
        {
          type: "actions",
          id: "add",
          items: [
            {
              id: "new-prospect",
              label: "New prospect",
              op: "record.add",
              list: "clients",
              ask: ["title", "source"],
              set: { kind: "prospect" },
            },
            // Opens Deals' own new-deal form on the screens, so a deal is added one way.
            {
              id: "new-deal",
              label: "New deal",
              op: "record.add",
              list: "deals",
              ask: ["title"],
            },
          ],
        },
        {
          type: "container",
          id: "figures",
          direction: "row",
          blocks: [
            {
              type: "figure",
              id: "open-value",
              title: "Open pipeline",
              source: { list: "deals" },
              agg: { op: "sum", field: "value" },
              groupBy: "stage",
            },
            {
              type: "figure",
              id: "prospect-count",
              title: "Prospects",
              source: { list: "clients", where: [{ field: "kind", op: "is", value: "prospect" }] },
              agg: { op: "count" },
            },
          ],
        },
        // One person’s deals, their own prospects and the prospects on those deals.
        { type: "slot", id: "deal-filters", slot: "dealFilters" },
        {
          type: "list",
          id: "pipeline",
          title: "Pipeline",
          source: { list: "deals", sort: { field: "expected" } },
          layout: "board",
          views: ["board", "rows", "table"],
          groupBy: "stage",
          columns: ["title", "party", "owner"],
          total: "value",
          opens: "deal",
        },
        // Won and lost, read a page at a time from Deals; nothing shows until one is closed.
        { type: "slot", id: "closed-deals", title: "Won and lost", slot: "closedDeals" },
        // Deals' own figures and What we hear, counted by Deals in SQL; nothing until a deal exists.
        { type: "slot", id: "deal-figures", title: "How deals are going", slot: "dealFigures" },
        { type: "slot", id: "what-we-hear", title: "What we hear", slot: "dealConcerns" },
        {
          type: "list",
          id: "prospects",
          title: "Prospects",
          source: {
            list: "clients",
            where: [{ field: "kind", op: "is", value: "prospect" }],
            sort: { field: "updated", dir: "desc" },
          },
          layout: "rows",
          views: ["rows", "table"],
          columns: ["title", "source", "owner"],
          opens: "prospect",
        },
      ],
    },
    {
      id: "prospect",
      param: "key",
      blocks: [
        {
          type: "record",
          id: "prospect-record",
          list: "clients",
          fields: ["title", "source", "owner", "notes", "updated"],
        },
        {
          type: "list",
          id: "prospect-deals",
          title: "Deals",
          source: { list: "deals", where: [{ field: "party", op: "is", value: "$param.key" }] },
          layout: "rows",
          columns: ["title", "stage", "value"],
          opens: "deal",
        },
      ],
    },
    {
      id: "deal",
      param: "key",
      blocks: [
        // The whole deal, as Deals shows it: stage, value, history, people, notes, files,
        // tasks, and Won and Lost.
        { type: "slot", id: "deal-record", slot: "deal" },
      ],
    },
  ],
};

function starter(name: string, kind: AvalonSpaceHomeKind): AvalonSpaceBody {
  const entries = avalonSpaceStarterEntries(kind);
  const {
    columns,
    source: { list },
  } = entries;
  const fields =
    list === "clients"
      ? [...columns, "notes"]
      : list === "invoices"
        ? [...columns, "owner", "updated"]
        : [...columns, "updated"];
  return {
    name,
    version: 1,
    pages: [
      { id: "home", blocks: [entries] },
      { id: "entry", param: "key", blocks: [{ type: "record", id: "details", list, fields }] },
    ],
  };
}

/**
 * A team space over one of the company's own team lists: its open entries a page at a time and
 * each entry's page, built from the fields the list offers, never a copy of a built-in home.
 */
export function registerStarter(
  name: string,
  list: AvalonSpaceRegister,
  fields: ReadonlyArray<string>,
): AvalonSpaceBody {
  const columns = ["title", "owner", "state", "due"].filter((one) => fields.includes(one));
  return {
    name,
    version: 1,
    pages: [
      {
        id: "home",
        blocks: [
          {
            type: "list",
            id: "entries",
            title: name,
            columns: columns.length ? columns : [fields[0] ?? "title"],
            source: {
              list,
              ...(fields.includes("state")
                ? { where: [{ field: "state", op: "not", value: "done" }] }
                : {}),
              sort: { field: "updated", dir: "desc" },
            },
            layout: "rows",
            views: ["rows", "table", "board"],
            opens: "entry",
          },
        ],
      },
      {
        id: "entry",
        param: "key",
        blocks: [
          {
            type: "record",
            id: "details",
            list,
            fields: fields.length ? fields : ["title"],
          },
        ],
      },
    ],
  };
}

export const AVALON_SPACE_PRESETS: Readonly<Record<string, AvalonSpaceBody>> = {
  prospects: PROSPECTS,
  tasks: starter("Tasks", "tasks"),
  projects: starter("Projects", "projects"),
  clients: starter("Clients", "clients"),
  money: starter("Money", "money"),
};

// New copies only: keep revision zero and all existing page and block links intact.
const money = starter("Money", "money");
export const SPACE_TEMPLATES = {
  clients: starter("Clients", "clients"),
  pipeline: { ...PROSPECTS, name: "Pipeline" },
  money: {
    ...money,
    pages: [
      {
        id: "home",
        blocks: [
          { type: "slot", id: "expenses", slot: "newExpense", title: "New expense" },
          { type: "slot", id: "invoice", slot: "newInvoice", title: "New invoice" },
          ...money.pages[0]!.blocks,
          {
            type: "list",
            id: "expense-ledger",
            title: "Expenses",
            layout: "table",
            views: ["table", "rows"],
            source: { list: "list:expenses", sort: { field: "updated", dir: "desc" } },
            columns: ["title", "amount", "state", "owner"],
          },
        ],
      },
      ...money.pages.slice(1),
    ],
  },
} satisfies Record<string, AvalonSpaceBody>;
