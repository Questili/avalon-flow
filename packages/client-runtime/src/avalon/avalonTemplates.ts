// oxlint-disable effecttsgo/global-date -- Pure view helpers format host ISO times for React render, outside an Effect runtime.
import type {
  AvalonDocDetail,
  AvalonListDefinition,
  AvalonRecipe,
  AvalonRecordDetail,
} from "@t3tools/contracts";

import { avalonListName } from "./avalonLists.ts";
import { formatAvalonTime } from "./avalonScreenState.ts";
import { avalonWorkActorName, type AvalonWorkNames } from "./avalonWork.ts";

/** Web Settings: one row per template, each opening what can be done with it. */
export const AVALON_TEMPLATES_SETTINGS = {
  detail: "How Avalon Flow makes your documents.",
  open: (title: string) => `Open template: ${title}`,
  done: "Done",
  privateLabel: "Keep what it makes private",
  usedFor: (list: string) => `Used for ${list.toLowerCase()}`,
};

export const AVALON_TEMPLATES = {
  loadFailed: "Couldn't load your templates",
  title: "Templates",
  detail:
    "How Avalon Flow makes your documents. Agents write them; you can preview, undo or ask for changes.",
  empty: "No templates yet. Ask an agent to set one up.",
  preview: "Preview",
  previewing: "Making a preview…",
  previewFailed: "That template made no file to preview.",
  undo: "Undo last change",
  undoTitle: "Undo this template's last change?",
  undoDetail: "It goes back to how it was before. You can undo the undo.",
  undone: "Undone.",
  removed: "Undone. That change made this template, so it's gone until you undo again.",
  private: "Private",
  privateDetail: "What it makes is marked private, so only you and your own chats see it.",
  alwaysPrivateDetail: "Everything it makes is private, so only you and your own chats see it.",
  clearPrivate: "Mark as not private",
  clearTitle: "Mark this template as not private?",
  clearDetail: "Documents it makes from now on are no longer marked private because of it.",
  cleared: "No longer marked private.",
  setPrivate: "Mark as private",
  setTitle: "Mark this template as private?",
  setDetail:
    "Documents it makes from now on are private: only you see them, and agents only in your own chats.",
  set: "Marked private.",
  isDefault: (list: string) => `Used for ${list.toLowerCase()}`,
  pickFor: (list: string) => `Use for ${list.toLowerCase()}`,
  defaultSet: (list: string) => `Avalon Flow now makes ${list.toLowerCase()} with this template.`,
  askChange: "Change how invoices look",
  askChangeDraft: "I'd like to change how our invoices look: ",
  noPreviewEntry: "Preview needs an entry. Open one from its list and use Make invoice there.",
};

export interface AvalonTemplateView {
  readonly name: string;
  readonly title: string;
  readonly description: string | null;
  readonly changed: string;
  readonly labelled: boolean;
  /** Its own front matter makes what it makes private, so no mark can raise or lower that. */
  readonly alwaysPrivate: boolean;
  /** The one its list's documents are made with unless another is picked. */
  readonly isDefault: boolean;
  readonly commit: string;
  /** A template that needs an entry can only be previewed from one. */
  readonly forEntry: boolean;
  readonly canUndo: boolean;
}

export interface AvalonTemplateGroup {
  readonly list: string | null;
  readonly title: string;
  readonly templates: ReadonlyArray<AvalonTemplateView>;
}

const changedBy = (recipe: AvalonRecipe, names: AvalonWorkNames) =>
  recipe.changedBy._tag === "starter"
    ? "Avalon Flow's starter"
    : recipe.changedBy._tag === "agent"
      ? avalonWorkActorName({ _tag: "agent", agentId: recipe.changedBy.agentId }, names)
      : avalonWorkActorName({ _tag: "person", personId: recipe.changedBy.personId }, names);

/** The template a list's documents are made with: its default, else the first there is. */
export const avalonDefaultTemplate = <T extends Pick<AvalonRecipe, "default">>(
  templates: ReadonlyArray<T>,
): T | null => templates.find((one) => one.default === true) ?? templates[0] ?? null;

/** Templates by what they make, invoices first, each with who changed it last and when. */
export function avalonTemplateGroups(
  recipes: ReadonlyArray<AvalonRecipe>,
  names: AvalonWorkNames,
  now: Date,
  lists: ReadonlyArray<Pick<AvalonListDefinition, "list" | "name">> = [],
): ReadonlyArray<AvalonTemplateGroup> {
  const groups = new Map<string | null, AvalonTemplateView[]>();
  for (const recipe of recipes) {
    const by = changedBy(recipe, names);
    const view: AvalonTemplateView = {
      name: recipe.name,
      title: recipe.title.trim() === "" ? recipe.name : recipe.title,
      description: recipe.description.trim() === "" ? null : recipe.description.trim(),
      changed:
        recipe.changedAt === null
          ? by
          : `Changed by ${by}, ${formatAvalonTime(new Date(recipe.changedAt), now)}`,
      labelled: recipe.labelled === true,
      alwaysPrivate: recipe.sensitive,
      isDefault: recipe.default === true,
      commit: recipe.commit,
      forEntry: recipe.list !== null,
      canUndo: recipe.changedBy._tag !== "starter",
    };
    groups.set(recipe.list, [...(groups.get(recipe.list) ?? []), view]);
  }
  const order = (list: string | null) =>
    list === "invoices" ? 0 : list === "receipts" ? 1 : list === null ? 3 : 2;
  return [...groups.entries()]
    .sort(([a], [b]) => order(a) - order(b) || String(a).localeCompare(String(b)))
    .map(([list, templates]) => ({
      list,
      title: list === null ? "Other documents" : avalonListName(list, lists),
      templates,
    }));
}

export const AVALON_NOTES = {
  earlier: (count: number) => (count === 1 ? "1 earlier version" : `${count} earlier versions`),
  first: "First version",
  restore: "Restore",
  restoreTitle: "Restore this version of the notes?",
  restoreDetail:
    "It replaces the notes now, as a new change. The current notes stay in the history.",
};

export interface AvalonNotesVersion {
  readonly key: string;
  readonly text: string;
  /** "Finance, 7 Nov"; null for the first version, which came before the kept history. */
  readonly by: string | null;
}

/**
 * Earlier versions of an entry's notes, newest first, from its history. The current notes are
 * not among them; an empty version is skipped as there is nothing to bring back.
 */
export function avalonNotesVersions(
  item: Pick<AvalonRecordDetail, "changes" | "notes">,
  names: AvalonWorkNames,
  now: Date,
): ReadonlyArray<AvalonNotesVersion> {
  const edits = item.changes.flatMap((change) =>
    change.fields
      .filter((field) => field.field === "notes")
      .map((field) => ({ change, from: field.from, to: field.to })),
  );
  const versions: AvalonNotesVersion[] = edits.slice(1).map(({ change, to }) => ({
    key: String(change.seq),
    text: to ?? "",
    by: `${avalonWorkActorName(change.by, names)}, ${formatAvalonTime(new Date(change.at), now)}`,
  }));
  const first = edits.at(-1);
  if (first !== undefined) versions.push({ key: "first", text: first.from ?? "", by: null });
  const current = item.notes.trim();
  return versions.filter((version) => {
    const text = version.text.trim();
    return text !== "" && text !== current;
  });
}

/**
 * The doc menu's way to raise or lower its private label; none while its client's label holds it.
 * A teammate's draft is named: raising takes it from them, lowering gives it back.
 */
export function avalonDocLabelAction(doc: {
  readonly sensitive: boolean;
  readonly sensitiveInherited?: true | undefined;
  readonly kindLabel?: AvalonDocDetail["kindLabel"];
  readonly draftOf?: AvalonDocDetail["draftOf"];
  readonly readers?: AvalonDocDetail["readers"];
}) {
  if (doc.sensitiveInherited === true || doc.readers === "draft") return null;
  const reader = doc.kindLabel?.reader;
  // The teammate it is drafted for: while they read it, under its kind's label or none, or not now.
  const keeps = reader !== undefined && reader.you !== true ? reader.name : doc.draftOf?.name;
  if (keeps !== undefined && (!doc.sensitive || reader !== undefined))
    return {
      sensitive: true,
      label: "Keep to owners only",
      title: "Keep this doc to owners only?",
      detail: `${keeps} won't be able to read it any more, and will see that you kept it to owners only. Only owners will read it, and agents only in your own chats.`,
    };
  if (keeps !== undefined)
    return {
      sensitive: false,
      label: `Let ${keeps} read it again`,
      title: `Let ${keeps} read this doc again?`,
      detail: `${keeps} will read it again, and it won't be private any more. Agents can't do this; only you can.`,
    };
  return doc.sensitive
    ? {
        sensitive: false,
        label: "Mark as not private",
        title: "Mark this doc as not private?",
        detail:
          "Your team and its agents will be able to read it. Agents can't do this; only you can.",
      }
    : {
        sensitive: true,
        label: "Mark as private",
        title: "Mark this doc as private?",
        detail: "Only owners will be able to read it, and agents only in your own chats.",
      };
}

/** Whether the notes were ever changed, so cleared notes still offer their earlier versions. */
export const avalonHasNotesHistory = (item: Pick<AvalonRecordDetail, "changes">) =>
  item.changes.some((change) => change.fields.some((field) => field.field === "notes"));
