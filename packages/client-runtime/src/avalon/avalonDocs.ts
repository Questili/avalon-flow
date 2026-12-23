// oxlint-disable effecttsgo/global-date -- Pure view helpers format host ISO times for React render, outside an Effect runtime.
import { mSource, msg, part, plural, type M } from "gt-i18n";
import { AVALON_SCOPE_ALL, type AvalonViewerScope } from "./avalonViewerScope.ts";
import { AVALON_CHECK_CONNECTION, avalonFailure, avalonFailureText } from "./avalonAnswers.ts";
import { avalonIsDealKey } from "./avalonDeals.ts";
import { avalonFileSize } from "./avalonFiles.ts";
import {
  AvalonDocCardState,
  type AvalonDocCardDraft,
  type AvalonChatId,
  type AvalonChatSummary,
  type AvalonDocDetail,
  type AvalonDocDiff,
  type AvalonDocEditSectionInput,
  type AvalonDocEmbed,
  type AvalonUiRef,
  type AvalonDocRenderInput,
  type AvalonDocFile,
  type AvalonDocKind,
  type AvalonDocLatestSlim,
  type AvalonDocListRow,
  type AvalonDocSection,
  type AvalonDocVersion,
  type AvalonMessageRef,
  type AvalonMessageRefInput,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonSearchHit,
  type AvalonMessageLinkTarget,
  type AvalonSearchKind,
  type AvalonSearchMessageHit,
  type AvalonSearchResult,
  type AvalonWidget,
  type AvalonWorkActor,
  type AvalonWorkPrincipal,
  avalonDraftOpeningOf,
  avalonSalesLead,
  avalonWhenFormat,
} from "@t3tools/contracts";
import {
  avalonDocBlockIndex,
  avalonDocBlocks,
  avalonDocParts,
  avalonMessageParts,
  avalonMessageEmbedFor,
} from "@t3tools/shared/avalonDocBlocks";
import { avalonDocCopyText } from "@t3tools/shared/avalonDocCopyText";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";

import { squashAtomCommandFailure, type AtomCommandResult } from "../state/runtime.ts";
import {
  isAvalonChatError,
  AVALON_TYPING_PAUSE_MS,
  avalonMidSentence,
  avalonWorkFailuresOf,
  avalonWorkName,
  avalonWorkRefused,
  type AvalonWorkNames,
} from "./avalonWork.ts";
import { avalonWorkReadState, type AvalonWorkReadState } from "./avalonWorkForms.ts";
import { avalonCount } from "./avalonCount.ts";
import { avalonDaysBetween } from "./avalonDays.ts";
import { formatAvalonTime } from "./avalonScreenState.ts";
import { avalonSectionNamed, avalonSectionOn } from "./avalonShell.ts";
import type { AvalonShell } from "@t3tools/contracts";

export const AVALON_DOCS = {
  earlierVersions: "Show earlier versions",
  oldVersion: (version: number, latest: number) =>
    `You're reading version ${version}. The latest is version ${latest}.`,
  openLatest: "Open the latest",
  changesFailed: "Couldn't load the changes",
  historyFailed: "Couldn't load the history",
  restoreOffline: "You're offline. Restore it when the connection is back.",
  restored: (version: number) => `Restored. This is now version ${version}, and nothing was lost.`,
  restoreDetail: (version: number | undefined) =>
    `The doc will read as it did at version ${version ?? ""}. Nothing is lost: the restore is saved as a new version, and you can undo it.`,
  noText: "This doc has no text yet.",
  title: msg("Files"),
  archived: "Deleted",
  delete: "Delete",
  contents: "Contents",
  history: "History",
  changes: "See changes",
  ask: "Ask about this",
  change: "Change this",
  suggest: "Suggest a change",
  copyLink: "Copy link",
  copied: "Link copied",
  copyText: "Copy text",
  textCopied: "Text copied",
  sharePdf: "Share as PDF",
  save: "Save",
  saving: "Saving…",
  cancel: "Cancel",
  editing: (section: string) => `Changing ${section}`,
  saved: (version: number) =>
    `Saved as version ${version}. The one before is in History, and can be restored.`,
  editMoved:
    "This section changed since you opened it, so your change wasn't saved. Copy what you wrote, then open the doc again.",
  editFailed: "Couldn't save your change.",
  editOffline: "You're offline. Save it when the connection is back; your text stays here.",
  discard: { title: "Discard your change?", keep: "Keep changing", confirm: "Discard" },
  exportMenu: "Export",
  export: "Export as Markdown",
  exportPdf: "Export PDF",
  exportingPdf: "Making the PDF…",
  exportPdfFailed: "Couldn't make the PDF.",
  restore: "Restore this version",
  restoring: "Restoring…",
  compare: "Compare with the latest",
  private: "Private. Only owners see this.",
  /** A teammate's draft in an owner's list, marked "Me and owners". */
  draftOf: (name: string) => `${name}'s draft`,
  privateInherited: "Private, because its client or project is. Only owners see this.",
  top: "Introduction",
  // A teammate, until docs are shared with the team.
  unavailable: {
    title: msg("Files aren't available to you yet"),
    detail: msg("For now only the person who runs this workspace can read them."),
  },
  gone: {
    title: msg("This doc isn't here any more"),
    detail: msg("Open Files to see what there is now."),
  },
  // A draft filed for this reader that an owner has since kept to owners only.
  privateNow: (by: string) => ({
    title: "This doc is private now",
    detail: `${by} kept it to owners only.`,
  }),
  failed: {
    title: "Couldn't load this doc",
    detail: AVALON_CHECK_CONNECTION,
  },
  noChanges: {
    title: "Nothing changed",
    detail: "These two versions read the same.",
  },
  pictureChanged: {
    title: "The picture changed",
    detail: "Its words read the same.",
  },
  fileChanged: {
    title: "The file changed",
    detail: "Its words read the same.",
  },
  firstVersion: {
    title: "This is the first version",
    detail: "There is nothing earlier to compare it with.",
  },
  noAgent: "No agent keeps this doc, so there is nobody to ask yet.",
  // The host drew nothing for the block: it predates them, or the block is new since it drew.
  undrawn: { chart: "This chart can't be shown.", visual: "This visual can't be shown." },
  draft: "Draft",
  sendTo: (name: string) => `Send to ${name}`,
  sending: "Sending…",
  sentTo: (name: string) => `Sent to ${name} to approve.`,
  sentHeld: (name: string) => `Sent. ${name} gets it to approve when they're back.`,
  changesFirst: (name: string) => `${name} asked for changes first.`,
  changedSinceSent: "It changed after it was sent, so it wasn't approved. Send it again.",
  longDraft: "A long draft. Open it to read all of it.",
  copying: "Copying…",
  copyFailed: "Couldn't copy the text.",
  sendFailed: "Couldn't send it.",
  sendOffline: "You're offline. Send it when the connection is back.",
  noAccount: (service: string, by: string | null) =>
    `No ${service} account is connected. ${by === null ? "You can connect one in Settings on your computer." : `${by} can connect one on their computer.`}`,
} as const;

/** A stretch of a doc's markdown, or what the host drew for one of its blocks. */
export type AvalonDocPiece =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "embed"; readonly embed: AvalonDocEmbed };

/**
 * `text` (the body, or a section of it) cut around its `avalon_chart` and `avalon_visual` blocks, each
 * with the embed the host drew for that block of the body. A block it drew nothing for, or
 * something of the other kind, reads as broken rather than as its raw JSON or HTML.
 */
export function avalonDocPieces(
  text: string,
  doc: Pick<AvalonDocDetail, "body" | "embeds">,
): ReadonlyArray<AvalonDocPiece> {
  const blocks = avalonDocBlocks(doc.body);
  return avalonDocParts(text).map((part): AvalonDocPiece => {
    if (part.type === "text") return part;
    const { kind, content } = part.block;
    const embed = doc.embeds?.[avalonDocBlockIndex(blocks, kind, content)];
    return embed !== undefined && (embed._tag === kind || embed._tag === "broken")
      ? { type: "embed", embed }
      : { type: "embed", embed: { _tag: "broken", message: AVALON_DOCS.undrawn[kind] } };
  });
}

export type AvalonMessagePiece =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "embed"; readonly embed: AvalonDocEmbed | AvalonUiRef };

/** Chat-only references are keyed by figure id, never by position among the doc embeds. */
export function avalonMessagePieces(
  text: string,
  message: Pick<AvalonDocDetail, "body" | "embeds"> & {
    readonly ui?: readonly AvalonUiRef[] | undefined;
  },
): readonly AvalonMessagePiece[] {
  if (!message.ui?.length) return avalonDocPieces(text, message);
  return avalonMessageParts(text).map((part): AvalonMessagePiece => {
    if (part.type === "text") return part;
    const embed = avalonMessageEmbedFor(message, part.block);
    return embed && (embed._tag === part.block.kind || embed._tag === "broken")
      ? { type: "embed", embed }
      : {
          type: "embed",
          embed: {
            _tag: "broken",
            message: AVALON_DOCS.undrawn[part.block.kind === "ui" ? "visual" : part.block.kind],
          },
        };
  });
}

/** A piece's React key. A visual's frame keeps the first page it loads, so a new page gets a new one. */
export const avalonDocPieceKey = (piece: AvalonMessagePiece, index: number) =>
  piece.type === "embed" && piece.embed._tag === "ui"
    ? piece.embed.figureId
    : piece.type === "embed" && piece.embed._tag === "visual"
      ? `${index}:${piece.embed.attachmentId}`
      : `${index}:${piece.type}`;

export const AVALON_SEARCH = {
  title: "Search",
  placeholder: "Search chats, tasks, people, or files",
  mobilePlaceholder: msg("Search chats, tasks, people, or files"),
  moneyPlaceholder: msg("Search money, invoices, or expenses"),
  emptyHint: msg("Try a name, topic, or words from a chat."),
  allCategory: msg("All"),
  hint: {
    title: "Search your work",
    detail: "Tasks, clients, contacts, projects, docs and money, by any words in them.",
  },
  failed: "Couldn't search",
  includeClosed: "Include closed and archived",
  narrow: (count: number) => `These are the best ${count}. Add a word to narrow.`,
} as const;

/**
 * What search looks through, as the company's sections have it: "tasks, patients, docs". Money is
 * named only to someone who can open it, since the host finds none for a teammate without it.
 */
function searchKinds(
  shell: AvalonShell | null | undefined,
  detailed: boolean,
  seesMoney: boolean,
): ReadonlyArray<string> {
  const clients = avalonSectionOn(shell, "clients");
  return [
    "tasks",
    ...(!clients
      ? []
      : detailed
        ? [avalonSectionNamed(shell, "clients"), "contacts", "projects"]
        : [avalonSectionNamed(shell, "clients")]),
    "docs",
    ...(seesMoney && avalonSectionOn(shell, "money") ? ["money"] : []),
  ];
}

const andList = (parts: ReadonlyArray<string>) =>
  parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

/** The search box's placeholder, naming only the sections the company has on. */
export const avalonSearchPlaceholder = (shell?: AvalonShell | null, seesMoney = true) =>
  `Search ${andList(searchKinds(shell, false, seesMoney))}`;

/** What the empty search box says it looks through: the owner level finds what memory keeps too. */
export const avalonSearchHint = (
  scope: AvalonViewerScope,
  shell?: AvalonShell | null,
  seesMoney = true,
) => {
  const kinds = searchKinds(shell, true, seesMoney);
  const listed = kinds.map((kind, index) => (index === 0 ? upperFirst(kind) : kind));
  return scope.all
    ? {
        title: AVALON_SEARCH.hint.title,
        detail: `${listed.join(", ")}, and the decisions your agents remember, ${SEARCH_BY}`,
      }
    : {
        title: AVALON_SEARCH.hint.title,
        detail: `${andList(listed)} you can see, ${SEARCH_BY}`,
      };
};

const SEARCH_BY = "by any words in them. Messages in your chats too.";

const upperFirst = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

// When and who

const clockFormat = avalonWhenFormat("time");
const dayFormat = avalonWhenFormat("date");
const dayYearFormat = avalonWhenFormat("dateYear");

/** "today 14:02", "yesterday 09:10", "12 Nov", or "12 Nov 2025" for another year. */
function avalonDocWhen(at: string, now: Date): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  const days = avalonDaysBetween(now, date);
  if (days === 0) return `today ${clockFormat.format(date)}`;
  if (days === -1) return `yesterday ${clockFormat.format(date)}`;
  return date.getFullYear() === now.getFullYear()
    ? dayFormat.format(date)
    : dayYearFormat.format(date);
}

const actorName = (actor: AvalonWorkActor, names: AvalonWorkNames, you: string) =>
  actor._tag === "system" ? "Avalon Flow" : avalonWorkName(actor, names, you);

const VERB: Record<AvalonDocVersion["kind"], string> = {
  created: "Written",
  edited: "Updated",
  rewritten: "Rewritten",
  restored: "Restored",
};

type Change = Pick<AvalonDocVersion, "at" | "kind" | "summary"> & { readonly by: AvalonWorkActor };

export interface AvalonDocChangeLine {
  /** "Updated today 14:02 by Growth". */
  readonly lead: string;
  /** What changed, in the agent's words; null when it gave none. */
  readonly summary: string | null;
  /** Both, for a row or a screen reader. */
  readonly text: string;
}

/** The line under a doc's title: when, who, and what changed. */
export function avalonDocChangeLine(
  change: Change,
  names: AvalonWorkNames,
  now: Date,
): AvalonDocChangeLine {
  const said = change.summary.replace(/\s+/g, " ").trim();
  // The host's own words for a new doc and for a restore repeat the verb: say each once.
  const restoredTo =
    change.kind === "restored" ? (/^restored (version \d+)$/i.exec(said)?.[1] ?? null) : null;
  const verb = restoredTo === null ? VERB[change.kind] : `${VERB.restored} ${restoredTo}`;
  const lead = `${verb} ${avalonDocWhen(change.at, now)} by ${avalonMidSentence(actorName(change.by, names, "you"))}`;
  const summary =
    restoredTo !== null || (change.kind === "created" && said.toLowerCase() === "created")
      ? ""
      : said;
  return {
    lead,
    summary: summary === "" ? null : summary,
    text: summary === "" ? lead : `${lead} · ${summary}`,
  };
}

const changeOf = (version: AvalonDocVersion | AvalonDocLatestSlim): Change => ({
  at: version.at,
  kind: version.kind,
  summary: version.summary,
  by: version.provenance.by,
});

/** The version before this one to compare with; null for a doc's first. */
export const avalonDocPrevious = (version: Pick<AvalonDocVersion, "version">): number | null =>
  version.version > 1 ? version.version - 1 : null;

// The list

/** What each kind reads as, on a row and in the filter. */
export const AVALON_DOC_KIND_LABELS: Record<
  AvalonDocKind,
  { readonly one: string; readonly many: string }
> = {
  prd: { one: "PRD", many: "PRDs" },
  proposal: { one: "Proposal", many: "Proposals" },
  quote: { one: "Quote", many: "Quotes" },
  spec: { one: "Spec", many: "Specs" },
  notes: { one: "Notes", many: "Notes" },
  report: { one: "Report", many: "Reports" },
  playbook: { one: "Playbook", many: "Playbooks" },
  policy: { one: "Policy", many: "Policies" },
  other: { one: "Other", many: "Other docs" },
};

export const AVALON_DOC_HOMES = {
  recent: "Recent",
  company: "Company",
  unfiled: "Unfiled",
  noClient: "No client",
  files: "Made files",
  file: "File",
  fileTitle: "File this doc",
  kind: "Kind",
  home: "Home",
  fileAll: "Ask to file these",
  fileAllMessage:
    "File every unfiled doc in Files: give each its kind, and its client and project or the company.",
  unfiledDetail: "No client, project or company yet.",
  playbooks: "Playbooks",
  playbooksLine: (count: number) =>
    count === 1 ? "1 playbook your agents follow" : `${count} playbooks your agents follow`,
  lists: "Lists",
  seeAllLists: "See all lists",
  fewerLists: "Show fewer",
  filesDetail: "Invoices, receipts and exports also show on the record they were made for.",
} as const;

/** Who deleted a doc and when, as its row in Deleted says it. */
export const avalonDocDeletedLine = (
  deleted: NonNullable<AvalonDocListRow["deleted"]>,
  names: AvalonWorkNames,
  now: Date,
) =>
  `Deleted ${avalonDocWhen(deleted.at, now)} by ${avalonMidSentence(actorName(deleted.by, names, "you"))}`;

export const avalonDocKindOf = (row: Pick<AvalonDocListRow, "kind">): AvalonDocKind =>
  row.kind ?? "other";
export const avalonDocUnfiled = (row: Pick<AvalonDocListRow, "party" | "project" | "company">) =>
  row.party === undefined && row.project === undefined && row.company !== true;

// What we sell

export const AVALON_WHAT_WE_SELL = {
  title: "What we sell",
  pinned: "Pinned",
  empty: {
    title: "Tell Avalon Flow what you sell",
    detail:
      "Your agents read this before they answer a customer, judge a prospect or plan a deal. Start from what you already have.",
  },
  startFailed: "Couldn't start What we sell.",
} as const;

export type AvalonWhatWeSellWay = "website" | "brochure" | "talk";

/** The empty state's three ways in, each opening the sales agent's chat with its first words. */
export const avalonWhatWeSellWays = (
  agent: string,
): ReadonlyArray<{
  readonly way: AvalonWhatWeSellWay;
  readonly label: string;
  readonly draft: string;
}> => [
  {
    way: "website",
    label: "Send your website",
    draft: "Here's our website. Read what it says we sell and draft What we sell from it: ",
  },
  {
    way: "brochure",
    label: "Send a brochure or price list",
    draft: "Here's our brochure and price list. Draft What we sell from them.",
  },
  {
    way: "talk",
    label: `Tell ${agent} about it`,
    draft: "Let's write What we sell together. Ask me what you need, one question at a time.",
  },
];

/** The agent whose chat the ways in open: the one the host makes keeper (`avalonSalesLead`). */
export const avalonWhatWeSellAgent = <
  Lead extends { readonly agentId: string; readonly domain: string; readonly retired?: unknown },
>(
  leads: ReadonlyArray<Lead>,
): Lead | null => avalonSalesLead(leads.filter((lead) => lead.retired === undefined)) ?? null;
export const avalonDocIsGeneratedFile = (
  doc: Pick<AvalonDocDetail, "version" | "latest"> | null,
): boolean => doc !== null && (doc.version.file !== undefined || doc.latest.file !== undefined);

const avalonDocProjectRestorable = (
  doc:
    | (Pick<AvalonDocDetail, "editable" | "kind"> &
        Partial<Pick<AvalonDocDetail, "version" | "latest">>)
    | null,
) =>
  doc?.editable === true &&
  doc.kind !== "quote" &&
  doc.kind !== "proposal" &&
  doc.version?.file === undefined &&
  doc.latest?.file === undefined;

/** Whether Restore may be offered for this doc; binary/generated files are never text-restorable. */
export const avalonDocCanRestore = (
  doc: Pick<AvalonDocDetail, "editable" | "kind" | "version" | "latest"> | null,
  ownerLevel: boolean,
  permitted: boolean,
): boolean =>
  permitted &&
  doc !== null &&
  !avalonDocIsGeneratedFile(doc) &&
  (ownerLevel || avalonDocProjectRestorable(doc));
export { avalonDocCopyText };

// The reader

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

export interface AvalonDocSectionText {
  readonly id: string;
  /** The heading's words; `AVALON_DOCS.top` for the text before the first heading. */
  readonly title: string;
  readonly level: number;
  /** The section's own markdown, heading included. */
  readonly text: string;
  /** The line of the body its heading is on. */
  readonly line: number;
}

/**
 * The body cut where the host cut it: at every heading outside a code fence. Null when the cut
 * disagrees with the host's outline, so a caller shows the body whole instead of mislabelling
 * a section.
 */
export function avalonDocSections(
  body: string,
  outline: ReadonlyArray<AvalonDocSection>,
): ReadonlyArray<AvalonDocSectionText> | null {
  const lines = body.replace(/\r\n?/g, "\n").replace(/\s+$/, "").split("\n");
  const starts: Array<number> = [];
  let fence: string | undefined;
  lines.forEach((line, index) => {
    const opened = FENCE.exec(line)?.[1];
    if (fence !== undefined) {
      if (opened !== undefined && opened[0] === fence[0] && opened.length >= fence.length)
        fence = undefined;
      return;
    }
    if (opened !== undefined) fence = opened;
    else if (HEADING.test(line)) starts.push(index);
  });
  const headings = outline.filter((section) => section.id !== "top");
  if (headings.length !== starts.length) return null;
  const cut = (from: number, to: number) => lines.slice(from, to).join("\n");
  const top = cut(0, starts[0] ?? lines.length);
  const hasTop = outline[0]?.id === "top";
  if (hasTop !== (top.trim() !== "")) return null;
  return [
    ...(hasTop ? [{ id: "top", title: AVALON_DOCS.top, level: 0, text: top, line: 0 }] : []),
    ...headings.map((section, index) => {
      const line = starts[index]!;
      return {
        id: section.id,
        title: section.title === "" ? "Untitled section" : section.title,
        level: section.level,
        text: cut(line, starts[index + 1] ?? lines.length),
        line,
      };
    }),
  ];
}

export interface AvalonDocOutlineRow {
  readonly id: string;
  readonly title: string;
  /** 0 for the shallowest heading in the doc, 1 for the next level down, and so on. */
  readonly depth: number;
}

export type AvalonDocReaders = NonNullable<AvalonDocDetail["readers"]>;

export const AVALON_DOC_READERS = {
  title: "Who can read this",
  change: "Change",
  failed: "Couldn't change who reads this.",
  labels: {
    draft: "Me and owners (draft)",
    owners: "Owners",
    team: "The team",
  },
  answer: {
    writerDraft: "Draft. The owners read it too; nobody else does.",
    writerOwners: "The owners read it.",
    writerOwnersProject: (project: string) => `The owners and the people on ${project} read it.`,
    team: "Everyone on the team reads it.",
    ownerDraft: (name: string) => `${name}'s draft. Only ${name} and the owners read it.`,
    ownerOwners: (name: string) => `${name} and the owners read it.`,
    ownerOwnersProject: (name: string, project: string) =>
      `${name}, the owners and the people on ${project} read it.`,
  },
} as const;

export interface AvalonDocReadersChoice {
  readonly id: AvalonDocReaders;
  readonly label: string;
}

export interface AvalonDocReadersView {
  readonly current: AvalonDocReaders;
  readonly answer: string;
  readonly choices: ReadonlyArray<AvalonDocReadersChoice>;
}

const DOC_READERS_ORDER: ReadonlyArray<AvalonDocReaders> = ["draft", "owners", "team"];

/** Who reads a teammate's doc and what this viewer may change it to; null outside those docs. */
export function avalonDocReaders(
  doc: Partial<
    Pick<AvalonDocDetail, "readers" | "readersCan" | "draftOf" | "project" | "owner" | "kindLabel">
  >,
  names?: Pick<AvalonWorkNames, "me" | "people">,
): AvalonDocReadersView | null {
  const current = doc.readers;
  if (current === undefined) return null;
  const can = doc.readersCan ?? [];
  const ownerView =
    doc.draftOf !== undefined || (doc.readersCan !== undefined && !can.includes("draft"));
  const writerName =
    doc.draftOf?.name ??
    (doc.kindLabel?.reader !== undefined && doc.kindLabel.reader.you !== true
      ? doc.kindLabel.reader.name
      : undefined) ??
    (doc.owner?._tag === "person" && doc.owner.personId !== names?.me
      ? names?.people.get(doc.owner.personId)
      : undefined) ??
    "A teammate";
  const project = doc.project?.title;
  const answer =
    current === "team"
      ? AVALON_DOC_READERS.answer.team
      : current === "draft"
        ? ownerView
          ? AVALON_DOC_READERS.answer.ownerDraft(writerName)
          : AVALON_DOC_READERS.answer.writerDraft
        : ownerView
          ? project === undefined
            ? AVALON_DOC_READERS.answer.ownerOwners(writerName)
            : AVALON_DOC_READERS.answer.ownerOwnersProject(writerName, project)
          : project === undefined
            ? AVALON_DOC_READERS.answer.writerOwners
            : AVALON_DOC_READERS.answer.writerOwnersProject(project);
  const choices = DOC_READERS_ORDER.filter((id) => can.includes(id)).map((id) => ({
    id,
    label: AVALON_DOC_READERS.labels[id],
  }));
  return { current, answer, choices };
}

/** Why a doc is marked private, and who reads it, in words; null when the whole team may read it. */
export const avalonDocPrivacy = (
  doc: Pick<AvalonDocListRow, "sensitive" | "sensitiveInherited"> &
    Partial<Pick<AvalonDocDetail, "kindLabel" | "readers" | "readersCan" | "draftOf">>,
  shell?: AvalonShell | null,
): string | null => {
  if (!doc.sensitive)
    return doc.sensitiveInherited === true
      ? avalonSectionNamed(shell, AVALON_DOCS.privateInherited)
      : null;
  if (doc.readers === "draft") {
    if (doc.draftOf !== undefined) return AVALON_DOC_READERS.answer.ownerDraft(doc.draftOf.name);
    if (doc.readersCan === undefined || doc.readersCan.includes("draft"))
      return AVALON_DOC_READERS.answer.writerDraft;
    return AVALON_DOC_READERS.answer.ownerDraft("A teammate");
  }
  const reader = doc.kindLabel?.reader;
  if (reader === undefined) return AVALON_DOCS.private;
  return reader.you === true
    ? AVALON_DOC_READERS.answer.writerDraft
    : AVALON_DOC_READERS.answer.ownerDraft(reader.name);
};

export type AvalonDocReadState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "gone" }
  | { readonly _tag: "refused" }
  | { readonly _tag: "failed" }
  | { readonly _tag: "ready"; readonly doc: AvalonDocDetail; readonly stale: boolean };

/** A doc's read: the reader's own draft an owner kept to owners only is private now, not gone. */
export type AvalonDocState =
  | AvalonWorkReadState<AvalonDocDetail>
  | { readonly _tag: "private"; readonly by: string };

export function avalonDocState(
  result: AsyncResult.AsyncResult<AvalonDocDetail, unknown>,
): AvalonDocState {
  const kept = (AsyncResult.isFailure(result) ? avalonWorkFailuresOf(result.cause) : []).find(
    (error) => isAvalonChatError(error) && error.privateNow !== undefined,
  );
  if (isAvalonChatError(kept) && kept.privateNow !== undefined)
    return { _tag: "private", by: kept.privateNow.by };
  return avalonWorkReadState(result);
}

export function avalonDocExport(doc: Pick<AvalonDocDetail, "title" | "body" | "key">): {
  readonly filename: string;
  readonly text: string;
} {
  const slug = doc.title
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return { filename: `${slug === "" ? doc.key.toLowerCase() : slug}.md`, text: doc.body };
}

// Versions

export interface AvalonDocVersionView {
  readonly version: number;
  /** "Version 7", with "Current" for the latest. */
  readonly label: string;
  readonly current: boolean;
  readonly line: AvalonDocChangeLine;
  /** "Asked by you", when the agent was answering someone. */
  readonly asked: string | null;
  /** The version to compare it with; null for the first. */
  readonly previous: number | null;
  /** Rendered outside-read source on this version; null otherwise. */
  readonly afterReading: string | null;
  readonly accessibilityLabel: string;
}

export function avalonDocVersionView(
  version: AvalonDocVersion,
  latest: number,
  names: AvalonWorkNames,
  now: Date,
): AvalonDocVersionView {
  const line = avalonDocChangeLine(changeOf(version), names, now);
  const current = version.version === latest;
  const label = `Version ${version.version}`;
  const { answered } = version.provenance;
  const asked =
    answered === null ? null : `Asked by ${avalonWorkName(answered.author, names, "you")}`;
  const restored =
    version.restoredFrom === null ? null : `Brought back version ${version.restoredFrom}`;
  const afterReading = version.afterReading ?? null;
  return {
    version: version.version,
    label,
    current,
    line: restored !== null && line.summary === null ? { ...line, summary: restored } : line,
    asked,
    previous: avalonDocPrevious(version),
    afterReading,
    accessibilityLabel: [
      label,
      current ? "Current" : null,
      line.text,
      asked,
      afterReading === null ? null : `Saved after reading: ${afterReading}`,
    ]
      .filter(Boolean)
      .join(". "),
  };
}

/** "1 section changed · 4 unchanged", from what the host says differs. */
/** What to say when two versions' words read the same: a new picture or file is still a change. */
export function avalonDocSameWords(diff: {
  readonly from: { readonly file?: Pick<AvalonDocFile, "sha256"> | undefined };
  readonly to: { readonly file?: Pick<AvalonDocFile, "sha256" | "mimeType"> | undefined };
}) {
  const file = diff.to.file;
  if (file === undefined || file.sha256 === diff.from.file?.sha256) return AVALON_DOCS.noChanges;
  return file.mimeType.startsWith("image/") ? AVALON_DOCS.pictureChanged : AVALON_DOCS.fileChanged;
}

export function avalonDocDiffSummary(diff: AvalonDocDiff, sections: number): string {
  const file = diff.to.file ?? diff.from.file;
  if (file !== undefined) {
    const pages = diff.to.file?.pages;
    const size = diff.to.file?.bytes;
    return [
      `Version ${diff.from.version} to ${diff.to.version}`,
      pages == null ? null : avalonCount(pages, "page"),
      size == null ? null : `${Math.max(1, Math.round(size / 1024))} KB`,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const changed = diff.changedSections.length;
  const removed = diff.removedSections.length;
  const unchanged = Math.max(sections - changed, 0);
  return [
    changed > 0 ? `${avalonCount(changed, "section")} changed` : null,
    removed > 0 ? `${removed} removed` : null,
    `${unchanged} unchanged`,
    `${avalonCount(diff.additions, "line")} added, ${diff.deletions} removed`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export type AvalonDocRestoreOutcome =
  | { readonly _tag: "restored"; readonly doc: AvalonDocDetail }
  | { readonly _tag: "refused"; readonly text: string; readonly moved: boolean };

/** The host's answer to a restore, as the new latest version or a reason in words. */
export function avalonDocRestoreOutcome(
  result: AtomCommandResult<AvalonDocDetail, unknown>,
): AvalonDocRestoreOutcome {
  if (AsyncResult.isSuccess(result)) return { _tag: "restored", doc: result.value };
  const error = squashAtomCommandFailure(result);
  if (isAvalonChatError(error) && error.reason === "conflict")
    return {
      _tag: "refused",
      moved: true,
      text: "An agent changed this doc while you were reading. Look at the latest version, then restore again if you still want to.",
    };
  if (avalonWorkRefused(error))
    return {
      _tag: "refused",
      moved: false,
      text: "Only the person who runs this workspace can restore a version.",
    };
  if (isAvalonChatError(error) && error.reason === "not_found")
    return { _tag: "refused", moved: false, text: "That version isn't there any more." };
  // A playbook version whose settings no longer hold says why in words meant for people.
  if (
    isAvalonChatError(error) &&
    error.reason === "invalid_state" &&
    !/[a-z]+_[a-z]+/.test(error.message)
  )
    return { _tag: "refused", moved: false, text: error.message };
  return { _tag: "refused", moved: false, text: avalonFailureText(error, "Couldn't restore it.") };
}

// Changing a section by hand

/** Whether this reader changes the shown version's sections by hand: the host said so, on the latest. */
export const avalonDocCanEdit = (
  doc: Pick<AvalonDocDetail, "editable" | "version" | "latest">,
): boolean =>
  doc.editable === true &&
  doc.version.version === doc.latest.version &&
  doc.version.file === undefined;

/**
 * A doc's one Change item, the same on web and phone: by hand, on its sections, where the host lets
 * this reader; else through the doc's agent, a suggestion below the owner level.
 */
export const avalonDocChangeItem = (input: {
  readonly byHand: boolean;
  readonly ownerLevel: boolean;
}) =>
  input.byHand
    ? { by: "hand" as const, label: AVALON_DOCS.change }
    : { by: "agent" as const, label: input.ownerLevel ? AVALON_DOCS.change : AVALON_DOCS.suggest };

/**
 * What a hand edit is opened on, taken all at once: the doc, the section, its hash and its text as
 * read then. The doc may refresh while the editor is open; the save still names what was opened,
 * so a newer change to that section is refused, and one to another section is not.
 */
export interface AvalonDocEditOpened {
  readonly key: AvalonDocDetail["key"];
  readonly section: string;
  readonly title: string;
  readonly hash: string;
  /** The section's markdown as opened, heading included: the editor's starting text. */
  readonly was: string;
}

/** The section to open for a hand edit, or null when the body and the outline disagree. */
export function avalonDocEditOpen(
  doc: Pick<AvalonDocDetail, "key" | "body" | "outline">,
  section: string,
): AvalonDocEditOpened | null {
  const read = doc.outline.find((one) => one.id === section);
  const text = avalonDocSections(doc.body, doc.outline)?.find((one) => one.id === section);
  return read === undefined || text === undefined
    ? null
    : { key: doc.key, section: read.id, title: text.title, hash: read.hash, was: text.text };
}

/** What the save sends: what was opened, never the doc as it reads now. */
export const avalonDocEditInput = (
  orgId: AvalonOrgId,
  opened: AvalonDocEditOpened,
  text: string,
  clientRequestId: string,
): AvalonDocEditSectionInput => ({
  orgId,
  key: opened.key,
  section: opened.section,
  hash: opened.hash,
  text,
  clientRequestId,
});

export type AvalonDocEditOutcome =
  | { readonly _tag: "saved"; readonly doc: AvalonDocDetail }
  | { readonly _tag: "refused"; readonly text: string; readonly moved: boolean };

/** The host's answer to a hand edit: the new version, or why not in words, the typed text kept. */
export function avalonDocEditOutcome(
  result: AtomCommandResult<AvalonDocDetail, unknown>,
): AvalonDocEditOutcome {
  if (AsyncResult.isSuccess(result)) return { _tag: "saved", doc: result.value };
  const error = squashAtomCommandFailure(result);
  if (isAvalonChatError(error) && error.reason === "conflict")
    return { _tag: "refused", moved: true, text: AVALON_DOCS.editMoved };
  return {
    _tag: "refused",
    moved: false,
    text: avalonFailureText(error, AVALON_DOCS.editFailed, { gone: AVALON_DOCS.gone.title }),
  };
}

// Pointing at a part

import type { AvalonPendingRef } from "./avalonPendingRef.ts";
export {
  avalonPendingRefAtom,
  avalonPendingRefKey,
  type AvalonDocAsk,
  type AvalonPendingRef,
} from "./avalonPendingRef.ts";

/** The doc, or one of its sections, at the version on screen. */
export function avalonDocRef(
  doc: Pick<AvalonDocDetail, "key" | "title" | "version" | "outline">,
  sectionId: string | null,
): AvalonMessageRef {
  const section = sectionId === null ? undefined : doc.outline.find((s) => s.id === sectionId);
  return {
    _tag: "doc",
    key: doc.key,
    version: doc.version.version,
    section: section?.id ?? null,
    title: doc.title,
    sectionTitle:
      section === undefined ? null : section.id === "top" ? AVALON_DOCS.top : section.title,
  };
}

/** A record (invoice, task, client, project, custom entry) pointed at from the composer. */
export function avalonRecordRef(record: {
  readonly key: string;
  readonly title: string;
  readonly kind: "task" | "client" | "project" | "doc" | "entry";
  readonly number?: string | null;
}): AvalonMessageRef {
  return {
    _tag: "record",
    key: record.key,
    title: record.title,
    kind: record.kind,
    ...(record.number != null && record.number.trim() !== "" ? { number: record.number } : {}),
  };
}

/** A Space (or one of its pages) pointed at from the composer. */
export function avalonSpaceRef(space: {
  readonly space: string;
  readonly page?: string | null;
  readonly title: string;
}): AvalonMessageRef {
  return {
    _tag: "space",
    space: space.space,
    ...(space.page != null && space.page.trim() !== "" ? { page: space.page } : {}),
    title: space.title,
  };
}

/** The title the host gives any reference its reader may not see, whatever it points at. */
const AVALON_HIDDEN_REF_TITLE = "a private document";
const AVALON_HIDDEN_REF = {
  record: msg("a private record"),
  space: msg("a private Space"),
} as const;

/** "Launch plan › Pricing", "QST/26-27/014", or a Space's title; a hidden one by its kind. */
export const avalonDocRefLabel = (
  ref: AvalonMessageRef | { readonly title: string; readonly sectionTitle: string | null },
  resolve: M = mSource,
): string => {
  if ("_tag" in ref) {
    if (ref._tag !== "doc" && ref.title === AVALON_HIDDEN_REF_TITLE)
      return resolve(AVALON_HIDDEN_REF[ref._tag]);
    if (ref._tag === "record") return ref.number ?? ref.title;
    if (ref._tag === "space") return ref.title;
  }
  return ref.sectionTitle === null || ref.sectionTitle === ""
    ? ref.title
    : `${ref.title} › ${ref.sectionTitle}`;
};

export const avalonDocRefInput = (ref: AvalonMessageRef): AvalonMessageRefInput => {
  if (ref._tag === "record") return { _tag: "record", key: ref.key };
  if (ref._tag === "space")
    return {
      _tag: "space",
      space: ref.space,
      ...(ref.page === undefined ? {} : { page: ref.page }),
    };
  return {
    _tag: "doc",
    key: ref.key,
    version: ref.version,
    section: ref.section,
  };
};

export const avalonDocAskPlaceholder = (pending: AvalonPendingRef): string => {
  const about =
    pending.ref._tag === "doc"
      ? (pending.ref.sectionTitle ?? pending.ref.title)
      : avalonDocRefLabel(pending.ref);
  return pending.intent === "ask"
    ? `Ask about ${about}`
    : pending.intent === "suggest"
      ? `Say what you'd change in ${about}. The owner decides.`
      : `Say what to change in ${about}`;
};

/** The line a teammate's suggestion starts with, ready in the box for them to finish. */
export const avalonDocSuggestStarter = (
  ref: AvalonMessageRef | { readonly title: string; readonly sectionTitle: string | null },
) => `I'd like to suggest a change to ${avalonDocRefLabel(ref)}: `;

/**
 * The chat to ask about a doc in: the viewer's own with the agent that keeps it, else with the
 * agent that last wrote it. Null when neither has one, such as a doc a person keeps.
 */
export function avalonDocChat(
  chats: ReadonlyArray<AvalonChatSummary>,
  doc: { readonly owner: AvalonWorkPrincipal; readonly latest: AvalonDocVersion },
  me: AvalonPersonId | null,
): { readonly chatId: AvalonChatId; readonly agentId: string } | null {
  const by = doc.latest.provenance.by;
  const wanted = [doc.owner, by].flatMap((who) => (who._tag === "agent" ? [who.agentId] : []));
  for (const agentId of wanted) {
    const chat = chats.find(
      (held) =>
        held.kind === "direct" &&
        held.members.some(
          (member) => member.principal._tag === "agent" && member.principal.agentId === agentId,
        ) &&
        held.members.some(
          (member) =>
            member.principal._tag === "person" && (me === null || member.principal.personId === me),
        ),
    );
    if (chat !== undefined) return { chatId: chat.chatId, agentId };
  }
  return null;
}

// The card in chat

const decodeDocCard = Schema.decodeUnknownOption(AvalonDocCardState);

export interface AvalonDocCardView {
  readonly orgId: AvalonOrgId;
  readonly widgetId: AvalonWidget["widgetId"];
  readonly chatId: AvalonChatId;
  readonly key: string;
  readonly title: string;
  readonly version: number;
  readonly change: Change;
  /** The version before, for "See changes"; null for a new doc. */
  readonly previousVersion: number | null;
  /** One draft an agent wrote, with its text and where it goes up; null for any other doc. */
  readonly draft: AvalonDocCardDraft | null;
  /** Present when this version is a generated/attached file (e.g. an invoice PDF). */
  readonly file: AvalonDocFile | null;
}

export function avalonDocCardView(widget: AvalonWidget): AvalonDocCardView | null {
  const state = Option.getOrNull(decodeDocCard(widget.state));
  if (state === null) return null;
  return {
    orgId: widget.orgId,
    widgetId: widget.widgetId,
    chatId: widget.chatId,
    draft: state.draft ?? null,
    file: state.file ?? null,
    key: state.key,
    title: state.title,
    version: state.version,
    change: state.change,
    previousVersion: state.previousVersion,
  };
}

/** What a draft's card offers its reader: the text to copy, Send to, and what Avalon can't do. */
export interface AvalonDocCardDraftView {
  /** The draft as clean text, without the markdown marks (Copy text). */
  readonly copyText: string;
  /**
   * Set when the card holds only a long draft's opening: the line saying so, and the doc version
   * whose whole text Copy text fetches instead of `copyText`.
   */
  readonly long?: { readonly line: string; readonly version: number };
  /** The "Send to" button's label, or null when this reader has nothing to send up. */
  readonly sendTo: string | null;
  /** That it went up, and to whom, once sent; or that its owner asked for changes first. */
  readonly sent: string | null;
  /** Why Avalon can't post it, and who can fix that. */
  readonly noAccount: string | null;
}

/**
 * A draft card for its reader: Copy text for everyone; Send to only for the teammate whose own
 * draft it is, until sent, while they may still write in that chat. The owner and a co-owner
 * have nothing to send up, so Copy text only.
 */
export function avalonDocCardDraft(
  card: Pick<AvalonDocCardView, "draft" | "key">,
  ownerLevel: boolean,
  readOnly: boolean,
): AvalonDocCardDraftView | null {
  const { draft } = card;
  if (draft === null) return null;
  const changed =
    draft.changed !== undefined &&
    (draft.changesFirst === undefined || draft.changed.at > draft.changesFirst.at);
  return {
    copyText: avalonDocCopyText(
      draft.whole === undefined ? draft.text : avalonDraftOpeningOf(draft.text, card.key),
    ),
    ...(draft.whole === undefined
      ? {}
      : { long: { line: AVALON_DOCS.longDraft, version: draft.whole.version } }),
    sendTo:
      draft.sendTo === undefined || draft.sent !== undefined || ownerLevel || readOnly
        ? null
        : AVALON_DOCS.sendTo(draft.sendTo.name),
    sent:
      draft.sent === undefined
        ? changed
          ? AVALON_DOCS.changedSinceSent
          : draft.changesFirst === undefined
            ? null
            : AVALON_DOCS.changesFirst(draft.changesFirst.name)
        : draft.sent.held === true
          ? AVALON_DOCS.sentHeld(draft.sent.name)
          : AVALON_DOCS.sentTo(draft.sent.name),
    noAccount:
      draft.noAccount === undefined
        ? null
        : AVALON_DOCS.noAccount(
            draft.noAccount.service,
            ownerLevel ? null : draft.noAccount.by.name,
          ),
  };
}

/** What a long draft's Copy text came to: the whole version's text to copy, or why not. */
export function avalonDocWholeCopy(
  result: AtomCommandResult<Pick<AvalonDocDetail, "body">, unknown>,
): { readonly text: string } | { readonly problem: string } {
  return AsyncResult.isSuccess(result)
    ? { text: avalonDocCopyText(result.value.body) }
    : { problem: AVALON_DOCS.copyFailed };
}

/** What a "Send to" tap came to: nothing to say once sent (the card says it), else why not. */
export function avalonDocSendUpProblem(result: AtomCommandResult<unknown, unknown>): string | null {
  if (AsyncResult.isSuccess(result)) return null;
  return avalonFailureText(squashAtomCommandFailure(result), AVALON_DOCS.sendFailed, {
    gone: AVALON_DOCS.gone.title,
  });
}

/** A made file's card: its pages and size, and the pill saying which version it is. */
export interface AvalonDocFileFacts {
  /** "2 pages · 142 KB"; the size alone when its pages weren't counted. */
  readonly facts: string;
  /** "Draft · v1", "Issued · QST/26-27/014", or "v2" for a file that is neither. */
  readonly badge: string;
}

export function avalonDocFileFacts(
  file: Pick<AvalonDocFile, "bytes" | "pages" | "number" | "draft">,
  version: number,
  resolve: M = mSource,
): AvalonDocFileFacts {
  const size = avalonFileSize(file.bytes, resolve);
  const pages =
    file.pages === null
      ? null
      : resolve(
          msg`${plural(
            { count: file.pages },
            {
              one: part`${{ count: file.pages }} page`,
              other: part`${{ count: file.pages }} pages`,
            },
          )}`,
        );
  return {
    facts: pages === null ? size : `${pages} · ${size}`,
    // A draft can carry the number it will get: it is issued only once it stops being a draft.
    badge: file.draft
      ? resolve(msg`Draft · v${{ version }}`)
      : file.number !== null
        ? resolve(msg`Issued · ${{ number: file.number }}`)
        : resolve(msg`v${{ version }}`),
  };
}

export const AVALON_DOC_FILE_COPY = {
  download: msg({ context: "verb, saves a file from a chat card" })`Download`,
  share: msg({ context: "verb, shares a file from a chat card" })`Share`,
  downloadFailed: msg("Couldn't download this file."),
  shareFailed: msg("Couldn't share this file."),
  newer: msg("Newer version available"),
  openLatest: msg({ context: "opens the newest version of a file" })`Open latest`,
} as const;

/**
 * The newest version, when the reader's own doc read says it is past the one this card pins.
 * The card keeps its own file: this only offers the newer one beside it.
 */
export function avalonDocNewerVersion(
  card: Pick<AvalonDocCardView, "version">,
  read: { readonly latest: Pick<AvalonDocVersion, "version">; readonly version: AvalonDocVersion },
): { readonly version: number; readonly file: AvalonDocFile | null } | null {
  if (read.latest.version <= card.version) return null;
  // Read without a version, the doc's `version` is its latest.
  return {
    version: read.latest.version,
    file: read.version.version === read.latest.version ? (read.version.file ?? null) : null,
  };
}

/** A card names agents only, and the chat knows those by id. */
export function avalonDocCardLine(
  card: AvalonDocCardView,
  agentNames: ReadonlyMap<string, string>,
  now: Date,
): AvalonDocChangeLine {
  return avalonDocChangeLine(
    card.change,
    { people: new Map(), agents: agentNames, me: null, zone: null },
    now,
  );
}

// Search

const KIND_LABEL: Record<AvalonSearchKind, string> = {
  work: "Task",
  clients: "Client",
  contacts: "Contact",
  projects: "Project",
  docs: "Doc",
  invoices: "Invoice",
  quotes: "Quote",
  expenses: "Expense",
  receipts: "Receipt",
  memory: "Remembered",
};

export interface AvalonSearchHitView {
  readonly id: string;
  readonly key: string;
  readonly kind: AvalonSearchKind;
  readonly kindLabel: string;
  /** The record's identifier as the server sent it ("W-12"); null for what memory keeps. */
  readonly identifier: string | null;
  readonly title: string;
  readonly snippet: string | null;
  /** The doc section the words are in, to open it there. */
  readonly section: { readonly id: string; readonly title: string } | null;
  /** A contact's client, whose page opens for it; null for anything else or from an older host. */
  readonly clientKey: string | null;
  readonly private: boolean;
  /** "Closed" for an entry, "Deleted" for a doc; null while it is live. */
  readonly closed: string | null;
  readonly accessibilityLabel: string;
}

type AvalonRecordKind = Exclude<
  Extract<AvalonMessageLinkTarget, { readonly _tag: "record" }>["kind"],
  "record"
>;

const SEARCH_HIT_RECORD: Record<Exclude<AvalonSearchKind, "memory">, AvalonRecordKind> = {
  work: "task",
  contacts: "task",
  clients: "client",
  projects: "project",
  docs: "doc",
  invoices: "entry",
  quotes: "entry",
  expenses: "entry",
  receipts: "entry",
};

/**
 * The record a search hit opens, a doc at the section found; each app turns it into its own page.
 * Null for memory, which opens where the owner keeps it.
 */
export function avalonSearchHitRecord<K extends string>(hit: {
  readonly kind: AvalonSearchKind;
  readonly key: K;
  readonly section: { readonly id: string } | null;
  readonly clientKey: K | null;
}): { readonly kind: AvalonRecordKind; readonly key: K; readonly section: string | null } | null {
  if (hit.kind === "memory") return null;
  // A contact has no page of its own: its client's opens.
  if (hit.kind === "contacts" && hit.clientKey !== null)
    return { kind: "client", key: hit.clientKey, section: null };
  const kind = SEARCH_HIT_RECORD[hit.kind];
  return { kind, key: hit.key, section: kind === "doc" ? (hit.section?.id ?? null) : null };
}

/** A snippet is a cut of the source: read as a line of prose, its markdown marks are noise. */
const snippetText = (snippet: string) =>
  snippet
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(^|\s)#{1,6}\s+/g, "$1")
    .replace(/(^|\s)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/g, "$1· ")
    .replace(/(^|[\s|]):?-{2,}:?(?=$|[\s|])/g, "$1")
    .replace(/\|/g, " ")
    .replace(/\*\*|__|~~|`/g, "")
    .replace(/\s+/g, " ")
    .replace(/^(?:· )+/, "")
    .replace(/(?:· )+(?=·)/g, "")
    .trim();

const namesKey = (asked: string, key: string) =>
  asked
    .toUpperCase()
    .split(/[^A-Z0-9/-]+/)
    .includes(key.toUpperCase());

/**
 * `shell` names a client in the company's own word for Clients. `asked` is the search's words,
 * given by the phone: there a record's key (W-7, C-2) shows only when they name it, since its
 * narrow rows read by title. Without `asked` (the web's wider rows) the key always shows.
 */
export function avalonSearchHit(
  hit: AvalonSearchHit,
  shell?: AvalonShell | null,
  asked?: string,
): AvalonSearchHitView {
  const text = snippetText(hit.snippet);
  const snippet = text === hit.title ? "" : text;
  const section =
    hit.section === undefined || hit.section.id === "top"
      ? null
      : { id: hit.section.id, title: hit.section.title };
  const closed = !hit.closed ? null : hit.kind === "docs" ? AVALON_DOCS.archived : "Closed";
  // A memory hit's key is a memory item id, not something a person can type back.
  const identifier =
    hit.kind !== "memory" && (asked === undefined || namesKey(asked, hit.key)) ? hit.key : null;
  const kindLabel =
    hit.bankTransaction === true
      ? "Bank transaction"
      : hit.kind === "work" && avalonIsDealKey(hit.key)
        ? "Deal"
        : hit.kind === "clients"
          ? avalonSectionNamed(shell, KIND_LABEL.clients)
          : KIND_LABEL[hit.kind];
  return {
    id: `${hit.recordId}:${hit.section?.id ?? ""}`,
    key: hit.key,
    kind: hit.kind,
    kindLabel,
    identifier,
    title: hit.title,
    snippet: snippet === "" ? null : snippet,
    section,
    clientKey: hit.client ?? null,
    // Everything memory keeps is the owner level's; only an entry's own label reads as private.
    private: hit.sensitive && hit.kind !== "memory",
    closed,
    accessibilityLabel: [
      `${kindLabel}: ${hit.title}`,
      section?.title ?? null,
      snippet === "" ? null : snippet,
      identifier,
      hit.sensitive && hit.kind !== "memory" ? "Private" : null,
      closed,
    ].reduce<string>(
      (said, part) =>
        part === null || part === ""
          ? said
          : said === ""
            ? part
            : `${said}${/[.!?…]$/.test(said) ? " " : ". "}${part}`,
      "",
    ),
  };
}

export interface AvalonSearchState {
  readonly text: string;
  readonly closed: boolean;
  /** Null before anything was asked. */
  readonly hits: ReadonlyArray<AvalonSearchHit> | null;
  /** Chat messages, from a search that asks for them and a host that finds them. */
  readonly messages: ReadonlyArray<AvalonSearchMessageHit>;
  /** The words `hits` answer. */
  readonly answered: string;
  readonly loading: boolean;
  /** Why the last search failed, said through `avalonFailure`; null when it didn't. */
  readonly failed: { readonly cause: unknown } | null;
}

export const AVALON_SEARCH_INITIAL: AvalonSearchState = {
  text: "",
  closed: false,
  hits: null,
  messages: [],
  answered: "",
  loading: false,
  failed: null,
};

export const AVALON_SEARCH_MESSAGES = msg("Messages");

export type AvalonSearchCategoryId = "tasks" | "people" | "files" | "money" | "memory" | "messages";

export interface AvalonSearchCategoryGroup {
  readonly id: AvalonSearchCategoryId;
  readonly label: string;
  readonly hits: ReadonlyArray<AvalonSearchHitView>;
  readonly messages: ReadonlyArray<AvalonSearchMessageRow>;
  readonly count: number;
}

const SEARCH_CATEGORY_OF_KIND: Record<
  AvalonSearchKind,
  Exclude<AvalonSearchCategoryId, "messages">
> = {
  work: "tasks",
  clients: "people",
  contacts: "people",
  projects: "people",
  docs: "files",
  invoices: "money",
  quotes: "money",
  expenses: "money",
  receipts: "money",
  memory: "memory",
};

const SEARCH_CATEGORY_ORDER: ReadonlyArray<AvalonSearchCategoryId> = [
  "tasks",
  "people",
  "files",
  "money",
  "memory",
  "messages",
];

/** Groups search hits and messages into scannable categories, omitting empty ones. */
export function avalonSearchCategoryGroups(
  hits: ReadonlyArray<AvalonSearchHitView>,
  messages: ReadonlyArray<AvalonSearchMessageRow>,
  shell?: AvalonShell | null,
  resolve: M = mSource,
): ReadonlyArray<AvalonSearchCategoryGroup> {
  const buckets = new Map<
    Exclude<AvalonSearchCategoryId, "messages">,
    Array<AvalonSearchHitView>
  >();
  for (const hit of hits) {
    const id = SEARCH_CATEGORY_OF_KIND[hit.kind];
    const list = buckets.get(id);
    if (list === undefined) buckets.set(id, [hit]);
    else list.push(hit);
  }
  const labels: Record<AvalonSearchCategoryId, string> = {
    tasks: resolve(msg("Tasks")),
    people: avalonSectionNamed(shell, resolve(msg("People & Clients"))),
    files: resolve(msg("Files & Docs")),
    money: resolve(msg("Money")),
    memory: resolve(msg("Memory")),
    messages: resolve(AVALON_SEARCH_MESSAGES),
  };
  const groups: Array<AvalonSearchCategoryGroup> = [];
  for (const id of SEARCH_CATEGORY_ORDER) {
    if (id === "messages") {
      if (messages.length > 0)
        groups.push({ id, label: labels[id], hits: [], messages, count: messages.length });
      continue;
    }
    const items = buckets.get(id);
    if (items !== undefined && items.length > 0)
      groups.push({ id, label: labels[id], hits: items, messages: [], count: items.length });
  }
  return groups;
}

export interface AvalonSearchMessageRow {
  readonly id: string;
  readonly chatId: AvalonChatId;
  readonly messageId: string;
  readonly excerpt: string;
  /** "Zoya · Chief of staff · 7 Nov". */
  readonly meta: string;
  readonly accessibilityLabel: string;
}

/** A message search found: who said it, in which chat, when, and the words around the match. */
export function avalonSearchMessageRow(
  hit: AvalonSearchMessageHit,
  resolve: M = mSource,
  now?: Date,
): AvalonSearchMessageRow {
  const author = hit.mine === true ? resolve(msg("You")) : hit.author;
  const meta = [
    author,
    // A direct chat is named after the one who wrote it.
    ...(hit.chat === author ? [] : [hit.chat]),
    formatAvalonTime(new Date(hit.at), now),
  ].join(" · ");
  const excerpt = snippetText(hit.excerpt);
  return {
    id: `message:${hit.messageId}`,
    chatId: hit.chatId,
    messageId: hit.messageId,
    excerpt,
    meta,
    accessibilityLabel: `${meta}. ${excerpt}`,
  };
}

/** Hits a search asks for: the host's own default, said so the box knows when it was cut. */
export const AVALON_SEARCH_LIMIT = 20;

/** The last line under hits that filled the ask; null when every match came. */
export const avalonSearchFull = (state: AvalonSearchState): string | null =>
  state.hits !== null && state.hits.length >= AVALON_SEARCH_LIMIT
    ? AVALON_SEARCH.narrow(AVALON_SEARCH_LIMIT)
    : null;
const AVALON_SEARCH_MAX = 200;

export const avalonSearchNothing = (text: string, scope: AvalonViewerScope = AVALON_SCOPE_ALL) => ({
  title: scope.all ? "Nothing found" : "Nothing you can see matches",
  detail: `Nothing ${scope.all ? "" : "you can see "}matches “${text.trim()}”. Try fewer or different words.`,
});

/**
 * One search box: asks once typing pauses, and only the latest words' answer is kept, so a slow
 * earlier answer never lands over a newer one.
 */
export function createAvalonSearch(options: {
  readonly read: (input: {
    readonly text: string;
    readonly closed: boolean;
    readonly limit: number;
  }) => Promise<AtomCommandResult<AvalonSearchResult, unknown>>;
  readonly onChange: (state: AvalonSearchState) => void;
  /** Runs `run` after `ms`; returns its cancel. */
  readonly schedule: (run: () => void, ms: number) => () => void;
}) {
  let state = AVALON_SEARCH_INITIAL;
  let generation = 0;
  let cancel: (() => void) | null = null;
  const set = (patch: Partial<AvalonSearchState>) => {
    state = { ...state, ...patch };
    options.onChange(state);
  };
  const ask = async () => {
    const mine = ++generation;
    const text = state.text.trim().slice(0, AVALON_SEARCH_MAX);
    const result = await options.read({ text, closed: state.closed, limit: AVALON_SEARCH_LIMIT });
    if (mine !== generation) return;
    if (AsyncResult.isSuccess(result))
      set({
        hits: result.value.hits,
        messages: result.value.messages ?? [],
        answered: text,
        loading: false,
        failed: null,
      });
    // Refused now: what an earlier, allowed search found must not stay on screen under the error.
    else if (avalonFailure(result, "").kind === "refused")
      set({ hits: null, messages: [], answered: "", loading: false, failed: { cause: result } });
    else set({ loading: false, failed: { cause: result } });
  };
  const stop = () => {
    cancel?.();
    cancel = null;
    generation++;
  };
  const queue = (ms: number) => {
    stop();
    if (state.text.trim() === "") {
      set({ hits: null, messages: [], answered: "", loading: false, failed: null });
      return;
    }
    set({ loading: true, failed: null });
    cancel = options.schedule(() => {
      cancel = null;
      void ask();
    }, ms);
  };
  return {
    setText: (text: string) => {
      if (text === state.text) return;
      set({ text });
      queue(AVALON_TYPING_PAUSE_MS);
    },
    setClosed: (closed: boolean) => {
      if (closed === state.closed) return;
      set({ closed });
      queue(0);
    },
    retry: () => queue(0),
    // Back must re-read under current permissions, even when that next read fails.
    suspend: () => {
      stop();
      set({ hits: null, messages: [], answered: "", loading: false, failed: null });
    },
    dispose: stop,
    // A box mounted again, as React does once in development, asks again for words left waiting.
    resume: () => {
      if (state.loading) queue(0);
    },
  };
}

/** A text doc laid out as a PDF by the report recipe; null for a doc that is already a file. */
export function avalonDocPdfInput(
  orgId: AvalonOrgId,
  doc: AvalonDocDetail,
  clientRequestId: string,
): AvalonDocRenderInput | null {
  if (doc.version.file !== undefined) return null;
  return { orgId, recipe: "report", doc: doc.key, title: doc.title.slice(0, 120), clientRequestId };
}
