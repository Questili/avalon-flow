import { fixture, phoneOrg, rule } from "../read-states.ts";

export default fixture({
  id: "work.one-list.empty",
  title: "The Quotes list is empty",
  covers: ["web.one-list.notice-notice"],
  as: "owner",
  open: { web: "list/quotes", phone: `${phoneOrg}/lists/quotes` },
  rules: [
    rule(
      "kin.work.list",
      {
        kind: "replace",
        value: {
          records: [],
          total: 0,
          nextCursor: null,
          seq: 0,
          asOf: "2026-12-06T09:00:00.000Z",
        },
      },
      { list: "quotes" },
    ),
  ],
  marker: { text: "Nothing in Quotes yet" },
});
