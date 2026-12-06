import { fixture, type Fixture, type Marker } from "../read-states.ts";
import { clients } from "../surfaces.ts";

const prefix = "web.work-forms-client-project-contact-milestone.";
const place = { do: "tap", target: "role:combobox:State" } as const;
const hint =
  "Where the supply goes. Invoices charge CGST and SGST in your own state, IGST in another.";
const note =
  "This GSTIN is registered in Maharashtra, not Karnataka. Its invoices use the GSTIN's state, Maharashtra.";

export function clientTax(state: "ready" | "states" | "abroad" | "mismatch") {
  const steps: NonNullable<Fixture["steps"]>[number][] = [
    { do: "tap", target: "role:button:Add" },
    { do: "tap", target: "role:menuitem:New client" },
    { do: "tap", target: 'css:[role="dialog"] button:has-text("More details")' },
    { do: "scroll", target: "role:combobox:State" },
  ];
  if (state === "ready") steps.push({ do: "scroll", target: hint });
  if (state === "states") steps.push(place);
  if (state === "abroad")
    steps.push(
      place,
      { do: "tap", target: "role:option:Outside India" },
      { do: "scroll", target: "role:textbox:Country" },
    );
  if (state === "mismatch")
    steps.push(
      { do: "type", target: "role:textbox:GSTIN", value: "27AAAAA0000A1Z0" },
      place,
      { do: "tap", target: "role:option:Karnataka" },
      { do: "scroll", target: note },
    );
  const markers = {
    ready: { text: hint },
    states: { text: "Maharashtra" },
    abroad: { text: "Country", inDialog: true },
    mismatch: { text: note, inDialog: true },
  } as const satisfies Record<typeof state, Marker>;
  return fixture({
    id: `work.client-form.tax-${state}`,
    title: `Client tax fields: ${state}`,
    as: "owner",
    open: { ...clients.open, phone: `${clients.open.phone} (New client → More details)` },
    steps,
    covers: {
      ready: [prefix + "variant-india", prefix + "loading-gstinnote-null"],
      states: [prefix + "popover-kin-gst-state-names-map"],
      abroad: [prefix + "variant-draft-abroad"],
      mismatch: [prefix + "banner-warning"],
    }[state],
    marker: markers[state],
  });
}
