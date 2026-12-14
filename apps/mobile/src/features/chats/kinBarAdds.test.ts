import { describe, expect, it } from "vite-plus/test";

import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { kinBarOneAdd, type KinBarAction } from "./kinBarAdds";

const noop = () => {};
const search: KinBarAction = {
  accessibilityLabel: "Search",
  icon: "magnifyingglass",
  onPress: noop,
};
const overflow: AppBarMenu = { title: "Yours", icon: "ellipsis", items: [] };
const spaceAdd = (...ids: string[]): AppBarMenu => ({
  title: "Add",
  icon: "plus",
  primary: true,
  items: ids.map((id) => ({ id, title: id, onPress: noop })),
});

describe("kinBarOneAdd", () => {
  it("keeps the home's narrowed button when the Space's only add opens the same form", () => {
    const newTask: KinBarAction = {
      accessibilityLabel: "New task",
      same: "newTask",
      icon: "plus",
      primary: true,
      disabled: true,
      onPress: noop,
    };
    const bar = kinBarOneAdd({
      actions: [search, newTask],
      menus: [spaceAdd("newTask"), overflow],
    });
    expect(bar.menus).toEqual([overflow]);
    expect(bar.actions).toEqual([search, stripSame(newTask)]);
  });

  it("folds the home's add and the Space's commands into one plus, the home's first", () => {
    const bar = kinBarOneAdd({
      actions: [
        {
          accessibilityLabel: "Add project",
          same: "newProject",
          icon: "plus",
          primary: true,
          onPress: noop,
        },
      ],
      menus: [
        { title: "Show", icon: "line.3.horizontal.decrease", items: [] },
        spaceAdd("newProject", "newDeal"),
      ],
    });
    expect(bar.actions).toEqual([]);
    expect(bar.menus.map((menu) => menu.icon)).toEqual(["line.3.horizontal.decrease", "plus"]);
    expect(bar.menus[1]?.items.map((item) => [item.id, item.title])).toEqual([
      ["newProject", "Add project"],
      ["newDeal", "newDeal"],
    ]);
  });

  it("merges two plus menus, matching the home's own ids to the commands by alias", () => {
    const money: AppBarMenu = {
      title: "Add",
      icon: "plus",
      primary: true,
      items: [
        { id: "invoice", title: "Invoice", onPress: noop },
        { id: "expense", title: "Expense", subtitle: "Ada logs it", onPress: noop },
      ],
    };
    const bar = kinBarOneAdd({
      actions: [],
      menus: [money, spaceAdd("newInvoice", "newReceipt", "entry:work"), overflow],
      same: { invoice: "newInvoice", expense: "newExpense" },
    });
    expect(bar.menus).toHaveLength(2);
    expect(bar.menus[0]?.items.map((item) => item.id)).toEqual([
      "invoice",
      "expense",
      "newReceipt",
      "entry:work",
    ]);
    expect(bar.menus[1]).toBe(overflow);
  });

  it("leaves a bar with one add as it was", () => {
    const menus = [spaceAdd("newDeal"), overflow];
    expect(kinBarOneAdd({ actions: [search], menus })).toEqual({ actions: [search], menus });
  });
});

function stripSame({ same: _same, ...action }: KinBarAction) {
  return action;
}
