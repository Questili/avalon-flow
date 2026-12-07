import { fixture, phoneOrg, type Fixture } from "../read-states.ts";

const open = { web: "list/quotes", phone: `${phoneOrg}/lists/quotes` };
export function listLayout(state: "grouping" | "table") {
  const base = {
    id: `work.one-list.${state}`,
    title: `Quotes: ${state}`,
    as: "owner",
    open,
  } as const;
  if (state === "grouping")
    return fixture({
      ...base,
      covers: ["web.one-list.many-groupings-length-1", "web.one-list.popover-kin-lists-group"],
      steps: [{ do: "tap", target: "role:combobox:Group by" }],
      marker: { text: "No grouping" },
    });
  const steps = [{ do: "tap", target: "role:button:Table" }] as const satisfies Fixture["steps"];
  return fixture({
    ...base,
    covers: ["web.one-list.variant-column-id-title"],
    steps,
    marker: { text: "Orbit Dental recall dashboard" },
  });
}
