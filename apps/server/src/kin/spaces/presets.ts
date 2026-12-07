import type { KinSpaceBody, KinSpaceId } from "@t3tools/contracts";

/**
 * What each space is before anyone changes it: Money's home as it was hand-built. Blocks without a
 * label take their source's own words on each client; a group's title is the definition's.
 */
export const KIN_SPACE_PRESETS: Readonly<Record<KinSpaceId, KinSpaceBody>> = {
  money: {
    name: "Money",
    blocks: [
      { id: "bank", type: "figure", of: "bank.balance" },
      { id: "look", type: "group", rows: [{ id: "to-look", type: "needsYou", of: "money" }] },
      { id: "recent", type: "list", of: "bank.recent" },
      {
        id: "owed",
        type: "group",
        column: "side",
        title: "Owed",
        rows: [
          { id: "clients-owe", type: "figure", of: "owed.clients" },
          { id: "you-owe", type: "figure", of: "owed.you" },
        ],
      },
      { id: "partners", type: "list", of: "partners", column: "side" },
      {
        id: "month-and-next",
        type: "group",
        column: "side",
        title: "This month and next",
        rows: [
          { id: "month", type: "figure", of: "month" },
          { id: "next-days", type: "figure", of: "outlook.next30" },
        ],
      },
      {
        id: "more",
        type: "group",
        column: "side",
        rows: [{ id: "more-row", type: "link", opens: "more" }],
      },
    ],
  },
};
