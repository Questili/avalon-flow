import type { KinSpaceBody } from "@t3tools/contracts";

/**
 * The shipped spaces, read while a company has no copy of its own (revision 0), so nothing is
 * seeded and "back to the shipped one" is dropping every copy. Names and labels are English data;
 * the company renames them in the definition, as it names its own lists.
 */
const PROSPECTS: KinSpaceBody = {
  name: "Prospects",
  records: { list: "clients", kind: "prospect" },
  fields: [
    { name: "title", kind: "text", label: "Name" },
    {
      name: "stage",
      kind: "choice",
      label: "Stage",
      options: ["New", "Contacted", "Interested", "Not now"],
    },
    { name: "source", kind: "text", label: "Came from" },
    { name: "owner", kind: "person", label: "Looks after" },
    { name: "notes", kind: "text", label: "Notes" },
    { name: "updated", kind: "date", label: "Last changed" },
  ],
  pages: [
    {
      type: "container",
      id: "prospects",
      direction: "column",
      parts: [
        {
          type: "list",
          id: "pipeline",
          title: "Pipeline",
          show: ["title", "source", "owner"],
          where: [{ field: "stage", op: "not", value: "Not now" }],
          sort: { field: "updated", dir: "desc" },
          group: "stage",
        },
        {
          type: "list",
          id: "not-now",
          title: "Not now",
          show: ["title", "source", "updated"],
          where: [{ field: "stage", op: "is", value: "Not now" }],
          sort: { field: "updated", dir: "desc" },
        },
      ],
    },
  ],
  record: {
    type: "container",
    id: "record",
    direction: "column",
    fields: ["stage", "source", "owner", "notes", "updated"],
  },
};

export const KIN_SPACE_PRESETS: Readonly<Record<string, KinSpaceBody>> = { prospects: PROSPECTS };
