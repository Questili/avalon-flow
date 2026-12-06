import { fixture, rule, type Fixture } from "../read-states.ts";
import { clientPage } from "../surfaces.ts";

export function projectForm(state: "billing" | "retainer" | "people" | "campaign" | "saving") {
  const steps: NonNullable<Fixture["steps"]>[number][] = [
    { do: "tap", target: "role:button:New project" },
  ];
  if (state === "billing" || state === "retainer" || state === "saving")
    steps.push({ do: "tap", target: "role:combobox:Billing" });
  if (state === "retainer" || state === "saving")
    steps.push(
      { do: "tap", target: "role:option:Retainer" },
      { do: "scroll", target: "Renews on" },
    );
  if (state === "people" || state === "saving")
    steps.push({ do: "tap", target: "role:button:Add people" });
  if (state === "people")
    steps.push({ do: "scroll", target: "role:searchbox:Search people and agents" });
  if (state === "campaign" || state === "saving")
    steps.push(
      ...(state === "saving"
        ? [
            {
              do: "tap" as const,
              target: 'css:[data-slot="popover-popup"] label:has-text("Meera Iyer")',
            },
          ]
        : []),
      { do: "tap", target: "role:switch:Campaign" },
      { do: "scroll", target: "Audience" },
    );
  if (state === "saving")
    steps.push(
      { do: "type", target: "role:textbox:Name", value: "Pilot desk paper slips" },
      { do: "tap", target: 'css:[role="dialog"] button[type=submit]' },
    );
  return fixture({
    id: `work.project-form.${state}`,
    title: `New project: ${state}`,
    as: "owner",
    open: { ...clientPage.open, phone: `${clientPage.open.phone} (Projects → Add project)` },
    steps,
    covers: {
      billing: [
        "web.work-forms-client-project-contact-milestone.popover-kin-project-billing-labels",
      ],
      retainer: [
        "web.work-forms-client-project-contact-milestone.variant-detailsonly-draft-billing-retainer-draft-renewson-nu",
      ],
      people: [
        "web.work-forms-client-project-contact-milestone.loading-editing-null-directory-undefined",
        "web.work-forms-client-project-contact-milestone.popover-2",
      ],
      campaign: ["web.work-forms-client-project-contact-milestone.variant-draft-campaign"],
      saving: [
        "web.work-forms-client-project-contact-milestone.pending-7",
        "web.work-forms-client-project-contact-milestone.pending-8",
        "web.work-forms-client-project-contact-milestone.pending-9",
        "web.work-forms-client-project-contact-milestone.badge-outline-kin-project-people-remove",
        "web.work-forms-client-project-contact-milestone.pending-10",
        "web.work-forms-client-project-contact-milestone.pending-kin-project-people-add",
        "web.work-forms-client-project-contact-milestone.pending-12",
        "web.work-forms-client-project-contact-milestone.pending-13",
      ],
    }[state],
    ...(state === "saving" ? { rules: [rule("kin.work.createProject", { kind: "hang" })] } : {}),
    marker:
      state === "saving"
        ? { button: "Add project", disabled: true, inDialog: true }
        : state === "billing"
          ? { text: "Fixed price" }
          : state === "retainer"
            ? { text: "Renews on", inDialog: true }
            : state === "people"
              ? { text: "Meera Iyer" }
              : { text: "Audience", inDialog: true },
  });
}
