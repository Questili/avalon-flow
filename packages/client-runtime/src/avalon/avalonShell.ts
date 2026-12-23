import type { AvalonShell } from "@t3tools/contracts";
import { mSource, msg, type M } from "gt-i18n";

/** The company's built-in sections, in the host's fixed order. */
export type AvalonSectionId = "clients" | "deals" | "money" | "invoices" | "docs";

/** The sections a person may switch, in the order Settings › Sections lists them. */
export const AVALON_SWITCHABLE_SECTIONS = ["clients", "deals", "money", "invoices"] as const;
export type AvalonSwitchableSection = (typeof AVALON_SWITCHABLE_SECTIONS)[number];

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

/** The sections that keep this one off though its own switch is on; empty when none do. */
function avalonSectionHeldOffBy(
  shell: AvalonShell | null | undefined,
  id: AvalonSectionId,
): ReadonlyArray<AvalonSectionId> {
  return NEEDS[id].filter((need) => !avalonSectionSwitchOn(shell, need));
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

/** A client or project picker's search field, in this company's word for clients. */
export function avalonPlaceFind(noun: "client" | "project", shell: AvalonShell | null | undefined) {
  return noun === "client" ? avalonSectionNamed(shell, "Find a client") : "Find a project";
}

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

const renamedWords = new WeakMap<object, Map<string, unknown>>();

const namedDeep = (shell: AvalonShell, value: unknown): unknown => {
  if (typeof value === "string") return avalonSectionNamed(shell, value);
  if (typeof value === "function")
    return (...args: ReadonlyArray<unknown>) => namedDeep(shell, value(...args));
  if (Array.isArray(value)) return value.map((one) => namedDeep(shell, one));
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([key, one]) => [key, namedDeep(shell, one)]),
    );
  return value;
};

/**
 * One of Avalon's copy objects about Clients with every word said in this company's name for it, as
 * `avalonSectionNamed` says each. The same object while Clients keeps Avalon's name; built once per name.
 */
export function avalonSectionNamedWords<Words extends object>(
  shell: AvalonShell | null | undefined,
  words: Words,
): Words {
  if (shell == null || !avalonSectionRenamed(shell)) return words;
  const name = `${avalonSectionName(shell, "clients")}/${avalonSectionNoun(shell, "clients")}`;
  const byName = renamedWords.get(words) ?? new Map<string, unknown>();
  renamedWords.set(words, byName);
  const held = byName.get(name) ?? namedDeep(shell, words);
  byName.set(name, held);
  // namedDeep keeps the shape: each string stays a string, each function returns what it did.
  return held as Words;
}

/**
 * A client or project picker's own words, with a client picker's said in this company's name for
 * Clients: its label, what picking nothing says, and its extra row ("No client"). Records' names
 * and everything else pass through untouched.
 */
export function avalonPickerNamed<
  Picker extends {
    readonly noun: "client" | "project";
    readonly label: string;
    readonly placeholder?: string;
    readonly none?: string;
    readonly extra?: { readonly key: string; readonly title: string };
  },
>(shell: AvalonShell | null | undefined, picker: Picker): Picker {
  if (picker.noun !== "client" || !avalonSectionRenamed(shell)) return picker;
  const named = (text: string) => avalonSectionNamed(shell, text);
  return {
    ...picker,
    label: named(picker.label),
    ...(picker.placeholder === undefined ? {} : { placeholder: named(picker.placeholder) }),
    ...(picker.none === undefined ? {} : { none: named(picker.none) }),
    ...(picker.extra === undefined
      ? {}
      : { extra: { ...picker.extra, title: named(picker.extra.title) } }),
  };
}

const LIST_SECTIONS = new Map<string, AvalonSectionId>([
  ["clients", "clients"],
  ["contacts", "clients"],
  ["projects", "clients"],
  ["milestones", "clients"],
  ["deals", "deals"],
  ["expenses", "money"],
  ["receipts", "money"],
  ["dates", "money"],
  ["subscriptions", "money"],
  ["invoices", "invoices"],
  ["quotes", "invoices"],
]);

const KEY_SECTIONS = new Map<string, AvalonSectionId>([
  ["C", "clients"],
  ["CT", "clients"],
  ["P", "clients"],
  ["M", "clients"],
  ["DL", "deals"],
  ["EXP", "money"],
  ["RCT", "money"],
  ["DT", "money"],
  ["BNK", "money"],
  ["BTX", "money"],
  ["BANK", "money"],
  ["BKTX", "money"],
  ["BK9", "money"],
  ["INV", "invoices"],
  ["QT", "invoices"],
]);

type AvalonListOf = { readonly list: string; readonly bankRegister?: true | undefined };

/** Whether a list is the company's bank register: Avalon's own, or the one the host marks as it. */
export const avalonIsBankRegister = (def: AvalonListOf) =>
  def.list === "bank_transactions" || def.bankRegister === true;

/**
 * The section a built-in list or a record belongs to, as the host's section tables say; null for
 * one that belongs to none (tasks, goals, docs, a list an agent set up).
 */
export function avalonSectionOf(of: AvalonListOf | { readonly key: string }) {
  const id =
    "list" in of
      ? avalonIsBankRegister(of)
        ? "money"
        : LIST_SECTIONS.get(of.list)
      : KEY_SECTIONS.get(/^([A-Z][A-Z0-9]{0,7})-\d+$/.exec(of.key.trim().toUpperCase())?.[1] ?? "");
  return id ?? null;
}

/** A list's section, opened by a link: by its definition once the page has it, else by its id. */
export const avalonListSectionOf = (list: string, defs: ReadonlyArray<AvalonListOf>) =>
  avalonSectionOf(defs.find((def) => def.list === list) ?? { list });

/** Whether a list shows while its section is off: a list that belongs to none always does. */
export function avalonSectionListed(
  shell: AvalonShell | null | undefined,
  list: string | AvalonListOf,
) {
  const id = avalonSectionOf(typeof list === "string" ? { list } : list);
  return id === null || avalonSectionOn(shell, id);
}

/** A legacy list section's id, kept for dock tab union compatibility in `avalonJoin.ts`. */
export type AvalonListSectionId = `list:${string}`;

/**
 * A change to one section from Settings: its switch, or its name (blank for Avalon's own).
 */
export type AvalonSectionChange =
  | { readonly id: AvalonSectionId; readonly on: boolean }
  | { readonly id: "clients"; readonly name: string; readonly noun: string };

/** What `avalon.shell.set` takes for one change: every section as held, that one changed. */
export function avalonShellChanged(shell: AvalonShell, change: AvalonSectionChange) {
  const changed = (section: AvalonShell["sections"][number]) => {
    if ("on" in change) return { ...section, on: change.on };
    const { name: _name, noun: _noun, ...rest } = section;
    const name = change.name.trim();
    return name === "" ? rest : { ...rest, name, noun: change.noun.trim() };
  };
  const named = shell.sections.some((section) => section.id === change.id);
  return {
    rev: shell.rev,
    shell: {
      sections: named
        ? shell.sections.map((section) => (section.id === change.id ? changed(section) : section))
        : [...shell.sections, changed({ id: change.id, on: true })],
    },
  };
}

/**
 * Whether a list can be shown as a section, as the host decides it: a company's own list that is
 * live, not one of Avalon's own (they have their place already) and not paid over time.
 */
export function avalonListCanBeSection(def: {
  readonly list: string;
  readonly bankRegister?: true | undefined;
  readonly builtIn: boolean;
  readonly archivedAt: string | null;
  readonly payments?: true | undefined;
}): boolean {
  return (
    !def.builtIn &&
    def.archivedAt === null &&
    def.payments !== true &&
    avalonSectionOf(def) === null &&
    !KINS_OWN_LISTS.has(def.list)
  );
}

const KINS_OWN_LISTS = new Set(["work", "goals", "docs", "dates", "subscriptions", "payments"]);

/** What `avalon.shell.set` takes to switch one section: every section as held, that one changed. */
export const avalonShellSwitched = (shell: AvalonShell, id: AvalonSectionId, on: boolean) =>
  avalonShellChanged(shell, { id, on });

/** A section's switch, written once for the web and the phone. */
export interface AvalonSectionSwitchWords {
  /** The switch's own title where it sits alone on the section's page. */
  readonly title: string;
  /** What the section shows while it is on, in one short line. */
  readonly detail: string;
  readonly kept: string;
  /** Above the section's other settings while it is off. */
  readonly inactive: string;
  /** On a record of the section opened by its link while it is off. */
  readonly off: string;
  readonly offOwner: string;
  readonly offMember: string;
}

const KEPT = "Nothing is deleted, and you can turn it back on at any time.";
const IN_SECTIONS = "Settings › Spaces";

const sectionWords = (
  id: Exclude<AvalonSwitchableSection, "deals">,
  detail: string,
): AvalonSectionSwitchWords => ({
  title: AVALON_NAMES[id],
  detail,
  kept: KEPT,
  inactive: `${AVALON_NAMES[id]} is off, so these settings aren't used until you turn it back on.`,
  off: `${AVALON_NAMES[id]} is turned off for this company.`,
  offOwner: `You can turn it on in ${IN_SECTIONS}.`,
  offMember: `An owner can turn it on in ${IN_SECTIONS}.`,
});

export const AVALON_SECTION_SWITCHES: Readonly<
  Record<AvalonSwitchableSection, AvalonSectionSwitchWords>
> = {
  clients: sectionWords(
    "clients",
    msg("Turning this off hides Clients, Projects, their pickers and Prospects."),
  ),
  deals: {
    title: "Prospects",
    detail: msg(
      "Turning this off hides Prospects, the sales pipeline, and deal stages on client and project pages.",
    ),
    kept: KEPT,
    inactive: "Prospects is off, so these settings aren't used until you turn it back on.",
    off: "Prospects is turned off for this company.",
    offOwner: `You can turn it on in ${IN_SECTIONS}.`,
    offMember: `An owner can turn it on in ${IN_SECTIONS}.`,
  },
  money: sectionWords(
    "money",
    msg(
      "Turning this off hides Money, invoices and quotes. Bank alerts are still recorded, but bills are no longer read from mail.",
    ),
  ),
  invoices: sectionWords(
    "invoices",
    msg(
      "Turning this off hides invoices and quotes and pauses overdue reminders. The rest of Money keeps working.",
    ),
  ),
};

/** Settings › Spaces, written once for the web and the phone. */
export const AVALON_SECTIONS_PAGE = {
  title: "Spaces",
  intro: msg(
    "Turning a feature off hides it for everyone and pauses its follow-ups. Records stay. Chats, Files and other enabled features keep working.",
  ),
  olderHost: "This computer's Avalon Flow is too old for spaces. Update it to choose them.",
  onlyOwner: {
    title: "Spaces aren't open to you",
    detail: "An owner chooses the spaces this company uses.",
  },
  rename: {
    title: "What you call clients",
    detail: "Such as Patients or Donors. Avalon Flow uses it on every screen.",
    name: "Plural",
    namePlaceholder: "Patients",
    noun: "Singular",
    nounPlaceholder: "patient",
    save: "Save name",
    backToAvalons: "Use Avalon Flow's name",
    rename: "Rename",
    /** The phone's one row for the name, which opens the form. */
    nameRow: "Name",
    cancel: "Cancel",
    needsNoun: "Add the singular too, such as patient.",
    tooLong: "A name can be at most 40 characters.",
    oneLine: "A name is one line of plain text.",
  },
  pipelineStages: {
    title: msg("Pipeline stages"),
    detail: msg("Stages and quiet-prospect reminders"),
    openLabel: msg("Open pipeline stages"),
  },
} as const;

export function avalonSectionNamePreview(name: string, noun: string, resolve: M = mSource) {
  if (!name.trim() || avalonSectionNameProblem(name, noun) !== null) return null;
  return resolve(
    msg`New ${{ singular: noun.trim() }} · Search ${{ plural: lowerFirst(name.trim()) }}`,
  );
}

/** Why a section reads as off though its own switch is on; null when nothing holds it off. */
export function avalonSectionHeldOffLine(
  shell: AvalonShell | null | undefined,
  id: AvalonSectionId,
): string | null {
  const by = avalonSectionHeldOffBy(shell, id).map((one) => avalonSectionName(shell, one));
  if (by.length === 0 || !avalonSectionSwitchOn(shell, id)) return null;
  return by.length === 1
    ? `Off because ${by[0]} is off.`
    : `Off because ${by.slice(0, -1).join(", ")} and ${by.at(-1)} are off.`;
}

/** The problem with a name for Clients before it is sent; null when it can go. */
export function avalonSectionNameProblem(name: string, noun: string): string | null {
  const plural = name.trim();
  const one = noun.trim();
  if (/\p{Cc}/u.test(name + noun)) return AVALON_SECTIONS_PAGE.rename.oneLine;
  if (plural.length > 40 || one.length > 40) return AVALON_SECTIONS_PAGE.rename.tooLong;
  if (plural !== "" && one === "") return AVALON_SECTIONS_PAGE.rename.needsNoun;
  return null;
}

/**
 * What an off section's place or record says, opened by its link: that it is off, and where to
 * turn it on (an owner) or who can (anyone else). Null while it is on.
 */
export function avalonSectionOffNotice(
  shell: AvalonShell | null | undefined,
  id: AvalonSectionId,
  ownerLevel: boolean,
): { readonly title: string; readonly detail: string } | null {
  if (id === "docs" || avalonSectionOn(shell, id)) return null;
  // A section held off by another is turned on where that one is.
  const by = avalonSectionSwitchOn(shell, id) ? (avalonSectionHeldOffBy(shell, id)[0] ?? id) : id;
  const words = AVALON_SECTION_SWITCHES[by === "docs" ? id : by];
  return {
    title: avalonSectionNamed(shell, words.off),
    detail: ownerLevel ? words.offOwner : words.offMember,
  };
}

/** The quiet line on a record of an off section, opened by its link; null while it is on. */
export function avalonSectionOffLine(
  shell: AvalonShell | null | undefined,
  id: AvalonSectionId,
  ownerLevel: boolean,
): string | null {
  const notice = avalonSectionOffNotice(shell, id, ownerLevel);
  return notice === null ? null : `${notice.title} ${notice.detail}`;
}
