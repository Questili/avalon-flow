import type { AvalonAttachment } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineColumn,
  AvalonEngineDoable,
  AvalonEngineListBlock,
  AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineFile } from "@t3tools/contracts/avalonEngineFiles";
import type { M } from "gt-i18n";

/**
 * What `spaceLook` decides and an app draws. A look names a role ("late", "near"), never a colour,
 * size or font: each app maps the roles to its own components. All text is ready to show.
 */
export interface AvalonLookContext {
  /** Now, in epoch milliseconds. */
  readonly now: number;
  /** The company's time zone, which decides what "today" is. */
  readonly zone?: string | undefined;
  /** The reader, who is "you". */
  readonly me?: string | undefined;
  /** The reader's own zone, for when something happened; this device's when left out. */
  readonly readerZone?: string | undefined;
  readonly locale?: string | undefined;
  /** Currencies written with every decimal here, since an amount beside them has some (`avalonEvenMoney`). */
  readonly cents?: ReadonlySet<string> | undefined;
  /**
   * A late row says one word, and its day stands bare. For the definition check, whose advice agents
   * read: two records that differ only in how late they are still read the same.
   */
  readonly uncounted?: boolean | undefined;
  /** The app's message resolver (`useMessages()`); the source text when left out. */
  readonly m?: M | undefined;
}

/**
 * `late` its day passed; `near` one step from a limit; `active` under way; `done` finished, well or
 * not; `quiet` blank, or something this person can't open.
 */
export type AvalonLookTone = "plain" | "active" | "near" | "late" | "done" | "quiet";

export type AvalonCellRole =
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

export interface AvalonCellPart {
  readonly id: string | null;
  readonly text: string;
  /** What Files says of it, when this is a file. */
  readonly file?: AvalonEngineFile;
  /** Sent from this device and not on the record yet. */
  readonly upload?: AvalonAttachment;
}
/** One value of a record, as text and as what it is. */
export interface AvalonCellLook {
  readonly name: string;
  readonly label: string;
  readonly role: AvalonCellRole;
  /** Null when blank. */
  readonly text: string | null;
  readonly tone: AvalonLookTone;
  /** Each person, linked record or file. A linked record this person can't open has a null id. */
  readonly parts: ReadonlyArray<AvalonCellPart>;
  readonly column: AvalonEngineColumn;
}

/** What a list's rows start with. Chosen once for the list, from the definition. */
export type AvalonLookLeadKind = "entry" | "time" | "tick" | "level" | "stage" | "file" | "name";
export type AvalonRowLead =
  /** A ledger's date. */
  | { readonly _tag: "date"; readonly text: string }
  | { readonly _tag: "time"; readonly text: string; readonly minutes: number | null }
  /** A circle that runs `run`; null when this person can't, or when a tap has to ask first. */
  | { readonly _tag: "tick"; readonly on: boolean; readonly run: AvalonEngineDoable | null }
  /** How much of a whole is used up, from 0 to 1. `dots` when it is a whole number up to 12. */
  | {
      readonly _tag: "level";
      readonly share: number;
      readonly dots: { readonly on: number; readonly of: number } | null;
      readonly text: string;
      readonly tone: AvalonLookTone;
    }
  /** Which step of how many. */
  | {
      readonly _tag: "stage";
      readonly text: string;
      readonly step: number;
      readonly of: number;
      readonly tone: AvalonLookTone;
    }
  | { readonly _tag: "file"; readonly files: ReadonlyArray<AvalonCellPart> }
  | { readonly _tag: "none" };

export interface AvalonRowLook {
  readonly id: string;
  readonly row: AvalonEngineRow;
  readonly lead: AvalonRowLead;
  readonly title: string;
  /** Its number, where the title is whom it is for: two bills of one client differ by it. */
  readonly number: string | null;
  /** At most three, most important first; the last gives way first when there is no room. */
  readonly second: ReadonlyArray<AvalonCellLook>;
  /** At the end of the row, never cut. */
  readonly trailing: AvalonCellLook | null;
  readonly tone: AvalonLookTone;
  /** What a late row says about it: the definition's own word where it has one. */
  readonly late: string | null;
  /** The list's `columns` in order, for a table. */
  readonly cells: ReadonlyArray<AvalonCellLook>;
  /** What this person may do to this record now. */
  readonly can: ReadonlyArray<AvalonEngineDoable>;
  /** The whole row as one sentence for a screen reader. */
  readonly spoken: string;
}

export type AvalonListView = AvalonEngineListBlock["views"][number];
export interface AvalonLaneLook {
  /** Null holds the records with this field blank. */
  readonly value: string | null;
  readonly label: string;
  readonly count: number;
  readonly total: string | null;
  readonly rows: ReadonlyArray<AvalonRowLook>;
  /** Finished stages: shown in the last lane's header as "1 Dropped", opened by a tap. */
  readonly folded: boolean;
}
export interface AvalonActionsLook {
  /** The one button that stands out; null when nothing should. */
  readonly main: AvalonEngineDoable | null;
  /** On a finished record that asks for nothing more, the step that opens it again: in sight, not urged. */
  readonly back: AvalonEngineDoable | null;
  readonly more: ReadonlyArray<AvalonEngineDoable>;
}
export interface AvalonListLook {
  readonly _tag: "list";
  readonly id: string;
  readonly label: string;
  readonly block: AvalonEngineListBlock;
  /** The other Space this comes from. */
  readonly from: string | null;
  readonly lead: AvalonLookLeadKind;
  readonly view: AvalonListView;
  readonly views: ReadonlyArray<AvalonListView>;
  /** Enough columns for a table where there is room; rows on a phone. */
  readonly table: boolean;
  /** What the rows' title shows, for a table's first heading; null when the title is no column. */
  readonly titleColumn: AvalonEngineColumn | null;
  /** The rest, matching each row's `cells`. */
  readonly columns: ReadonlyArray<AvalonEngineColumn>;
  /** What its rows end with, though a row with nothing there ends with another amount it has. */
  readonly ends: AvalonEngineColumn | null;
  /** Left out because every record has the same value; said once, above the list. A stage has no label. */
  readonly same: ReadonlyArray<AvalonCellLook>;
  readonly rows: ReadonlyArray<AvalonRowLook>;
  /** For a board, or grouped rows. Empty when the list has nothing to group by. */
  readonly lanes: ReadonlyArray<AvalonLaneLook>;
  /** Adds one of these. The page's own main button may be the same. */
  readonly add: AvalonEngineDoable | null;
  readonly count: number;
  readonly total: string | null;
  readonly empty: string;
  readonly next: string | null;
}
/** The records a number counts: pressing it narrows the lists below to them. */
export interface AvalonBehindLook {
  /** Tells one number on the page from another. */
  readonly key: string;
  /** What the lists are then narrowed to: "Received: December 2026". */
  readonly what: string;
  /** One for each kind of record it counts. */
  readonly lists: ReadonlyArray<{
    readonly block: string;
    readonly kind: string;
    readonly label: string;
  }>;
}
export interface AvalonFigureLook {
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
  /** Reading it took too long: `text` says so, and is no number. */
  readonly stopped: boolean;
  /** "of 12 tasks you can open", to someone whose role opens only some of them. */
  readonly of: string | null;
  readonly from: string | null;
  /** Null when there is nothing to open. */
  readonly behind: AvalonBehindLook | null;
  readonly spoken: string;
}
export interface AvalonBarLook {
  readonly key: string;
  /** Exact, for the bar itself and a screen reader. */
  readonly text: string;
  /** Short enough to stand on the bar. */
  readonly short: string;
  /** Of the plot's whole height or width, from -1 to 1. */
  readonly share: number;
  /** A count small enough to draw as that many blocks. */
  readonly blocks: number | null;
  /** The plot's largest, whose value is said even where there is no room for the others. */
  readonly peak: boolean;
  /** Null when there is nothing to open. */
  readonly behind: AvalonBehindLook | null;
  readonly spoken: string;
}
export interface AvalonPlotLook {
  readonly key: string;
  /** Its currency, where the chart has several: two can't share a scale. */
  readonly label: string | null;
  /** Months and days stand side by side; anything else is a row each, so a long name has room. */
  readonly upright: boolean;
  /** The most blocks any bar has, where its counts are drawn as blocks: a few need little height. */
  readonly blocks: number | null;
  /** How many months or days share one name's room. */
  readonly step: number;
  /** How much of the height lies under the line, for what is less than nothing. */
  readonly below: number;
  readonly series: ReadonlyArray<{
    readonly name: string;
    readonly label: string;
    readonly total: string | null;
    readonly late: boolean;
  }>;
  /** Each month, person or choice, with a bar for each series in order. */
  readonly groups: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    /** Whether there is room to write its label. */
    readonly named: boolean;
    readonly bars: ReadonlyArray<AvalonBarLook>;
  }>;
}
export interface AvalonBarsLook {
  readonly id: string;
  readonly label: string;
  /** What its name leaves out: of what, for when, and whether it is only part. */
  readonly notes: ReadonlyArray<string>;
  readonly plots: ReadonlyArray<AvalonPlotLook>;
}
/** A page's figures and charts as one panel: the number it is opened for, the others, then charts. */
export interface AvalonPanelLook {
  readonly _tag: "panel";
  readonly id: string;
  readonly lead: AvalonFigureLook | null;
  /** In the definition's order. `avalonPanelShown` picks which a page starts with. */
  readonly rest: ReadonlyArray<AvalonFigureLook>;
  /** Those that come to nothing: only the page's menu shows them. */
  readonly none: ReadonlyArray<AvalonFigureLook>;
  readonly charts: ReadonlyArray<AvalonBarsLook>;
  /** One quiet line above it all, on how fresh it is: "Last changed by Rhea · 4 minutes ago". */
  readonly fresh: string | null;
}
export interface AvalonRecordLook {
  readonly _tag: "record";
  readonly id: string;
  readonly row: AvalonEngineRow;
  /** What it says. A blank, an answer it only started with and what the page leads with are left out. */
  readonly fields: ReadonlyArray<AvalonCellLook>;
  /** Blanks to fill, what it started with, and what was worked out to be nothing: a tap away. */
  readonly folded: ReadonlyArray<AvalonCellLook>;
  /** Whether `folded` holds something it does say, for which there was no room. */
  readonly cut: boolean;
}
/**
 * A page's lists in one row, such as Mine, Team and Done: one shows at a time, under one search, and is
 * all there is below.
 */
export interface AvalonTabsLook {
  readonly _tag: "tabs";
  readonly id: string;
  /** The list the page opens on. */
  readonly open: string;
  readonly lists: ReadonlyArray<AvalonListLook>;
}
export type AvalonBlockLook = AvalonPanelLook | AvalonRecordLook | AvalonListLook;
export interface AvalonPageLook {
  readonly title: string;
  /** On a record's page, under its title: what it is waiting on. */
  readonly head: {
    /** "INV/26-27/001", where whom it is for stands in the title. */
    readonly number: string | null;
    readonly lead: AvalonRowLead;
    /** What someone opens it to find out, large. */
    readonly key: ReadonlyArray<AvalonCellLook>;
    /** "₹24,000 of ₹59,000 left", or its stage. */
    readonly text: string | null;
    /** "7 days late". */
    readonly late: string | null;
    /** "Asha has it", while it waits on somebody. */
    readonly holder: string | null;
  } | null;
  /** For the whole page: the thumb button on a phone, and its menu. */
  readonly can: AvalonActionsLook;
  /** In the order to draw them, which is the engine's and not the definition's. */
  readonly blocks: ReadonlyArray<AvalonBlockLook>;
}
