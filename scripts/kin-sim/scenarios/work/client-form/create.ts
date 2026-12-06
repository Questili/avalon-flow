import { fixture, rule, type Fixture } from "../read-states.ts";
import { clients } from "../surfaces.ts";

const problem = "There's already a client called Lumen Grove Clinics.";

export function newClient(state: "saving" | "refused" | "extra-contact") {
  const steps: NonNullable<Fixture["steps"]>[number][] = [
    { do: "tap", target: "role:button:Add" },
    { do: "tap", target: "role:menuitem:New client" },
  ];
  if (state === "extra-contact")
    steps.push(
      { do: "type", target: "role:textbox:Email", value: "intake@ambermill.example" },
      { do: "tap", target: "role:button:Add another email" },
      { do: "scroll", target: "role:textbox:Email 2" },
    );
  else
    steps.push(
      {
        do: "type",
        target: "role:textbox:Client name",
        value: state === "refused" ? "Lumen Grove Clinics" : "Mossbank Community Health",
      },
      {
        do: "tap",
        target: 'css:[role="dialog"] button:has-text("More details")',
      },
      { do: "tap", target: "role:button:Add client" },
      { do: "scroll", target: state === "refused" ? problem : "Visible to the team" },
    );
  return fixture({
    id: `work.client-form.${state}`,
    title: `New client: ${state}`,
    as: "owner",
    open: { ...clients.open, phone: `${clients.open.phone} (Clients → Add client)` },
    steps,
    covers: {
      saving: [
        "web.work-forms-client-project-contact-milestone.pending-3",
        "web.work-forms-client-project-contact-milestone.pending-4",
      ],
      refused: [
        "web.work-shared-parts-notices-load-failed.failed-problem-kind-duplicate-onopenexisting-undefined",
      ],
      "extra-contact": [
        "web.work-forms-client-project-contact-milestone.variant-kincontactdetailcanadd-values",
      ],
    }[state],
    ...(state === "extra-contact"
      ? {}
      : {
          rules: [
            rule(
              "kin.work.createParty",
              state === "saving"
                ? { kind: "hang" }
                : {
                    kind: "fail",
                    error: {
                      _tag: "KinChatError",
                      reason: "conflict",
                      message: "A client already has that name: C-1.",
                    },
                  },
            ),
          ],
        }),
    marker:
      state === "saving"
        ? { button: "Add client", disabled: true }
        : state === "refused"
          ? { text: problem, inDialog: true }
          : { button: "Remove this email: Email 2", inDialog: true },
  });
}
