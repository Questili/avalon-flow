import type {
  KinAttachment,
  KinEngineColumn,
  KinEngineDoable,
  KinEngineFile,
  KinEngineListBlock,
  KinEngineRow,
} from "@t3tools/contracts";
import type { M } from "gt-i18n";

/**
 * What `spaceLook` decides and an app draws. A look names a role ("late", "near"), never a colour,
 * size or font: each app maps the roles to its own components. All text is ready to show.
 */
export interface KinLookContext {
  /** Now, in epoch milliseconds. */
  readonly now: number;
  /** The company's time zone, which decides what "today" is. */
  readonly zone?: string | undefined;
  readonly locale?: string | undefined;
  /** Currencies written with every decimal here, since an amount beside them has some (`kinEvenMoney`). */
  readonly cents?: ReadonlySet<string> | undefined;
  /** The app's message resolver (`useMessages()`); the source text when left out. */
  readonly m?: M | undefined;
}

/**
 * `late` its day passed; `near` one step from a limit; `active` under way; `done` finished, well or
 * not; `quiet` blank, or something this person can't open.
 */
export type KinLookTone = "plain" | "active" | "near" | "late" | "done" | "quiet";

export type KinCellRole =
  | "title"
  | "text"
  | "longText"
  | "phone"
  | "email"
  | "address"
  | "web"
  | "person"
  | "date"
  | "time"
  | "link"
  | "choice"
  | "amount"
  | "number"
  | "yesno"
  | "file";

export interface KinCellPart {
  readonly id: string | null;
  readonly text: string;
  /** What Files says of it, when this is a file. */
  readonly file?: KinEngineFile;
  /** Sent from this device and not on the record yet. */
  readonly upload?: KinAttachment;
}
/** One value of a record, as text and as what it is. */
export interface KinCellLook {
  readonly name: string;
  readonly label: string;
  readonly role: KinCellRole;
  /** Null when blank. */
  readonly text: string | null;
  readonly tone: KinLookTone;
  /** Each person, linked record or file. A linked record this person can't open has a null id. */
  readonly parts: ReadonlyArray<KinCellPart>;
  readonly column: KinEngineColumn;
}

/** What a list's rows start with. Chosen once for the list, from the definition. */
export type KinLookLeadKind = "entry" | "time" | "tick" | "level" | "stage" | "file" | "name";
export type KinRowLead =
  /** A ledger's date. */
  | { readonly _tag: "date"; readonly text: string }
  | { readonly _tag: "time"; readonly text: string; readonly minutes: number | null }
  /** A circle that runs `run`; null when this person can't, or when a tap has to ask first. */
  | { readonly _tag: "tick"; readonly on: boolean; readonly run: KinEngineDoable | null }
  /** How much of a whole is used up, from 0 to 1. `dots` when it is a whole number up to 12. */
  | {
      readonly _tag: "level";
      readonly share: number;
      readonly dots: { readonly on: number; readonly of: number } | null;
      readonly text: string;
      readonly tone: KinLookTone;
    }
  /** Which step of how many. */
  | {
      readonly _tag: "stage";
      readonly text: string;
      readonly step: number;
      readonly of: number;
      readonly tone: KinLookTone;
    }
  | { readonly _tag: "file"; readonly files: ReadonlyArray<KinCellPart> }
  | { readonly _tag: "none" };

export interface KinRowLook {
  readonly id: string;
  readonly row: KinEngineRow;
  readonly lead: KinRowLead;
  readonly title: string;
  /** At most three, most important first; the last gives way first when there is no room. */
  readonly second: ReadonlyArray<KinCellLook>;
  /** At the end of the row, never cut. */
  readonly trailing: KinCellLook | null;
  readonly tone: KinLookTone;
  /** What a late row says about it: the definition's own word where it has one. */
  readonly late: string | null;
  /** The list's `columns` in order, for a table. */
  readonly cells: ReadonlyArray<KinCellLook>;
  /** What this person may do to this record now. */
  readonly can: ReadonlyArray<KinEngineDoable>;
  /** The whole row as one sentence for a screen reader. */
  readonly spoken: string;
}

export type KinListView = KinEngineListBlock["views"][number];
export interface KinLaneLook {
  /** Null holds the records with this field blank. */
  readonly value: string | null;
  readonly label: string;
  readonly count: number;
  readonly total: string | null;
  readonly rows: ReadonlyArray<KinRowLook>;
  /** Finished stages: shown in the last lane's header as "1 Dropped", opened by a tap. */
  readonly folded: boolean;
}
export interface KinActionsLook {
  /** The one button that stands out; null when nothing should. */
  readonly main: KinEngineDoable | null;
  readonly more: ReadonlyArray<KinEngineDoable>;
}
export interface KinListLook {
  readonly _tag: "list";
  readonly id: string;
  readonly label: string;
  readonly block: KinEngineListBlock;
  /** The other Space this comes from. */
  readonly from: string | null;
  readonly lead: KinLookLeadKind;
  readonly view: KinListView;
  readonly views: ReadonlyArray<KinListView>;
  /** Enough columns for a table where there is room; rows on a phone. */
  readonly table: boolean;
  /** What the rows' title shows, for a table's first heading; null when the title is no column. */
  readonly titleColumn: KinEngineColumn | null;
  /** The rest, matching each row's `cells`. */
  readonly columns: ReadonlyArray<KinEngineColumn>;
  /** What its rows end with, though a row with nothing there ends with another amount it has. */
  readonly ends: KinEngineColumn | null;
  /** Left out because every record has the same value; said once, above the list. */
  readonly same: ReadonlyArray<KinCellLook>;
  readonly rows: ReadonlyArray<KinRowLook>;
  /** For a board, or grouped rows. Empty when the list has nothing to group by. */
  readonly lanes: ReadonlyArray<KinLaneLook>;
  /** Adds one of these. The page's own main button may be the same. */
  readonly add: KinEngineDoable | null;
  readonly count: number;
  readonly total: string | null;
  readonly empty: string;
  readonly next: string | null;
}
export interface KinFigureLook {
  readonly name: string;
  readonly label: string;
  /** Null when there is nothing to show yet. */
  readonly text: string | null;
  /** Each currency on its own, for a place too narrow for all of them. */
  readonly each: ReadonlyArray<string>;
  readonly period: string | null;
  /** Says that it leaves out records whose value is hidden from this person. */
  readonly partly: string | null;
  /** It counts something late, and there is some now. */
  readonly late: boolean;
  readonly from: string | null;
  readonly spoken: string;
}
export interface KinFiguresLook {
  readonly _tag: "figures";
  readonly id: string;
  /** A phone shows the first three. */
  readonly items: ReadonlyArray<KinFigureLook>;
}
export interface KinBarLook {
  readonly key: string;
  readonly label: string;
  readonly text: string;
  /** Of the largest in the block, from -1 to 1. */
  readonly share: number;
  readonly spoken: string;
}
export interface KinBarsLook {
  readonly _tag: "bars";
  readonly id: string;
  readonly label: string;
  /** One per figure and currency, since two currencies can't share a scale. */
  readonly series: ReadonlyArray<{
    readonly name: string;
    readonly label: string;
    readonly total: string | null;
    readonly bars: ReadonlyArray<KinBarLook>;
  }>;
}
export interface KinRecordLook {
  readonly _tag: "record";
  readonly id: string;
  readonly row: KinEngineRow;
  /** What it says. A blank this person can't fill, and what the page leads with, are left out. */
  readonly fields: ReadonlyArray<KinCellLook>;
  /** Blanks to fill, and what was worked out to be nothing: a tap away. */
  readonly folded: ReadonlyArray<KinCellLook>;
}
/**
 * Lists that are ways in to one place, such as Mine and Team: one shows at a time, under one search.
 */
export interface KinTabsLook {
  readonly _tag: "tabs";
  readonly id: string;
  /** The list the page opens on. */
  readonly open: string;
  readonly lists: ReadonlyArray<KinListLook>;
}
export type KinBlockLook = KinFiguresLook | KinBarsLook | KinRecordLook | KinListLook;
export interface KinPageLook {
  readonly title: string;
  /** On a record's page, under its title: what it is waiting on. */
  readonly head: {
    readonly lead: KinRowLead;
    /** What someone opens it to find out, large. */
    readonly key: ReadonlyArray<KinCellLook>;
    /** "₹24,000 of ₹59,000 left", or its stage. */
    readonly text: string | null;
    /** "7 days late". */
    readonly late: string | null;
  } | null;
  /** For the whole page: the thumb button on a phone, and its menu. */
  readonly can: KinActionsLook;
  /** In the order to draw them, which is the engine's and not the definition's. */
  readonly blocks: ReadonlyArray<KinBlockLook>;
}
