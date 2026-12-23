import type { AvalonSpaceBlock, AvalonSpaceBody, AvalonSpaceList } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { spaceEntryAdds } from "./avalonSpaceEntry.ts";

const entries = (more: Partial<AvalonSpaceBlock> = {}): AvalonSpaceBlock =>
  ({
    type: "list",
    id: "entries",
    title: "Site visits",
    columns: ["title"],
    source: { list: "list:site_visits" },
    layout: "rows",
    opens: "entry",
    ...more,
  }) as AvalonSpaceBlock;

/** A team space's Home over an invented list, as `registerStarter` makes it, with `blocks`. */
const spaceOf = (blocks: ReadonlyArray<AvalonSpaceBlock>): AvalonSpaceBody => ({
  name: "Site visits",
  version: 1,
  pages: [
    { id: "home", blocks },
    {
      id: "entry",
      param: "key",
      blocks: [{ type: "record", id: "details", list: "list:site_visits", fields: ["title"] }],
    },
  ],
});

const addsFor = (blocks: ReadonlyArray<AvalonSpaceBlock>, add: ReadonlyArray<AvalonSpaceList>) => {
  const body = spaceOf(blocks);
  return spaceEntryAdds(body.pages[0], { body, can: { add } }, null);
};

describe("spaceEntryAdds", () => {
  it("offers the starter Home's team list, opening the new entry on its entry page", () => {
    expect(addsFor([entries()], ["list:site_visits"])).toEqual([
      { list: "site_visits", title: "Site visits", opens: "entry" },
    ]);
  });

  it("does not offer home adds on a detail page or choose a hidden block’s destination", () => {
    const body = spaceOf([entries({ hidden: true }), entries({ id: "other", opens: "missing" })]);
    const view = { body, can: { add: ["list:site_visits"] as const } };
    expect(spaceEntryAdds(body.pages[0], view, "SITE-7")).toEqual([]);
    expect(spaceEntryAdds({ id: "entry", param: "key", blocks: [entries()] }, view, null)).toEqual(
      [],
    );
    expect(spaceEntryAdds(body.pages[0], view, null)).toEqual([
      { list: "site_visits", title: "Site visits", opens: null },
    ]);
  });

  it("offers nothing the host doesn't let this reader add", () => {
    expect(addsFor([entries()], [])).toEqual([]);
    expect(addsFor([entries()], ["list:other_list"])).toEqual([]);
  });

  it("never offers a built-in list, whatever the reader may add to it", () => {
    const work = entries({ id: "tasks", source: { list: "work" } } as Partial<AvalonSpaceBlock>);
    expect(addsFor([work], ["work"])).toEqual([]);
  });

  it("leaves out a list only a hidden block shows, and offers a shown list once", () => {
    expect(addsFor([entries({ hidden: true })], ["list:site_visits"])).toEqual([]);
    const hiddenBox: AvalonSpaceBlock = {
      type: "container",
      id: "box",
      hidden: true,
      blocks: [entries()],
    } as AvalonSpaceBlock;
    expect(addsFor([hiddenBox], ["list:site_visits"])).toEqual([]);
    const twice = [entries(), entries({ id: "again", title: "Again" })];
    expect(addsFor(twice, ["list:site_visits"])).toHaveLength(1);
  });

  it("leaves a list to the page's own actions when they already add to it", () => {
    const actions: AvalonSpaceBlock = {
      type: "actions",
      id: "add",
      items: [
        {
          id: "new-visit",
          label: "New visit",
          op: "record.add",
          list: "list:site_visits",
          ask: ["title"],
        },
      ],
    } as AvalonSpaceBlock;
    expect(addsFor([actions, entries()], ["list:site_visits"])).toEqual([]);
  });
});
