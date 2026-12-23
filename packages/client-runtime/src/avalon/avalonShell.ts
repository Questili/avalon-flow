import type { AvalonShell } from "@t3tools/contracts";

/** The company's built-in sections, in the host's fixed order. */
export type AvalonSectionId = "clients" | "deals" | "money" | "invoices" | "docs";

/** What each section needs on to be on, as the host's `sectionOn` decides it. */
const NEEDS: Readonly<Record<AvalonSectionId, ReadonlyArray<AvalonSectionId>>> = {
  clients: [],
  deals: ["clients"],
  money: [],
  invoices: ["money"],
  docs: [],
};

const AVALON_NAMES: Readonly<Record<AvalonSectionId, string>> = {
  clients: "Clients",
  deals: "Prospects",
  money: "Money",
  invoices: "Invoices and quotes",
  docs: "Files",
};

const held = (shell: AvalonShell | null | undefined, id: AvalonSectionId) =>
  shell?.sections.find((section) => section.id === id);

/** The section's own switch as stored, whatever the sections it needs say. */
export function avalonSectionSwitchOn(
  shell: AvalonShell | null | undefined,
  id: AvalonSectionId,
): boolean {
  return held(shell, id)?.on ?? true;
}

/**
 * Whether a section is on, from `avalon.access.me`'s `shell`: the one rule every screen asks. A host
 * older than the shell (none sent), one not answered yet, and a section it doesn't name are all on.
 * Prospects needs Clients, and Invoices and quotes needs Money, as the host decides.
 */
export function avalonSectionOn(
  shell: AvalonShell | null | undefined,
  id: AvalonSectionId,
): boolean {
  return (
    avalonSectionSwitchOn(shell, id) &&
    NEEDS[id].every((need) => avalonSectionSwitchOn(shell, need))
  );
}

/** The section's name as this company says it: "Patients" for a renamed Clients. */
export function avalonSectionName(
  shell: AvalonShell | null | undefined,
  id: AvalonSectionId,
): string {
  return (id === "clients" ? held(shell, id)?.name : undefined) ?? AVALON_NAMES[id];
}

/** One of the section's records in a sentence: "client", or "patient" once renamed. */
export function avalonSectionNoun(shell: AvalonShell | null | undefined, id: "clients"): string {
  const section = held(shell, id);
  return section?.noun ?? (section?.name === undefined ? "client" : lowerFirst(section.name));
}

/** Whether the company calls Clients something of its own. */
export const avalonSectionRenamed = (shell: AvalonShell | null | undefined): boolean =>
  held(shell, "clients")?.name !== undefined;

const upperFirst = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
// An acronym ("NGOs") keeps its capitals inside a sentence.
const lowerFirst = (word: string) =>
  /^\p{Lu}\p{Lu}/u.test(word) ? word : word.charAt(0).toLowerCase() + word.slice(1);

/** Avalon's words that need one client, as said when a renamed Clients has no singular stored. */
const NO_SINGULAR: Readonly<Record<string, string>> = {
  Client: "From Clients",
  "Pick a client": "Pick who it is for",
  "Bill a client instead": "Pick from Clients instead",
  "Use a client instead": "Pick from Clients instead",
  "No client": "None",
  "Any client": "Any",
  "Add the client in Clients first.": "Add them in Clients first.",
  "Private, because its client or project is. Only owners see this.":
    "Private, because where it is filed is. Only owners see this.",
  "Client names and contacts. Never terms or what they owe.":
    "Names and contacts in Clients. Never terms or what they owe.",
  "Your client's copy still says": "Their copy still says",
  "A receipt is the note you give a client for money received. None yet.":
    "A receipt is the note you give for money received. None yet.",
  "This client has no open invoice to set it against.": "No open invoice to set it against.",
  "Taken off its client.": "Taken out of Clients.",
  "Avalon Flow doesn't message your client. Forward the link yourself.":
    "Avalon Flow doesn't message them. Forward the link yourself.",
  "Your company's accounts and each client's, through one posting service. Your agents draft the week's posts; nothing goes out until you confirm.":
    "Your company's accounts and those of your clients, through one posting service. Your agents draft the week's posts; nothing goes out until you confirm.",
  "Add the client in Avalon Flow first; each client's accounts connect on their own.":
    "Add them in Clients first; each one's accounts connect on their own.",
  "Make a preview to send the client": "Make a preview to send them",
  "Add the tag to contacts on their client's page to put them on it.":
    "Add the tag to contacts on their page in Clients to put them on it.",
  'Choose this campaign in "Came from" on a prospect or client.':
    'Choose this campaign in "Came from" on a prospect, or on one in Clients.',
  "Prospect, Lead → prospect; anything else → client":
    "Prospect, Lead → prospect; anything else → Clients",
  "Client name": "Name in Clients",
  "Prospect or client": "Prospect, or in Clients",
  "Find a client": "Find in Clients",
};

/**
 * Avalon's own words about the Clients section, said with this company's name for it: "Search
 * clients" reads "Search patients". Only for text that names the section, never a person's or an
 * agent's words, and never "client" in another sense (an email client).
 */
export function avalonSectionNamed(shell: AvalonShell | null | undefined, text: string): string {
  if (!avalonSectionRenamed(shell)) return text;
  const plural = avalonSectionName(shell, "clients");
  const one = avalonSectionNoun(shell, "clients");
  // A singular is never made from the plural: with none stored, these say it without one.
  const said = held(shell, "clients")?.noun === undefined ? (NO_SINGULAR[text] ?? text) : text;
  return said.replace(/\b(Clients|clients|Client|client)\b/g, (word) =>
    word === "Clients"
      ? upperFirst(plural)
      : word === "clients"
        ? lowerFirst(plural)
        : word === "Client"
          ? upperFirst(one)
          : lowerFirst(one),
  );
}
