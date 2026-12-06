import { fixture, type Fixture } from "../read-states.ts";
import { object, shapedAnswer } from "../shaped-answers.ts";
import { clientPage } from "../surfaces.ts";

const key = "C-1";
const first = "Mina Haddad";

export function clientContacts(mode: "one" | "huge" | "closed" | "unlinked") {
  const total = mode === "huge" ? 120 : 1;
  const label = (position: number) => (position === 1 ? first : `Front desk ${position}`);
  const role = "Intake coordinator";
  const noPhone = "Ask reception for the extension";
  const contactText = `${label(total)} · ${role}`;
  const marker =
    mode === "closed"
      ? `${contactText} · No longer a contact`
      : mode === "unlinked"
        ? noPhone
        : contactText;
  const steps: NonNullable<Fixture["steps"]>[number][] = [{ do: "tap", target: "Contacts" }];
  if (mode === "huge") steps.push({ do: "tap", target: "role:button:All 120 contacts" });
  steps.push({ do: "scroll", target: marker });
  return fixture({
    id: `work.client-page.contacts-${mode}`,
    title: `Client contacts: ${mode}`,
    as: "owner",
    open: { ...clientPage.open, phone: `${clientPage.open.phone} (Contacts)` },
    covers: {
      one: ["web.clients.empty-view-contacts-length-0.one"],
      huge: ["web.clients.empty-view-contacts-length-0.huge"],
      closed: ["web.clients.variant-contact-closed"],
      unlinked: ["web.clients.loading-value-href-null"],
    }[mode],
    setup: shapedAnswer("owner", clientPage.method, { key }, { key }, (page) => {
      const party = object(page.party);
      const contacts = Array.from({ length: total }, (_, i) => ({
        recordId: `rec_sim_contact_${i + 1}`,
        key: `CT-${i + 801}`,
        party: { key, recordId: party.recordId, title: party.name },
        name: label(i + 1),
        role,
        email: null,
        phone: null,
        emails: [`desk-${i + 1}@ambermill.example`],
        phones: mode === "unlinked" ? [noPhone] : [],
        notes: "",
        active: mode !== "closed",
        sensitive: false,
        sensitiveFields: ["email", "phone"],
        rev: 1,
        updatedAt: "2026-12-06T09:00:00.000Z",
      }));
      return { ...page, contacts, contactsTotal: total };
    }),
    steps,
    marker: { text: marker, inDialog: true },
  });
}
