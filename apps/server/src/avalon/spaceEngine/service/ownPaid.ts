import type { C } from "../lang.ts";
import type { Who } from "../types.ts";
import { rightsOf } from "./rights.ts";

/** What has to be theirs to fill for something a person paid themselves to be added. */
const GIVEN = ["amount", "day", "from", "payer", "payback"];

/** The kind that takes bills and keeps who paid one (`takes.ts`), and whether they may add theirs. */
export const paidThemselves = (c: C, who: Who) => {
  const kind = Object.values(c.kinds).find((one) => one.d.takes?.bills?.payer !== undefined);
  if (kind === undefined) return undefined;
  const takes = kind.d.takes!.bills!;
  const rights = rightsOf(c, who);
  return {
    kind,
    may:
      rights.may(kind.name, "add") &&
      GIVEN.every(
        (slot) => takes[slot] === undefined || rights.fills(kind.name, "add", takes[slot]),
      ),
  };
};
