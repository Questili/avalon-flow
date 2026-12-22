import { mSource, msg, type M } from "gt-i18n";
import {
  AVALON_CAMPAIGN_SOURCE,
  AVALON_CONTACT_DETAILS_MAX,
  AVALON_CONTACT_EMAIL_ERROR,
  avalonEmailOk,
  AVALON_DEFAULT_HOME_CURRENCY,
  AVALON_GST_STATES,
  AVALON_GSTIN_PATTERN,
  AvalonBillableHours,
  AvalonRecordKey,
  AvalonRepoName,
  avalonRealDay,
  type AvalonContact,
  type AvalonContactCreateInput,
  type AvalonContactUpdateInput,
  type AvalonPartyCreateInput,
  type AvalonPartyDetail,
  type AvalonPartyUpdateInput,
  type AvalonProjectCreateInput,
  type AvalonProjectDetail,
  type AvalonProjectBilling,
  type AvalonProjectUpdateInput,
  type AvalonShell,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";

import { squashAtomCommandFailure, type AtomCommandResult } from "../state/runtime.ts";
import { avalonFailureText } from "./avalonAnswers.ts";
import { AVALON_BILL_TO } from "./avalonBillTo.ts";
import type { AvalonLink } from "./avalonHost.ts";
import { avalonSectionNamed } from "./avalonShell.ts";
import {
  isAvalonAuthorizationError,
  isAvalonChatError,
  avalonWorkFailuresOf,
  avalonWorkRefused,
  type AvalonWorkRef,
} from "./avalonWork.ts";
import { avalonMoneyDraft, avalonParseMoney } from "./avalonLists.ts";
import { avalonNoticeDays } from "./avalonPromises.ts";
import { avalonContactPhoneOk, AVALON_PROJECTS } from "./avalonWorkClients.ts";
import { AVALON_WORK_OFFLINE_CHANGE } from "./avalonWorkChanges.ts";
import type { AvalonWorkLive } from "./avalonWorkStream.ts";

const NAME_MAX = 200;
const SHORT_MAX = 200;
const NOTES_MAX = 4_000;
const ADDRESS_MAX = 500;
const PLACE_MAX = 60;
const TAX_NUMBER_MAX = 100;
export const AVALON_WORK_FORM_LIMITS = { name: NAME_MAX, short: SHORT_MAX, notes: NOTES_MAX };

export const AVALON_WORK_FORM_COPY = {
  save: "Save",
  cancel: "Cancel",
  openExisting: "Open it",
  party: {
    newTitle: "New client",
    editTitle: "Edit client",
    add: "Add client",
    name: "Client name",
    nickname: msg("Nickname (optional)"),
    nicknameExample: msg("For example, Willow Pune"),
    kind: "Type",
    kindProspect: "Prospect",
    kindClient: "Client",
    kindVendor: "Vendor",
    prospectTitle: "New prospect",
    source: "Came from",
    sourcePlaceholder: "Where you met them, or who sent them",
    tags: "Tags",
    tagsPlaceholder: "Words to find them by, separated by commas",
    memberHint: "Terms, tax details and who sees it stay with owners.",
    terms: "Terms",
    termsPlaceholder: "How and when they pay",
    termsHint: "Always private. Only you see the terms.",
    address: "Billing address",
    addressPlaceholder: "Street, city and postal code",
    addressHint: "Printed on their invoices.",
    gstin: "GSTIN",
    gstinHint: "Leave empty if they aren't registered for GST.",
    taxNumber: AVALON_BILL_TO.taxNumber,
    taxNumberHint: "Printed on invoices when the client accounts for the tax.",
    accountsForTax: "Accounts for the tax themselves",
    accountsForTaxHint: "Invoices to this client carry no tax and print the client's tax number.",
    accountsForTaxNeedsNumber:
      "Add the client's tax number: invoices that leave the tax to the client print it.",
    place: "State",
    placeNone: "Not set",
    placeAbroad: "Outside India",
    placeHint:
      "Where the supply goes. Invoices charge CGST and SGST in your own state, IGST in another.",
    country: "Country",
    notes: "Notes",
    notesPlaceholder: "Anything worth remembering about them",
    contact: "Main contact",
    contactName: "Person's name",
    /** New client: everything past the name, type and main contact, behind one row. */
    moreDetails: "More details",
    moreDetailsSummary: "Came from, tags, terms, address, tax",
    /** A teammate's fold: the owner level's terms, address and tax aren't in it. */
    moreDetailsTeammate: "Came from, tags and notes",
    contactHint: "Optional. You can add more people on its page later.",
    contactNameMissing: "Add the person's name, or leave the contact empty.",
  },
  contact: {
    newTitle: "New contact",
    editTitle: "Edit contact",
    add: "Add contact",
    name: "Name",
    role: "Role",
    email: "Email",
    phone: "Phone",
    addEmail: "Add another email",
    /** Said after the email refusal when the typed text looks like two addresses in one field. */
    secondEmail: "For a second email, use Add another email.",
    addPhone: "Add another phone",
    removeEmail: "Remove this email",
    removePhone: "Remove this phone",
    /** Who sees a contact's emails and phone numbers, said once wherever they are typed or shown. */
    detailsHint:
      "Only owners and teammates with Clients access see emails and phone numbers. Others see names.",
    notes: "Notes",
    notesPlaceholder: "Anything worth remembering about them",
    billing: msg("Gets the invoices"),
    billingNote: msg(
      "Invoices and receipts for this client go to them. Turning this on for someone else moves it.",
    ),
    remove: "No longer a contact",
    restore: "Make a contact again",
  },
  project: {
    newTitle: "New project",
    editTitle: "Edit project",
    add: "Add project",
    name: "Name",
    party: "Client",
    noClient: "No client",
    target: "Target date",
    repos: "Repos",
    reposPlaceholder: "owner/name, one per line",
    billing: "Billing",
    noBilling: "Not set",
    value: "Value",
    valuePlaceholder: "Amount, and its currency if it isn't yours",
    startsOn: "Starts",
    renewsOn: "Renews on",
    notes: "Notes",
    notesPlaceholder: "What done looks like",
  },
};

// What the owner types

export type AvalonClientDraftKind = "prospect" | "client" | "vendor";

/**
 * The kinds a client form offers: no Prospect where the reader has none (`useAvalonProspectsShown`),
 * unless this one is a prospect; a single kind left is no choice.
 */
export function avalonClientKindsShown(
  kinds: ReadonlyArray<AvalonClientDraftKind>,
  prospects: boolean,
  current: AvalonClientDraftKind,
): ReadonlyArray<AvalonClientDraftKind> {
  const shown =
    prospects || current === "prospect" ? kinds : kinds.filter((one) => one !== "prospect");
  return shown.length > 1 ? shown : [];
}

export interface AvalonClientDraft {
  readonly name: string;
  readonly nickname: string;
  readonly distinctFrom: AvalonRecordKey | null;
  readonly kind: AvalonClientDraftKind;
  readonly source: string;
  /** As typed: words separated by commas. */
  readonly tags: string;
  readonly terms: string;
  readonly address: string;
  readonly gstin: string;
  readonly accountsForTax: boolean;
  /** A state's name from `AVALON_GST_STATES`, a country when `abroad`, or empty. */
  readonly placeOfSupply: string;
  readonly abroad: boolean;
  readonly notes: string;
  readonly private: boolean;
  /** Its first contact, on a new one only; all empty for none. */
  readonly contactName: string;
  readonly contactRole: string;
  /** Every one typed, main first; always at least one field. */
  readonly contactEmails: ReadonlyArray<string>;
  readonly contactPhones: ReadonlyArray<string>;
}

/** The states a client may be in, by name. */
export const AVALON_GST_STATE_NAMES = Object.values(AVALON_GST_STATES).sort((a, b) =>
  a.localeCompare(b),
);
const letters = (text: string) => text.toLowerCase().replace(/[^a-z]/g, "");
/** A stored place as a state's name: by name, or by its code as the server reads one. */
function avalonGstStateName(place: string): string | null {
  const code = /^\s*(\d{2})\b/.exec(place)?.[1];
  if (code !== undefined && AVALON_GST_STATES[code] !== undefined) return AVALON_GST_STATES[code];
  const wanted = letters(place);
  if (wanted === "") return null;
  return AVALON_GST_STATE_NAMES.find((name) => letters(name) === wanted) ?? null;
}
const gstinOf = (text: string) => text.replace(/\s+/g, "").toUpperCase();

/** A GSTIN as typed, with its spaces out and in capitals; null when it isn't one. */
export const avalonGstinTyped = (text: string) => {
  const value = gstinOf(text);
  return AVALON_GSTIN_PATTERN.test(value) ? value : null;
};
export const AVALON_GSTIN_WRONG =
  "That GSTIN isn't right: it has 15 letters and digits, like 27ABCDE1234F1Z5.";
/** The state a GSTIN is registered in, from its first two digits; null for one that isn't valid. */
function avalonGstinState(gstin: string): string | null {
  const value = gstinOf(gstin);
  return AVALON_GSTIN_PATTERN.test(value) ? (AVALON_GST_STATES[value.slice(0, 2)] ?? null) : null;
}

/**
 * Whether a client form asks for a GSTIN and a State: only for a company in India, and for one on
 * a host too old to say where it is.
 */
export const avalonIndiaFields = (country: string | null | undefined) =>
  country === undefined || country === "IN";

export const avalonClientDraftOf = (
  party?: Pick<
    AvalonPartyDetail,
    | "name"
    | "nickname"
    | "kind"
    | "prospect"
    | "source"
    | "campaign"
    | "tags"
    | "terms"
    | "address"
    | "gstin"
    | "accountsForTax"
    | "placeOfSupply"
    | "notes"
    | "sensitive"
  >,
  /** A new one starts as this; a new client from a teammate is always a prospect. */
  start: AvalonClientDraftKind = "client",
): AvalonClientDraft => {
  const place = party?.placeOfSupply?.trim() ?? "";
  const state = avalonGstStateName(place);
  return {
    name: party?.name ?? "",
    nickname: party?.nickname ?? "",
    distinctFrom: null,
    kind:
      party === undefined
        ? start
        : party.kind === "vendor"
          ? "vendor"
          : party.prospect === true
            ? "prospect"
            : "client",
    // A campaign is stored by its key; the field shows its name (`avalonCameFromLabel`).
    source:
      party?.campaign === undefined
        ? (party?.source ?? "")
        : `${AVALON_CAMPAIGN_SOURCE}${party.campaign.key}`,
    tags: (party?.tags ?? []).join(", "),
    terms: party?.terms ?? "",
    address: party?.address ?? "",
    gstin: party?.gstin ?? "",
    accountsForTax: party?.accountsForTax === true,
    placeOfSupply: state ?? place,
    abroad: place !== "" && state === null,
    notes: party?.notes ?? "",
    private: party?.sensitive ?? false,
    contactName: "",
    contactRole: "",
    contactEmails: [""],
    contactPhones: [""],
  };
};

/** A GSTIN typed in: the state it names fills in an empty one. */
export function avalonClientDraftWithGstin(
  draft: AvalonClientDraft,
  gstin: string,
): AvalonClientDraft {
  const state = avalonGstinState(gstin);
  return state !== null && !draft.abroad && draft.placeOfSupply === ""
    ? { ...draft, gstin, placeOfSupply: state }
    : { ...draft, gstin };
}

/** What a GSTIN and the state chosen beside it say together, when they disagree. */
export function avalonClientGstinNote(draft: AvalonClientDraft): string | null {
  const state = avalonGstinState(draft.gstin);
  if (state === null) return null;
  if (draft.abroad)
    return `This GSTIN is registered in ${state}, so its invoices are taxed as supplies to ${state}, not as exports.`;
  if (draft.placeOfSupply !== "" && draft.placeOfSupply !== state)
    return `This GSTIN is registered in ${state}, not ${draft.placeOfSupply}. Its invoices use the GSTIN's state, ${state}.`;
  return null;
}

const tooLong = (text: string, max: number, what: string) =>
  text.trim().length > max ? `Keep ${what} under ${max} characters.` : null;

const SOURCE_MAX = 120;
const TAG_MAX = 60;
const TAGS_MAX = 20;

/** The tags typed, each once, in the order typed. */
const avalonClientTags = (text: string): ReadonlyArray<string> => [
  ...new Set(
    text
      .split(",")
      .map((tag) => tag.trim())
      .filter((tag) => tag !== ""),
  ),
];

const tagsCheck = (text: string): string | null => {
  const tags = avalonClientTags(text);
  if (tags.length > TAGS_MAX) return `Keep it to ${TAGS_MAX} tags.`;
  return tags.some((tag) => tag.length > TAG_MAX)
    ? `Keep each tag under ${TAG_MAX} characters.`
    : null;
};

const firstContactOf = (draft: AvalonClientDraft): AvalonContactDraft | null => {
  const contact = {
    name: draft.contactName,
    role: draft.contactRole,
    emails: draft.contactEmails,
    phones: draft.contactPhones,
    notes: "",
  };
  return [contact.name, contact.role, ...contact.emails, ...contact.phones].some(
    (typed) => typed.trim() !== "",
  )
    ? contact
    : null;
};
const firstContactCheck = (draft: AvalonClientDraft): string | null => {
  const contact = firstContactOf(draft);
  if (contact === null) return null;
  return contact.name.trim() === ""
    ? AVALON_WORK_FORM_COPY.party.contactNameMissing
    : avalonContactDraftCheck(contact);
};

export const avalonClientDraftCheck = (
  draft: AvalonClientDraft,
  options?: { readonly india?: boolean; readonly shell?: AvalonShell | null | undefined },
): string | null => {
  const india = options?.india !== false;
  return draft.name.trim() === ""
    ? "Give them a name."
    : (tooLong(draft.name, NAME_MAX, "the name") ??
        tooLong(draft.nickname, NAME_MAX, "the nickname") ??
        tooLong(draft.source, SOURCE_MAX, "where they came from") ??
        tagsCheck(draft.tags) ??
        tooLong(draft.terms, NOTES_MAX, "the terms") ??
        tooLong(draft.address, ADDRESS_MAX, "the address") ??
        (india
          ? draft.gstin.trim() !== "" && avalonGstinTyped(draft.gstin) === null
            ? AVALON_GSTIN_WRONG
            : null
          : tooLong(draft.gstin, TAX_NUMBER_MAX, "the tax number")) ??
        (draft.accountsForTax && draft.gstin.trim() === ""
          ? avalonSectionNamed(
              options?.shell,
              AVALON_WORK_FORM_COPY.party.accountsForTaxNeedsNumber,
            )
          : null) ??
        tooLong(draft.placeOfSupply, PLACE_MAX, "the country") ??
        tooLong(draft.notes, NOTES_MAX, "the notes") ??
        firstContactCheck(draft));
};

export const avalonClientCreateInput = (
  draft: AvalonClientDraft,
  options?: { readonly india?: boolean },
): Omit<AvalonPartyCreateInput, "orgId" | "clientRequestId"> => {
  const contact = firstContactOf(draft);
  return {
    ...avalonPartyInput(draft, options?.india !== false),
    ...(contact === null ? {} : { contact: avalonContactCreateInput(contact) }),
  };
};
const avalonPartyInput = (draft: AvalonClientDraft, india: boolean) => ({
  name: draft.name.trim(),
  ...(draft.nickname.trim() === "" ? {} : { nickname: draft.nickname.trim() }),
  ...(draft.distinctFrom === null ? {} : { distinctFrom: draft.distinctFrom }),
  ...(draft.kind === "vendor" ? { kind: "vendor" as const } : {}),
  ...(draft.kind === "prospect" ? { prospect: true } : {}),
  ...(draft.source.trim() === "" ? {} : { source: draft.source.trim() }),
  ...(avalonClientTags(draft.tags).length === 0 ? {} : { tags: avalonClientTags(draft.tags) }),
  ...(draft.terms.trim() === "" ? {} : { terms: draft.terms.trim() }),
  ...(draft.address.trim() === "" ? {} : { address: draft.address.trim() }),
  ...(draft.gstin.trim() === ""
    ? {}
    : india
      ? { gstin: gstinOf(draft.gstin) }
      : { taxNumber: draft.gstin.trim() }),
  ...(draft.accountsForTax ? { accountsForTax: true } : {}),
  ...(draft.placeOfSupply.trim() === "" ? {} : { placeOfSupply: draft.placeOfSupply.trim() }),
  ...(draft.notes.trim() === "" ? {} : { notes: draft.notes.trim() }),
  ...(draft.private ? { sensitive: true } : {}),
});

type Changed<D> = { readonly [K in keyof D]?: D[K] };

const KIND_INPUT: Record<
  AvalonClientDraftKind,
  Pick<AvalonPartyUpdateInput, "kind" | "prospect">
> = {
  vendor: { kind: "vendor" },
  client: { kind: "client", prospect: false },
  prospect: { kind: "client", prospect: true },
};

export const avalonClientUpdateInput = (
  changed: Changed<AvalonClientDraft>,
  options?: { readonly india?: boolean },
): Omit<AvalonPartyUpdateInput, "orgId" | "key" | "rev"> => {
  const india = options?.india !== false;
  return {
    ...(changed.name === undefined ? {} : { name: changed.name.trim() }),
    ...(changed.nickname === undefined ? {} : { nickname: changed.nickname.trim() || null }),
    ...(changed.distinctFrom == null ? {} : { distinctFrom: changed.distinctFrom }),
    ...(changed.kind === undefined ? {} : KIND_INPUT[changed.kind]),
    ...(changed.source === undefined ? {} : { source: changed.source.trim() || null }),
    ...(changed.tags === undefined ? {} : { tags: avalonClientTags(changed.tags) }),
    ...(changed.terms === undefined ? {} : { terms: changed.terms.trim() || null }),
    ...(changed.address === undefined ? {} : { address: changed.address.trim() || null }),
    ...(changed.gstin === undefined
      ? {}
      : india
        ? { gstin: gstinOf(changed.gstin) || null }
        : { taxNumber: changed.gstin.trim() || null }),
    ...(changed.accountsForTax === undefined ? {} : { accountsForTax: changed.accountsForTax }),
    ...(changed.placeOfSupply === undefined
      ? {}
      : { placeOfSupply: changed.placeOfSupply.trim() || null }),
    ...(changed.notes === undefined ? {} : { notes: changed.notes.trim() }),
    ...(changed.private === undefined ? {} : { sensitive: changed.private }),
  };
};

export interface AvalonContactDraft {
  readonly name: string;
  readonly role: string;
  /** Every one typed, main first; always at least one field. */
  readonly emails: ReadonlyArray<string>;
  readonly phones: ReadonlyArray<string>;
  readonly notes: string;
  /** Absent on a client's first contact, which takes none. */
  readonly tags?: ReadonlyArray<string>;
  /** Gets the client's invoices, in place of any other contact; absent on a first contact. */
  readonly billing?: boolean;
}

/** Every one a contact has, main first, from a host that sends the list or only the main one. */
const detailsOf = (all: ReadonlyArray<string> | undefined, one: string | null | undefined) =>
  all !== undefined && all.length > 0 ? all : one == null ? [""] : [one];

export const avalonContactDraftOf = (contact?: AvalonContact): AvalonContactDraft => ({
  name: contact?.name ?? "",
  role: contact?.role ?? "",
  emails: detailsOf(contact?.emails, contact?.email),
  phones: detailsOf(contact?.phones, contact?.phone),
  notes: contact?.notes ?? "",
  tags: contact?.tags ?? [],
  billing: contact?.billing === true,
});

/** One more empty field below the last, up to what a contact takes. */
export const avalonContactDetailAdd = (list: ReadonlyArray<string>): ReadonlyArray<string> =>
  list.length >= AVALON_CONTACT_DETAILS_MAX ? list : [...list, ""];
export const avalonContactDetailCanAdd = (list: ReadonlyArray<string>) =>
  list.length < AVALON_CONTACT_DETAILS_MAX;
/** Takes one off; the first field stays, emptied, so the next one typed becomes main. */
export const avalonContactDetailRemove = (
  list: ReadonlyArray<string>,
  at: number,
): ReadonlyArray<string> => (list.length <= 1 ? [""] : list.filter((_, index) => index !== at));
export const avalonContactDetailSet = (
  list: ReadonlyArray<string>,
  at: number,
  text: string,
): ReadonlyArray<string> => list.map((one, index) => (index === at ? text : one));

/** What is saved: trimmed, blanks and repeats dropped (emails in any case), in the order typed. */
const kept = (list: ReadonlyArray<string>, same: (text: string) => string) => {
  const seen = new Set<string>();
  return list.flatMap((typed) => {
    const text = typed.trim();
    if (text === "" || seen.has(same(text))) return [];
    seen.add(same(text));
    return [text];
  });
};
const keptEmails = (list: ReadonlyArray<string>) => kept(list, (text) => text.toLowerCase());
const keptPhones = (list: ReadonlyArray<string>) => kept(list, (text) => text);

const PHONE_ERROR = "Enter a phone number with digits in it.";
/** The contact field a form's problem is about, to say it there; null for any other. */
export const avalonContactProblemField = (
  problem: AvalonWorkFormProblem | null,
): "email" | "phone" | null =>
  problem?.text.startsWith(AVALON_CONTACT_EMAIL_ERROR)
    ? "email"
    : problem?.text === PHONE_ERROR
      ? "phone"
      : null;
/** Whether one typed email or phone is what that problem is about. */
export const avalonContactDetailWrong = (kind: "email" | "phone", typed: string) => {
  const text = typed.trim();
  return text !== "" && !(kind === "email" ? avalonEmailOk(text) : avalonContactPhoneOk(text));
};

/** Emails and phones are checked only when retyped, so an old entry never blocks other edits. */
export const avalonContactDraftCheck = (
  draft: AvalonContactDraft,
  saved?: AvalonContactDraft,
): string | null => {
  if (draft.name.trim() === "") return "Give them a name.";
  const savedEmails = new Set((saved?.emails ?? []).map((one) => one.trim().toLowerCase()));
  const refused = keptEmails(draft.emails).find(
    (one) => !savedEmails.has(one.toLowerCase()) && !avalonEmailOk(one),
  );
  if (refused !== undefined)
    return /[,;]/.test(refused) && avalonContactDetailCanAdd(draft.emails)
      ? `${AVALON_CONTACT_EMAIL_ERROR} ${AVALON_WORK_FORM_COPY.contact.secondEmail}`
      : AVALON_CONTACT_EMAIL_ERROR;
  const savedPhones = new Set((saved?.phones ?? []).map((one) => one.trim()));
  if (keptPhones(draft.phones).some((one) => !savedPhones.has(one) && !avalonContactPhoneOk(one)))
    return PHONE_ERROR;
  return (
    tooLong(draft.name, NAME_MAX, "the name") ??
    tooLong(draft.role, SHORT_MAX, "the role") ??
    draft.emails.reduce<string | null>(
      (problem, one) => problem ?? tooLong(one, SHORT_MAX, "the email"),
      null,
    ) ??
    draft.phones.reduce<string | null>(
      (problem, one) => problem ?? tooLong(one, SHORT_MAX, "the phone number"),
      null,
    ) ??
    tooLong(draft.notes, NOTES_MAX, "the notes")
  );
};

/** The main one as before, all an older host reads, and the whole list beside several. */
const newDetails = (emails: ReadonlyArray<string>, phones: ReadonlyArray<string>) => {
  const allEmails = keptEmails(emails);
  const allPhones = keptPhones(phones);
  return {
    ...(allEmails[0] === undefined ? {} : { email: allEmails[0] }),
    ...(allEmails.length > 1 ? { emails: allEmails } : {}),
    ...(allPhones[0] === undefined ? {} : { phone: allPhones[0] }),
    ...(allPhones.length > 1 ? { phones: allPhones } : {}),
  };
};
/** An edit sends the whole list, so taking one off is never read as keeping the rest. */
const changedDetails = (
  emails: ReadonlyArray<string> | undefined,
  phones: ReadonlyArray<string> | undefined,
) => {
  const allEmails = emails === undefined ? undefined : keptEmails(emails);
  const allPhones = phones === undefined ? undefined : keptPhones(phones);
  return {
    ...(allEmails === undefined ? {} : { email: allEmails[0] ?? null, emails: allEmails }),
    ...(allPhones === undefined ? {} : { phone: allPhones[0] ?? null, phones: allPhones }),
  };
};

export const avalonContactCreateInput = (
  draft: AvalonContactDraft,
): Omit<AvalonContactCreateInput, "orgId" | "party" | "clientRequestId"> => ({
  name: draft.name.trim(),
  ...(draft.role.trim() === "" ? {} : { role: draft.role.trim() }),
  ...newDetails(draft.emails, draft.phones),
  ...(draft.tags === undefined || draft.tags.length === 0 ? {} : { tags: draft.tags }),
  ...(draft.billing === true ? { billing: true } : {}),
  ...(draft.notes.trim() === "" ? {} : { notes: draft.notes.trim() }),
});

export const avalonContactUpdateInput = (
  changed: Changed<AvalonContactDraft>,
): Omit<AvalonContactUpdateInput, "orgId" | "key" | "rev"> => ({
  ...(changed.name === undefined ? {} : { name: changed.name.trim() }),
  ...(changed.role === undefined ? {} : { role: changed.role.trim() || null }),
  ...changedDetails(changed.emails, changed.phones),
  ...(changed.tags === undefined ? {} : { tags: changed.tags }),
  ...(changed.billing === undefined ? {} : { billing: changed.billing }),
  ...(changed.notes === undefined ? {} : { notes: changed.notes.trim() }),
});

export interface AvalonProjectDraft {
  readonly name: string;
  readonly party: AvalonWorkRef | null;
  /** A calendar day, `YYYY-MM-DD`; null for no target. */
  readonly target: string | null;
  /** `owner/name`, one per line. */
  readonly repos: string;
  readonly notes: string;
  readonly private: boolean;
  readonly billing: AvalonProjectBilling | null;
  readonly billableHours: string;
  readonly hourlyRate: string;
  readonly hourlyCap: string;
  readonly agreedTotal: string;
  /** As typed: "600000", "$12,000"; empty for none. */
  readonly value: string;
  /** What a value that names no currency is in: the company's home currency. */
  readonly currency: string;
  readonly startsOn: string | null;
  readonly renewsOn: string | null;
  /** Days of notice before it renews, as typed; empty for none (`avalonNoticeDays`). */
  readonly noticeDays: string;
  readonly campaign: boolean;
  /** A campaign's audience tag; empty for none. */
  readonly audience: string;
}

export const AVALON_PROJECT_BILLING_LABELS: Readonly<Record<AvalonProjectBilling, string>> = {
  fixed: "Fixed price",
  hourly: "Hourly",
  retainer: "Retainer",
};

export const avalonProjectBillingFields = (billing: AvalonProjectBilling | null, resolve: M) =>
  billing === "hourly"
    ? ([
        { key: "billableHours", label: resolve(msg("Billable hours to date")) },
        { key: "hourlyRate", label: resolve(msg("Hourly rate")) },
        { key: "hourlyCap", label: resolve(msg("Project cap (optional)")) },
        { key: "agreedTotal", label: resolve(msg("Agreed total (leave blank for a suggestion)")) },
      ] as const)
    : ([{ key: "value", label: AVALON_WORK_FORM_COPY.project.value }] as const);

export const avalonProjectDraftOf = (
  project?: AvalonProjectDetail,
  /** Its all-day target as a day where the owner is. */
  targetDay?: string | null,
  /** The client a new project is opened from. */
  party?: AvalonWorkRef | null,
  /** The company's home currency, when this viewer can read it. */
  home: string = AVALON_DEFAULT_HOME_CURRENCY,
): AvalonProjectDraft => ({
  name: project?.name ?? "",
  party:
    project === undefined
      ? (party ?? null)
      : project.party === null
        ? null
        : { key: project.party.key, title: project.party.title },
  target: targetDay ?? null,
  repos: project?.repos.join("\n") ?? "",
  notes: project?.notes ?? "",
  private: project?.sensitive ?? false,
  billing: project?.billing ?? null,
  billableHours: project?.billableHours ?? "",
  hourlyRate: project?.hourlyRate ? avalonMoneyDraft(project.hourlyRate, home) : "",
  hourlyCap: project?.hourlyCap ? avalonMoneyDraft(project.hourlyCap, home) : "",
  agreedTotal: project?.agreedTotal ? avalonMoneyDraft(project.agreedTotal, home) : "",
  value:
    project?.value === undefined || project.value === null
      ? ""
      : avalonMoneyDraft(project.value, home),
  currency: home,
  startsOn: project?.startsOn ?? null,
  renewsOn: project?.renewsOn ?? null,
  noticeDays:
    project?.noticeDays === undefined || project.noticeDays === null
      ? ""
      : String(project.noticeDays),
  campaign: project?.campaign === true,
  audience: project?.audience ?? "",
});
const valueOf = (text: string, currency: string) =>
  text.trim() === "" ? null : avalonParseMoney(text.trim(), currency);

const isBillableHours = Schema.is(AvalonBillableHours);
const isRepo = Schema.is(AvalonRepoName);
const reposOf = (text: string) =>
  text
    .split(/[\n,]/)
    .map((line) => line.trim())
    .filter((line) => line !== "");

const NOT_A_DAY = "Enter a real date.";

/** What the target field says under itself; the picked day is on the field, so then nothing. */
export const avalonProjectTargetHint = (target: string | null): string | null => {
  if (target === null) return `Leave it empty for ${AVALON_PROJECTS.noTarget.toLowerCase()}.`;
  return avalonRealDay(target) ? null : NOT_A_DAY;
};

export const avalonProjectDraftCheck = (
  draft: AvalonProjectDraft,
  resolve: M = mSource,
): string | null => {
  if (draft.name.trim() === "") return "Give the project a name.";
  const repos = reposOf(draft.repos);
  if (!repos.every((repo) => isRepo(repo))) return "Write each repo as owner/name, one per line.";
  if (repos.length > 20) return "A project can have up to 20 repos.";
  if (draft.target !== null && !avalonRealDay(draft.target)) return NOT_A_DAY;
  if (draft.startsOn !== null && !avalonRealDay(draft.startsOn)) return NOT_A_DAY;
  if (draft.renewsOn !== null && !avalonRealDay(draft.renewsOn)) return NOT_A_DAY;
  const notice = avalonNoticeDays(draft.noticeDays);
  if (typeof notice === "object" && notice !== null) return notice.problem;
  if (draft.billing === "hourly") {
    const hours = draft.billableHours.trim();
    if (hours !== "" && !isBillableHours(hours))
      return resolve(msg("Enter billable hours as a number, such as 4 or 4.5."));
    for (const field of [draft.hourlyRate, draft.hourlyCap, draft.agreedTotal])
      if (field.trim() !== "" && valueOf(field, draft.currency) === null)
        return resolve(msg("Enter each hourly billing amount with a valid currency."));
    const rate = valueOf(draft.hourlyRate, draft.currency);
    const cap = valueOf(draft.hourlyCap, draft.currency);
    if (rate && cap && rate.currency !== cap.currency)
      return resolve(msg("Use the same currency for the hourly rate and cap."));
  } else if (draft.value.trim() !== "" && valueOf(draft.value, draft.currency) === null)
    return "Write the value as an amount, such as 600000 or $12,000.";
  return (
    tooLong(draft.name, NAME_MAX, "the name") ??
    tooLong(draft.audience, TAG_MAX, "the audience") ??
    tooLong(draft.notes, NOTES_MAX, "the notes")
  );
};

const repoNames = (text: string) => reposOf(text).filter((repo) => isRepo(repo));

function hourlyInput(fields: Changed<AvalonProjectDraft>, currency: string) {
  return {
    ...(fields.billableHours === undefined
      ? {}
      : { billableHours: fields.billableHours.trim() || null }),
    ...(fields.hourlyRate === undefined
      ? {}
      : { hourlyRate: valueOf(fields.hourlyRate, currency) }),
    ...(fields.hourlyCap === undefined ? {} : { hourlyCap: valueOf(fields.hourlyCap, currency) }),
    ...(fields.agreedTotal === undefined
      ? {}
      : { agreedTotal: valueOf(fields.agreedTotal, currency) }),
  };
}

export const avalonProjectCreateInput = (
  draft: AvalonProjectDraft,
): Omit<AvalonProjectCreateInput, "orgId" | "clientRequestId"> => ({
  name: draft.name.trim(),
  ...(draft.party === null ? {} : { party: draft.party.key }),
  ...(draft.target === null ? {} : { targetAt: draft.target, targetAllDay: true }),
  ...(repoNames(draft.repos).length === 0 ? {} : { repos: repoNames(draft.repos) }),
  ...(draft.notes.trim() === "" ? {} : { notes: draft.notes.trim() }),
  ...(draft.private ? { sensitive: true } : {}),
  ...(draft.billing === null ? {} : { billing: draft.billing }),
  ...(draft.billing === "hourly"
    ? hourlyInput(draft, draft.currency)
    : valueOf(draft.value, draft.currency) === null
      ? {}
      : { value: valueOf(draft.value, draft.currency) }),
  ...(draft.startsOn === null ? {} : { startsOn: draft.startsOn }),
  ...(draft.renewsOn === null ? {} : { renewsOn: draft.renewsOn }),
  ...(typeof avalonNoticeDays(draft.noticeDays) === "number"
    ? { noticeDays: avalonNoticeDays(draft.noticeDays) as number }
    : {}),
  ...(draft.campaign ? { campaign: true } : {}),
  ...(draft.campaign && draft.audience.trim() !== "" ? { audience: draft.audience.trim() } : {}),
});

export const avalonProjectUpdateInput = (
  changed: Changed<AvalonProjectDraft>,
  currency: string,
  billing = changed.billing,
): Omit<AvalonProjectUpdateInput, "orgId" | "key" | "rev"> => ({
  ...(changed.name === undefined ? {} : { name: changed.name.trim() }),
  ...(changed.party === undefined ? {} : { party: changed.party?.key ?? null }),
  ...(changed.target === undefined
    ? {}
    : changed.target === null
      ? { targetAt: null }
      : { targetAt: changed.target, targetAllDay: true }),
  ...(changed.repos === undefined ? {} : { repos: repoNames(changed.repos) }),
  ...(changed.notes === undefined ? {} : { notes: changed.notes.trim() }),
  ...(changed.private === undefined ? {} : { sensitive: changed.private }),
  ...(changed.billing === undefined ? {} : { billing: changed.billing }),
  ...(billing === "hourly" || changed.value === undefined
    ? {}
    : { value: valueOf(changed.value, currency) }),
  ...(billing === undefined || billing === "hourly" ? hourlyInput(changed, currency) : {}),
  ...(changed.startsOn === undefined ? {} : { startsOn: changed.startsOn }),
  ...(changed.renewsOn === undefined ? {} : { renewsOn: changed.renewsOn }),
  ...(changed.noticeDays === undefined ? {} : { noticeDays: noticeOrNull(changed.noticeDays) }),
  ...(changed.campaign === undefined ? {} : { campaign: changed.campaign }),
  ...(changed.audience === undefined ? {} : { audience: changed.audience.trim() || null }),
});
const noticeOrNull = (text: string) => {
  const days = avalonNoticeDays(text);
  return typeof days === "number" ? days : null;
};

// Why a change didn't go through

export type AvalonWorkFormProblem =
  /** Something typed needs fixing before it is sent. */
  | { readonly kind: "invalid"; readonly text: string }
  /** No connection. Nothing is queued: the owner tries again when back. */
  | { readonly kind: "offline"; readonly text: string }
  /** Someone changed it meanwhile. What was typed is kept; saving again sends it. */
  | { readonly kind: "conflict"; readonly text: string }
  /** Another active one has this name; `existing` opens it. */
  | {
      readonly kind: "duplicate";
      readonly text: string;
      readonly existing: AvalonRecordKey;
      readonly matches?: ReadonlyArray<AvalonWorkRef>;
    }
  /** Closing was refused because open work still points at it. */
  | { readonly kind: "open_work"; readonly text: string }
  | { readonly kind: "failed"; readonly text: string };

const AVALON_PROJECT_DONE_GROUP = "Done";

export interface AvalonTaskProjectGroup {
  /** Null for the open projects, which come first without a heading. */
  readonly label: string | null;
  readonly choices: ReadonlyArray<AvalonWorkRef>;
}

/** A task's project menu: open projects, then done ones, so a late task can still be filed there. */
export function avalonTaskProjectMenu(choices: {
  readonly projects: ReadonlyArray<AvalonWorkRef>;
  readonly doneProjects: ReadonlyArray<AvalonWorkRef>;
}): ReadonlyArray<AvalonTaskProjectGroup> {
  const groups = [
    { label: null, choices: choices.projects },
    { label: AVALON_PROJECT_DONE_GROUP, choices: choices.doneProjects },
  ];
  return groups.filter((group) => group.choices.length > 0);
}

export const AVALON_WORK_FORM_CHANGED =
  "This changed while you were editing. What you typed is still here. Check what's new, then save again.";

type Noun = "client" | "contact" | "project";

const isKey = Schema.is(AvalonRecordKey);
/** The host names the one already there at the end of what it says: "…named Acme: C-3." */
const existingKey = (message: string): AvalonRecordKey | null => {
  const found = /: (\S+)\.$/.exec(message.trim())?.[1];
  return found !== undefined && isKey(found) ? found : null;
};

const STILL_OPEN: Record<Noun, (name: string) => string> = {
  client: (name) =>
    `${name} still has open tasks or projects. Finish them or move them to another client, then close.`,
  project: (name) =>
    `${name} still has open tasks. Finish them, drop them or move them to another project first.`,
  contact: (name) => `${name} couldn't be changed. Check the details.`,
};

/** A refusal in words for the owner, with what he can do next. */
function avalonWorkFormProblem(
  error: unknown,
  about: {
    readonly noun: Noun;
    /** The name being saved, or the one being closed. */
    readonly name: string;
    /** Its own key, which a duplicate never is. Null for a new one. */
    readonly own: AvalonRecordKey | null;
  },
): AvalonWorkFormProblem {
  if (isAvalonChatError(error) && error.reason === "conflict") {
    const matches = error.clientMatches
      ?.filter((one) => isKey(one.key))
      .map(({ key, detail }) => ({ key, title: detail }));
    const existing = matches?.[0]?.key ?? existingKey(error.message);
    return existing !== null && existing !== about.own
      ? {
          kind: "duplicate",
          text: `There's already a ${about.noun} called ${about.name.trim()}.`,
          existing,
          ...(matches?.length ? { matches } : {}),
        }
      : { kind: "conflict", text: AVALON_WORK_FORM_CHANGED };
  }
  if (
    isAvalonChatError(error) &&
    error.reason === "invalid_state" &&
    /still has \d+ open/.test(error.message)
  )
    return { kind: "open_work", text: STILL_OPEN[about.noun](about.name) };
  return {
    kind: "failed",
    text: avalonFailureText(error, "That didn't go through.", {
      gone: `That ${about.noun} isn't there any more.`,
      device: "This device isn't allowed to change Work.",
    }),
  };
}

type Sent<A> = Promise<AtomCommandResult<A, unknown>>;

export type AvalonWorkFormOutcome<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly problem: AvalonWorkFormProblem };

/** One change that isn't a form: closing, reopening, a label. Never sent while offline. */
export async function avalonWorkSend<A>(input: {
  readonly online: () => boolean;
  readonly send: () => Sent<A>;
  readonly noun: Noun;
  readonly name: string;
  readonly own: AvalonRecordKey | null;
}): Promise<AvalonWorkFormOutcome<A>> {
  if (!input.online())
    return { ok: false, problem: { kind: "offline", text: AVALON_WORK_OFFLINE_CHANGE } };
  const result = await input.send();
  return AsyncResult.isSuccess(result)
    ? { ok: true, value: result.value }
    : { ok: false, problem: avalonWorkFormProblem(squashAtomCommandFailure(result), input) };
}

// A form

/** Asked once when a form that holds typed, unsaved words is closed. */
export const AVALON_FORM_DISCARD = {
  title: "Discard what you typed?",
  keep: "Keep editing",
  discard: "Discard",
} as const;

const typedValue = (value: unknown): unknown =>
  typeof value === "string"
    ? value.trim()
    : Array.isArray(value)
      ? value.map(typedValue).filter((one) => one !== "")
      : value;

/**
 * Whether closing a form would throw away something: a field that now says other than it did
 * when the form opened. Spaces, and an empty "Add another" row, are nothing typed.
 */
export function avalonFormTyped<D extends object>(from: D, draft: D): boolean {
  return (Object.keys(draft) as Array<keyof D>).some(
    (key) => JSON.stringify(typedValue(draft[key])) !== JSON.stringify(typedValue(from[key])),
  );
}

/** A form's fields: text, a switch, or a client picked by its key. */
type Draft = object;

const keyOf = (value: unknown) =>
  typeof value === "object" && value !== null && "key" in value ? value.key : value;
const same = (a: unknown, b: unknown) => keyOf(a) === keyOf(b);

export interface AvalonWorkFormState<D> {
  readonly draft: D;
  /** What it said when the owner started typing. */
  readonly from: D;
  /** What it says now, once the host has said it moved on; null until then. */
  readonly latest: D | null;
  readonly saving: boolean;
  readonly problem: AvalonWorkFormProblem | null;
}

export function avalonClientNamesake(
  { draft, problem }: AvalonWorkFormState<AvalonClientDraft>,
  resolve: M = mSource,
) {
  const matches = problem?.kind === "duplicate" ? problem.matches : undefined;
  const key = matches?.[0]?.key ?? draft.distinctFrom;
  if (draft.kind === "vendor" || key === null) return null;
  return {
    key,
    matches: (matches ?? []).map(({ key, title }) => ({
      key,
      label: [resolve(msg`Open ${{ key }}`), title].filter(Boolean).join(" · "),
    })),
    confirmed: draft.distinctFrom === key,
    label: resolve(msg("This is a different client.")),
    note: resolve(msg("A nickname helps tell them apart without changing the name on invoices.")),
  };
}

/** The fields the owner retyped: what a save sends, so someone else's other changes stay. */
function avalonWorkFormChanged<D extends Draft>(
  state: Pick<AvalonWorkFormState<D>, "draft" | "from">,
) {
  const changed: { [K in keyof D]?: D[K] } = {};
  for (const key of Object.keys(state.draft) as Array<keyof D & string>) {
    const typed = state.draft[key];
    const before = state.from[key];
    const moved =
      typeof typed === "string" && typeof before === "string"
        ? typed.trim() !== before.trim()
        : !same(typed, before);
    if (moved) changed[key] = typed;
  }
  return changed;
}

/** What someone else changed meanwhile, to show beside the owner's own words. */
export function avalonWorkFormMoved<D extends Draft>(
  state: Pick<AvalonWorkFormState<D>, "from" | "latest">,
): { readonly [K in keyof D]?: D[K] } {
  const moved: { [K in keyof D]?: D[K] } = {};
  if (state.latest === null) return moved;
  for (const key of Object.keys(state.from) as Array<keyof D & string>) {
    if (!same(state.latest[key], state.from[key])) moved[key] = state.latest[key];
  }
  return moved;
}

/**
 * A form for a client, contact or project, new or existing. Saving sends only what was retyped,
 * against the revision last seen. A refusal keeps everything typed: a conflict reads the latest
 * and waits for the owner to save again, a duplicate name offers the one already there, and
 * nothing is sent or queued while offline.
 */
export function createAvalonWorkForm<D extends Draft, A>(options: {
  readonly noun: Noun;
  readonly start: D;
  /** The key and revision being edited; null for a new one. */
  readonly editing: { readonly key: AvalonRecordKey; readonly rev: number } | null;
  readonly nameOf: (draft: D) => string;
  /** `from` is what it said when opened, so a check can pass over fields nobody retyped. */
  readonly check: (draft: D, from: D) => string | null;
  /** Sends a new one whole, or the retyped fields of an existing one at `rev`. */
  readonly send: (
    change:
      | { readonly type: "create"; readonly draft: D }
      | {
          readonly type: "update";
          readonly key: AvalonRecordKey;
          readonly changed: { [K in keyof D]?: D[K] };
          readonly rev: number;
          readonly draft: D;
        },
  ) => Sent<A>;
  readonly online: () => boolean;
  /** Reads it again after the host said it had moved on. */
  readonly reread: () => void;
  readonly onChange: (state: AvalonWorkFormState<D>) => void;
}) {
  let state: AvalonWorkFormState<D> = {
    draft: options.start,
    from: options.start,
    latest: null,
    saving: false,
    problem: null,
  };
  let rev = options.editing?.rev ?? 0;
  let check = options.check;
  let send = options.send;
  const set = (patch: Partial<AvalonWorkFormState<D>>) => {
    state = { ...state, ...patch };
    options.onChange(state);
  };
  return {
    getState: () => state,
    edit: (patch: Partial<D>) =>
      set({
        draft: { ...state.draft, ...patch },
        problem:
          options.noun === "client" &&
          state.problem?.kind === "duplicate" &&
          !("name" in patch || "kind" in patch)
            ? state.problem
            : null,
      }),
    configure: (next: Pick<typeof options, "check" | "send">) => {
      check = next.check;
      send = next.send;
    },
    /**
     * Takes in a newer read of what is being edited. Nothing typed changes; the next save goes
     * against this revision, and the form can show what moved.
     */
    latest: (values: D, latestRev: number) => {
      if (latestRev <= rev) return;
      rev = latestRev;
      set({ latest: values });
    },
    /** Resolves with what the host saved, or null when it didn't; `unchanged` needed no send. */
    save: async (): Promise<
      { readonly saved: true; readonly value: A | null } | { readonly saved: false }
    > => {
      if (state.saving) return { saved: false };
      const invalid = check(state.draft, state.from);
      if (invalid !== null) {
        set({ problem: { kind: "invalid", text: invalid } });
        return { saved: false };
      }
      const changed = avalonWorkFormChanged(state);
      if (options.editing !== null && Object.keys(changed).length === 0)
        return { saved: true, value: null };
      set({ saving: true, problem: null });
      const { draft } = state;
      const { editing } = options;
      const outcome = await avalonWorkSend({
        online: options.online,
        send: () =>
          send(
            editing === null
              ? { type: "create", draft }
              : { type: "update", key: editing.key, changed, rev, draft },
          ),
        noun: options.noun,
        name: options.nameOf(draft),
        own: options.editing?.key ?? null,
      });
      if (outcome.ok) {
        set({ saving: false });
        return { saved: true, value: outcome.value };
      }
      if (outcome.problem.kind === "conflict") options.reread();
      set({ saving: false, problem: outcome.problem });
      return { saved: false };
    },
  };
}

// Reading one client or project

export type AvalonWorkReadState<A> =
  | { readonly _tag: "loading" }
  | { readonly _tag: "gone" }
  /** `device`: this device's sign-in may not, whoever is using it (not the person's access). */
  | { readonly _tag: "refused"; readonly device?: true }
  /** `cause` says whether to offer Retry (`avalonFailure`). */
  | { readonly _tag: "failed"; readonly cause: unknown }
  | {
      readonly _tag: "ready";
      readonly value: A;
      /** The last read failed, so what is shown may be behind. */
      readonly stale: boolean;
    };

/**
 * A read with nothing held that the connection can't carry: it says neither loading nor failed,
 * since the page's one offline line already says why.
 */
export const avalonWorkReadUnreachable = (state: AvalonWorkReadState<unknown>, link: AvalonLink) =>
  link === "offline" && (state._tag === "loading" || state._tag === "failed");

export function avalonWorkReadState<A>(
  result: AsyncResult.AsyncResult<A, unknown>,
): AvalonWorkReadState<A> {
  const failures = AsyncResult.isFailure(result) ? avalonWorkFailuresOf(result.cause) : [];
  if (failures.some(avalonWorkRefused))
    return failures.some(isAvalonAuthorizationError)
      ? { _tag: "refused", device: true }
      : { _tag: "refused" };
  if (failures.some((error) => isAvalonChatError(error) && error.reason === "not_found"))
    return { _tag: "gone" };
  const value = Option.getOrNull(AsyncResult.value(result));
  if (value !== null) return { _tag: "ready", value, stale: AsyncResult.isFailure(result) };
  return AsyncResult.isFailure(result)
    ? { _tag: "failed", cause: result.cause }
    : { _tag: "loading" };
}

/** The letters a key starts with, which every entry of one kind shares: `C` of `C-12`. */
const kindOf = (key: string) => key.slice(0, key.indexOf("-"));

/** Whether a named change means an open client or project page is behind. */
function avalonWorkPageAffected(
  key: string,
  page: { readonly own: string; readonly held: ReadonlySet<string> },
): "yes" | "no" | "ask" {
  if (key === page.own || page.held.has(key)) return "yes";
  // A campaign's counts read every client, contact and deal: `avalonProjectPageKeys` holds `C-*`.
  if (page.held.has(`${kindOf(key)}-*`)) return "yes";
  // Another client never shows on a client's page, nor another project on a project's.
  if (kindOf(key) === kindOf(page.own)) return "no";
  // A task, contact or project the page doesn't hold might have just been pointed at it.
  return "ask";
}

/**
 * Decides when an open client or project page is read again: for a change naming something it
 * shows, never for one it covers or another client's. A change naming anything else might have
 * just become this page's, so `newest` asks for the page's latest change number first.
 */
// The sections revision each page read was first shown under, kept with the read across mounts.
const shellRevOfPage = new WeakMap<object, number>();

export function createAvalonWorkPageWatch(options: {
  readonly own: AvalonRecordKey;
  readonly reread: () => void;
  /** The latest change number in this client's or project's history; null if it couldn't be read, which reads the page. */
  readonly newest: () => Promise<number | null>;
}) {
  /** The highest change number already acted on, so one change never reads twice. */
  let handled = 0;
  let handledEpoch: number | null = null;
  let stalePage: object | null = null;
  let stalePageSeq: number | null = null;
  let asking = false;
  let askGen = 0;
  return {
    /** Call with the page as read and each revision of the company's sections, which shape it. */
    shell: (rev: number | undefined, page: object | null) => {
      if (rev === undefined || page === null) return;
      const at = shellRevOfPage.get(page);
      shellRevOfPage.set(page, rev);
      if (at !== undefined && at !== rev) options.reread();
    },
    /** Call with each state of Work and the page as held; `page` is null while it is first read. */
    changed: (
      live: Pick<AvalonWorkLive, "changed" | "unnamed"> & {
        readonly epoch?: number | undefined;
        readonly rows?: { readonly epoch: number } | null | undefined;
      },
      page: {
        readonly of?: object;
        readonly seq: number;
        readonly held: ReadonlySet<string>;
      } | null,
    ) => {
      const epoch = live.epoch ?? live.rows?.epoch ?? null;
      const epochChanged = epoch !== null && handledEpoch !== null && epoch !== handledEpoch;
      if (epoch !== null && handledEpoch === null) handledEpoch = epoch;
      if (epochChanged) {
        handledEpoch = epoch;
        handled = Math.max(live.unnamed, ...Object.values(live.changed));
        askGen += 1;
        asking = false;
        stalePage = page?.of ?? null;
        stalePageSeq = page?.seq ?? null;
        return;
      }
      if (page === null) return;
      if (
        stalePageSeq !== null &&
        (stalePage !== null ? page.of !== stalePage : page.seq !== stalePageSeq)
      ) {
        stalePage = null;
        stalePageSeq = null;
      }
      const floor = stalePageSeq !== null ? handled : Math.max(page.seq, handled);
      const news = Object.entries(live.changed).filter(([, seq]) => seq > floor);
      const top = Math.max(live.unnamed, ...news.map(([, seq]) => seq));
      if (top <= floor) return;
      const verdicts = news.map(([key]) =>
        avalonWorkPageAffected(key, { own: options.own, held: page.held }),
      );
      if (live.unnamed > floor || verdicts.includes("yes")) {
        handled = top;
        return options.reread();
      }
      if (!verdicts.includes("ask")) {
        handled = top;
        return;
      }
      // One question at a time; what arrives meanwhile is asked about when the page next changes.
      if (asking) return;
      asking = true;
      handled = top;
      const mine = askGen;
      void options.newest().then((newest) => {
        if (mine !== askGen) return;
        asking = false;
        // A teammate can't read the history (it is the owner's), so the page itself is read again.
        if (newest === null || stalePageSeq !== null || newest > page.seq) options.reread();
      });
    },
  };
}
