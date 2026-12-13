import type { KinSpaceBody } from "@t3tools/contracts";

/**
 * The shipped spaces, read while a company has changed nothing (revision 0), so nothing is seeded
 * and Undo back past the first change is the shipped one again. Names and labels are English data;
 * the company renames them in the definition, as it names its own lists.
 */
const PROSPECTS: KinSpaceBody = {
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
        // One person’s deals, their own prospects and the prospects on those deals.
        { type: "slot", id: "deal-filters", slot: "dealFilters" },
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

function starter(name: string, list: "work" | "projects" | "invoices" | "clients"): KinSpaceBody {
  const columns =
    list === "clients"
      ? ["title", "owner", "updated"]
      : list === "invoices"
        ? ["title", "state", "due", "amount"]
        : ["title", "owner", "state", "due"];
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
      {
        id: "home",
        blocks: [
          {
            type: "list",
            id: "entries",
            title: list === "invoices" ? "Invoices" : name,
            source: {
              list,
              ...(list === "clients"
                ? { where: [{ field: "kind", op: "is", value: "client" }] }
                : list === "work" || list === "projects"
                  ? { where: [{ field: "state", op: "not", value: "done" }] }
                  : {}),
              sort: { field: "updated", dir: "desc" },
            },
            layout: "rows",
            views: ["rows", "table", "board"],
            columns,
            opens: "entry",
          },
        ],
      },
      { id: "entry", param: "key", blocks: [{ type: "record", id: "details", list, fields }] },
    ],
  };
}

export const KIN_SPACE_PRESETS: Readonly<Record<string, KinSpaceBody>> = {
  prospects: PROSPECTS,
  tasks: starter("Tasks", "work"),
  projects: starter("Projects", "projects"),
  clients: starter("Clients", "clients"),
  money: starter("Money", "invoices"),
};
