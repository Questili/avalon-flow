import { AVALON_PROMISES_SPACE, type AvalonEnginePageView } from "@t3tools/contracts/avalonEngine";
import { avalonDayName } from "@t3tools/contracts/avalonWhen";
import { msg, part, plural } from "gt-i18n";

/** Settings → Company: the one row that opens the list of promises, contracts and dates. */
export const AVALON_PROMISES = {
  space: AVALON_PROMISES_SPACE,
  title: msg("Promises and dates"),
  none: msg("Nothing open. Promises, contracts and dates with no other place are kept here."),
};

/** "3 open, first due 30 Jan 2027". The day is the one to act by, which for a contract is its notice. */
export function avalonPromisesLine(page: Pick<AvalonEnginePageView, "blocks">, locale?: string) {
  const open = page.blocks.find((one) => one._tag === "list" && one.id === "home.open");
  const count = open?._tag === "list" ? open.count : 0;
  if (open?._tag !== "list" || count === 0) return AVALON_PROMISES.none;
  const [next] = open.rows
    .flatMap(({ cells }) => (typeof cells.act_by === "string" ? [cells.act_by] : []))
    .sort();
  if (next === undefined)
    return msg({ context: "how many promises and dates aren't done" })`${plural(
      { count },
      { one: part`${{ count }} open`, other: part`${{ count }} open` },
    )}`;
  const day = avalonDayName(next.slice(0, 10), locale);
  return msg`${plural(
    { count },
    {
      one: part`${{ count }} open, due ${{ day }}`,
      other: part`${{ count }} open, first due ${{ day }}`,
    },
  )}`;
}
