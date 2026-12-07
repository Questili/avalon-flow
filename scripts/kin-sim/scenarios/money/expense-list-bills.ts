import { replace, scene } from "./fixtures.ts";
import { batchRules } from "./bill-fixtures.ts";
import { expenseLists } from "./expense-fixtures.ts";

export default scene(
  "list.expenses-bills-added",
  "Expense list links to earlier scanned bill batches",
  "money?list=expenses",
  "2 bills: 1 to keep, 1 couldn't be read.",
  {
    setup: expenseLists(
      ...batchRules("mixed"),
      replace(
        "kin.work.list",
        {
          records: [],
          total: 0,
          seq: 1,
          asOf: "2026-12-01T10:00:00.000Z",
          nextCursor: null,
        },
        { list: "expenses" },
      ),
    ),
    phone: "kin/:environmentId/:orgId/lists/expenses",
    covers: ["phone.list.bills-added-row", "web.money-add-bills.variant-allowed-state-tag-ready"],
  },
);
