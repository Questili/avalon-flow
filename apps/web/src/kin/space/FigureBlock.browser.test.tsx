import { kinSpaceAmount, kinSpaceValueText } from "@t3tools/client-runtime/kin/kinSpace";
import type { KinSpaceField, KinSpaceFigure, KinSpaceRow, KinSpaceView } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { FigureBlock } from "./FigureBlock";
import type { Kit } from "./kit";

const TEST_TARGET = { environmentId: "env", orgId: "org" } as unknown as Kit["target"];

const STAGE: KinSpaceField = {
  name: "stage",
  label: "Stage",
  kind: "choice",
  writes: true,
  options: [
    { id: "new", name: "New" },
    { id: "talks", name: "In talks" },
    { id: "won", name: "Deciding" },
  ],
};
const VALUE: KinSpaceField = { name: "value", label: "Value", kind: "money", writes: false };

const deal = (key: string, stage: string, minor: number | null): KinSpaceRow => ({
  key,
  rev: 1,
  values: { stage, value: minor === null ? null : { minor, currency: "INR" } },
  can: { edit: false, remove: false },
});

const FIGURE: KinSpaceFigure = {
  type: "figure",
  id: "open-value",
  title: "Open pipeline",
  source: { list: "deals" },
  agg: { op: "sum", field: "value" },
  groupBy: "stage",
};

function Figure(props: { readonly rows: ReadonlyArray<KinSpaceRow> }) {
  const m = useMessages();
  const view: KinSpaceView = {
    space: "prospects",
    body: { name: "Prospects", version: 1, pages: [{ id: "home", blocks: [FIGURE] }] },
    from: "starter",
    rev: 0,
    history: [],
    can: { add: [] },
    me: "me",
    people: [],
    lists: [{ list: "deals", fields: [STAGE, VALUE], rows: props.rows, more: 0 }],
  };
  const kit: Kit = {
    target: TEST_TARGET,
    view,
    m,
    now: 0,
    param: undefined,
    settling: false,
    text: (field, value) =>
      kinSpaceValueText(view, field, value, { day: (iso) => iso, locale: "en-IN" }),
    amount: (amount, currency) => kinSpaceAmount(amount, currency, "en-IN"),
    reshape: () => undefined,
    edit: async () => true,
    send: {} as Kit["send"],
    openKey: null,
    open: () => undefined,
    owner: null,
    narrowTo: () => undefined,
  };
  return <FigureBlock block={FIGURE} kit={kit} />;
}

const lineOf = (root: Element, name: string) =>
  [...root.querySelectorAll("dl > div")].find(
    (line) => line.querySelector("dt")?.textContent === name,
  );

describe("FigureBlock", () => {
  it("says an empty group's zero in the block's currency, and no number for values this reader can't see", async () => {
    await using screen = await render(
      <Figure rows={[deal("D-1", "talks", 42_000_000), deal("D-2", "won", null)]} />,
    );
    await expect.element(screen.getByRole("heading", { name: "Open pipeline" })).toBeVisible();
    const root = screen.container;
    // The stage with no deals: the currency's zero, never a bare "0".
    expect(lineOf(root, "New")?.querySelector("dd")?.textContent).toBe("₹0");
    expect(lineOf(root, "In talks")?.querySelector("dd")?.textContent).toBe("₹4,20,000");
    // A stage whose only deal's value is hidden from this reader is unknown, not zero.
    const hidden = lineOf(root, "Deciding")?.querySelector("dd");
    expect(hidden?.textContent).toBe("");
    expect(hidden?.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("None");
  });

  it("draws a rule, not a bare 0, for a money sum with nothing to add, and no breakdown", async () => {
    await using screen = await render(<Figure rows={[]} />);
    await expect.element(screen.getByRole("heading", { name: "Open pipeline" })).toBeVisible();
    const big = screen.container.querySelector("[data-kin-layout=figure] > div:nth-child(2)");
    expect(big?.textContent).toBe("");
    expect(big?.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("None");
    // Every stage of nothing would read "0" with no currency to name: the breakdown is left out.
    expect(screen.container.querySelector("dl")).toBeNull();
  });
});
