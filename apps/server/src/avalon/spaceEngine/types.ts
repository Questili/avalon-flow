import type { AvalonEngineCheckReport } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineFile } from "@t3tools/contracts/avalonEngineFiles";
import * as Schema from "effect/Schema";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";
import type * as SqlError from "effect/sql/SqlError";

import type { CompanyDetails } from "./companyDetails.ts";
import type { C } from "./lang.ts";

/** Who asks. An owner sees and does everything; anyone else has what their roles give them. */
export type Who = {
  /** Whose "me" it is. */
  readonly id: string;
  readonly owner: boolean;
  readonly roles: ReadonlyArray<string>;
  /** The owner who confirmed what `id` asked for: theirs are the rights, and the name in History. */
  readonly by?: string;
};

/** Whoever says yes, to what `asker` asked for. */
export const confirming = (who: Who, asker: string): Who =>
  who.id === asker ? who : { ...who, id: asker, by: who.id };

/** What a person or an agent asks the engine to do. One request may hold several, across Spaces. */
export type Cmd =
  | {
      readonly do: "add";
      readonly kind: string;
      /** A name for this record inside the same request, so a later command can link to it as "$name". */
      readonly as?: string;
      readonly with: Readonly<Record<string, unknown>>;
      readonly notSameAs?: ReadonlyArray<string>;
    }
  | {
      readonly do: "edit";
      readonly id: string;
      readonly rev?: number;
      readonly with: Readonly<Record<string, unknown>>;
      readonly anchorDay?: number | null;
    }
  | {
      readonly do: "move";
      readonly id: string;
      readonly rev?: number;
      readonly by: string;
      readonly as?: string;
      readonly with?: Readonly<Record<string, unknown>>;
      readonly anchorDay?: number | null;
    }
  | { readonly do: "reverse"; readonly id: string };

/**
 * Numbers records already had, for the ones a request adds: by the name it gives each (`as`), then by
 * field. No command can carry one, so whatever anybody sends, only an import brings them.
 */
export type Numbers = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** Changes to live records that a new version needs, made under the rules of the one before it. */
export type Moving = {
  readonly who: Who;
  readonly via: string;
  readonly commands: ReadonlyArray<Exclude<Cmd, { readonly do: "add" }>>;
};

export type Refusal = {
  readonly no: string;
  readonly rule: string;
  /** Which command, counted from 0. */
  readonly step: number;
  readonly field?: string;
  /** Records that would have to change first, only those the asker can open. */
  readonly fix?: ReadonlyArray<string>;
};
export type Written = {
  readonly id: string;
  readonly kind: string;
  readonly rev: number;
  readonly as?: string;
  /** It came of what was asked, and whoever asked can't open it: never told to them. */
  readonly unseen?: true;
};
/** Values asked for beside the fields, by kind. */
export type Shown = Readonly<Record<string, ReadonlyArray<string>>>;
export type Outcome =
  | {
      readonly ok: true;
      readonly seq: number;
      readonly wrote: ReadonlyArray<Written>;
      readonly repeat: boolean;
      /** Only on a dry run: each of `wrote`, in its order, as it would be saved (`wouldSave.ts`). */
      readonly would?: ReadonlyArray<RawRow>;
      /** Only on a dry run that asks for `shown`: the number each field gives next, by "kind.field". */
      readonly next?: Readonly<Record<string, string>>;
    }
  | { readonly ask: ReadonlyArray<string>; readonly step: number; readonly earlierStep?: number }
  | Refusal;

/** A record as some request left it when it added it. */
export type AddedRecord = {
  readonly id: string;
  readonly rev: number;
  /** As on `Written`. */
  readonly unseen?: true;
  /** The kind its import was of: one of another kind came in beside a record of this one. */
  readonly of?: string;
};
/** A record that stays when others are taken back, and why. */
export type Stayed = {
  readonly id: string;
  readonly why: "locked" | "changed" | "linked" | "rule" | "not allowed";
  /** What links to it, where the asker can see that. */
  readonly from?: ReadonlyArray<string>;
};

/** Which of many changes go in together. Each is named by its place in what was asked. */
export type SiftedOutcome = {
  readonly goes: ReadonlyArray<number>;
  readonly same: ReadonlyArray<number>;
  readonly stays: ReadonlyArray<{ readonly at: number; readonly no: Refusal }>;
  /** What would be written, with what came of it by itself. */
  readonly wrote: ReadonlyArray<{
    readonly id: string;
    readonly kind: string;
    readonly made: boolean;
    /** As on `Written`. */
    readonly unseen?: true;
  }>;
  /** Of those that go, how many `reader` couldn't open afterwards. */
  readonly unseen: number;
};

/** One Space as its author wrote it. Several of these make a company. */
export type Source = { readonly space: string; readonly version: number; readonly body: string };

/** A value as the engine holds it: amounts in minor units, dates as text, several currencies as a bag. */
export type Raw =
  | string
  | number
  | boolean
  | null
  | ReadonlyArray<string>
  | Readonly<Record<string, number>>;
export type RawRow = {
  readonly id: string;
  readonly kind: string;
  readonly rev: number;
  readonly stage: string | null;
  readonly currency: string | null;
  /** Every field and value the asker may read, shown on a list or not. One they may not read is absent. */
  readonly cells: Readonly<Record<string, Raw>>;
  /** Resolved currency code for each linked-currency money column, even when its cell is blank. */
  readonly currencies?: Readonly<Record<string, string>>;
  /** Which of the asker's grants open this record to them, by where a role says it, so the page offers only what those allow. Absent for an owner. */
  readonly through?: ReadonlyArray<string>;
  /** The asker added it and nobody has changed it, so they may still remove it. Absent for an owner. */
  readonly asAdded?: boolean;
  /** Which of its kind's `closings` shut it, by their place, as far as the asker may know. */
  readonly closed?: ReadonlyArray<number>;
};
export type ListAsk = {
  /** An export cannot restart at the first row when a publish invalidates its cursor. */
  readonly exportVersion?: string;
  readonly kind: string;
  /** A list on a screen, as "screen.block"; or absent for every record of the kind. */
  readonly list?: string;
  /** Only records linking here through this field. */
  readonly linked?: { readonly field: string; readonly to: string };
  readonly search?: string;
  readonly filters?: ReadonlyArray<
    | { readonly name: string; readonly is: ReadonlyArray<Raw> }
    | { readonly name: string; readonly from?: string; readonly before?: string }
  >;
  readonly sort?: { readonly name: string; readonly down?: boolean };
  readonly group?: string;
  readonly cursor?: string;
  /** None asks only how many there are and what they come to. */
  readonly size?: number;
};
/** Which of a kind's newest records, all of them or those linking to one through this field. */
export type NewestAsk = {
  readonly kind: string;
  readonly linked?: { readonly field: string; readonly to: string } | undefined;
  readonly most: number;
};
export type ListAnswer = {
  readonly rows: ReadonlyArray<RawRow>;
  readonly count: number;
  readonly total?: Raw;
  readonly groups?: ReadonlyArray<{
    readonly value: Raw;
    readonly count: number;
    readonly total?: Raw;
  }>;
  readonly next?: string;
};
export type FigureAsk = {
  /** "space__figure". */
  readonly name: string;
  readonly from?: string;
  readonly before?: string;
  readonly by?: string;
};
/** Which of a figure's records: all it counts, one part's, or those with an amount in one currency. */
export type Behind = {
  /** "space__figure". */
  readonly figure: string;
  readonly from?: string;
  readonly before?: string;
  /** `key` is null for the records with none. */
  readonly part?: { readonly by: string; readonly key: string | null };
  readonly currency?: string;
};
export type FigureAnswer = {
  readonly value: Raw;
  readonly parts?: ReadonlyArray<{ readonly key: string; readonly value: Raw }>;
};
export type Change = {
  readonly seq: number;
  readonly id: string;
  readonly at: number;
  readonly by: string;
  readonly via: string;
  readonly op: "add" | "edit" | "move" | "reverse";
  /** The record's own count once this was saved. */
  readonly rev: number;
  readonly was: Readonly<Record<string, Raw>>;
  readonly became: Readonly<Record<string, Raw>>;
  readonly wasAnchorDay?: number | null;
};

/** What the checker is given and gives back. It runs in its own process; its answer is the only way to a publish card. */
export type CheckAsk = {
  readonly sources: ReadonlyArray<Source>;
  /** What it is held against: what is live, but for what goes with it. */
  readonly before: ReadonlyArray<Source>;
  /** All that is live, where that is more or other than `before`. */
  readonly live?: ReadonlyArray<Source>;
  /**
   * Of a Space `before` leaves out, what it was made from: the version that was live once, going back
   * or out of the archive, or the ready-made one.
   */
  readonly was?: ReadonlyArray<Source>;
  readonly depth: "quick" | "full";
  /** All of it was live together before, so a pass of the whole answers it, whatever was live since. */
  readonly again?: true;
  /** An owner's own change in Settings: tried in full, but no example has to settle what it means. */
  readonly byHand?: boolean;
  /** The Spaces someone wrote anew, when not all: an earlier version coming back isn't asked what it meant. */
  readonly written?: ReadonlyArray<string>;
};
export type CheckReport = AvalonEngineCheckReport;

export type Company = {
  /** Every live Space compiled together. */
  readonly c: C;
  readonly sources: ReadonlyArray<Source>;
  /** Goes up by one at each publish, pause or archive. */
  readonly definition: number;
  readonly paused: ReadonlySet<string>;
  /** Live, but nobody meets them: `c` is already as everyone sees it without them (`asleep.ts`). */
  readonly asleep: ReadonlySet<string>;
  /** The newest change in this company, so a page can say what it has seen. */
  readonly seq?: number;
  /** What the company's own details are: `c` is in its words. */
  readonly details?: CompanyDetails | undefined;
};

/** By kind and name, the columns a version keeps its details in. */
export type NotedColumns = Readonly<Record<string, Readonly<Record<string, number>>>>;
/** The ready-made text a version goes by: its own when `text` is absent. */
export type ReadyNote = {
  readonly automatic?: true;
  readonly text?: string;
  /** Some of a newer one didn't fit yet, and is offered again once it does. */
  readonly part?: true;
};

/** What one publish took the place of, when it changed this Space and nothing else. */
export type Stood = {
  readonly version: number;
  /** The company's definition until then, and the engine it ran on. */
  readonly definition: number;
  readonly engine: string;
};
/** What someone did to a Space itself, for its owners to read back. Never edited afterwards. */
export type SpaceNote =
  | {
      readonly did: "published";
      readonly space: string;
      readonly version: number;
      /** What the card said, as the owner read it. */
      readonly said: ReadonlyArray<string>;
      readonly backTo?: number;
      /** Changed only for another Space, moved or counted in: what it does by itself keeps its maker. */
      readonly beside?: true;
      readonly ready?: ReadyNote;
      readonly stood?: Stood;
    }
  | {
      readonly did: "archived";
      readonly space: string;
      readonly version: number;
      /** What was live beside it, and the engine: unchanged, it comes back as it was. */
      readonly beside: Readonly<Record<string, number>>;
      readonly engine: string;
      readonly paused: boolean;
      /** Those asleep that stand on it, gone with it and back with it. */
      readonly asleep?: Readonly<Record<string, number>>;
      /** How many open records reminders stopped for. */
      readonly quiet?: number;
    }
  | { readonly did: "returned"; readonly space: string; readonly version: number }
  | { readonly did: "paused" | "resumed"; readonly space: string; readonly quiet?: number }
  | {
      readonly did: "asleep";
      readonly space: string;
      /** The checker that passed the whole company with it. */
      readonly engine?: string;
      /** An owner put it away; otherwise it was never met. */
      readonly put?: true;
      /** Set when it went live asleep, with the ready-made text it goes by. */
      readonly version?: number;
      readonly ready?: ReadyNote;
    }
  | {
      readonly did: "woken";
      readonly space: string;
      /** The version whose card was tapped, when one was. */
      readonly version?: number;
      /** What the card said, as the owner read it. */
      readonly said: ReadonlyArray<string>;
    }
  | {
      readonly did: "roles";
      readonly space: string;
      /** Null for everyone on the team. */
      readonly person: string | null;
      readonly gave: ReadonlyArray<string>;
      readonly took: ReadonlyArray<string>;
      /** They left the company, and the database took every role with them. */
      readonly left?: boolean;
    }
  | {
      /** A connected service began to keep a kind of it, or stopped. */
      readonly did: "service";
      readonly space: string;
      readonly kind: string;
      readonly label: string;
      readonly act: "began" | "changed" | "paused" | "resumed" | "ended" | "removed";
    };
export type Noted = {
  readonly seq: number;
  readonly at: number;
  readonly by: string;
  readonly note: SpaceNote;
};
export type SpaceVersion = {
  readonly version: number;
  readonly body: string;
  readonly by: string;
  readonly at: number;
  readonly why: string | null;
  readonly said: ReadonlyArray<string>;
  readonly backTo?: number;
  readonly ready?: ReadyNote;
  readonly stood?: Stood;
};
/** A Space that was ever published, live or archived, with its newest version. */
export type KeptSpace = Source & {
  readonly live: boolean;
  /** Nobody met it when it was last here, so it kept nothing. */
  readonly asleep: boolean;
};
/** A role as an owner gave it. What somebody holds in the end is `SpaceStore.who` and `holding`. */
export type HeldRole = {
  readonly space: string;
  /** Null when it was given to everyone on the team. */
  readonly person: string | null;
  readonly role: string;
  readonly by: string;
  readonly at: number;
};
export type RolesGiven = {
  readonly space: string;
  /** Null for everyone on the team who isn't an owner, now and later. */
  readonly person: string | null;
  /** All given here from now on, or how that follows from what was. */
  readonly roles: ReadonlyArray<string> | ((had: ReadonlyArray<string>) => ReadonlyArray<string>);
  readonly by: string;
  /** Only while whoever gives it is an owner, looked at in the same transaction. */
  readonly asOwner?: true;
  /** Only while this version is live, looked at in the same transaction. */
  readonly version?: number;
};
/** The earlier version a Space goes back to: each detail holds what it did then, or what was written since. */
export type GoingBack = {
  readonly space: string;
  readonly version: number;
  /** No card says what it takes away, so nothing anyone filled in since may go. */
  readonly atOnce?: true;
};
/** Something written, by its kind, its name and the version that was live then. */
export type WrittenThen = {
  readonly kind: string;
  readonly name: string;
  readonly version: number;
  /** When that version's time ended. Left out of the newest. */
  readonly until?: number;
  /** Whether that is what is kept under this name now, not another detail that once had it. */
  readonly isLive: boolean;
};
/** What was written by the time somebody looked, and the last change there was then. */
export type WrittenBack = { readonly seq: number; readonly written: ReadonlyArray<WrittenThen> };
/** Records some sources have no place for, or whose rules they would break. */
export type Misfit = { readonly place: string; readonly say: string };

export class RepeatRefused extends Schema.TaggedError<RepeatRefused>()("RepeatRefused", {
  id: Schema.String,
  rule: Schema.String,
  saved: Schema.Array(Schema.String),
}) {}

type Io<A> = Effect.Effect<A, SqlError.SqlError>;

/** The PDF made of a record, for the field that keeps it. */
export type PrintToKeep = {
  readonly via: string;
  readonly id: string;
  readonly field: string;
  readonly file: string;
};

/**
 * Where records live. Two of these exist: the database, which is what the product uses, and one in
 * memory over `decide`, which draws drafts and lets the rest be built and tested without tables.
 * Every read takes who is asking and leaves out what they can't open; `undefined` means not theirs.
 */
/** A decision made ahead of its write, and all that it rests on. */
export type Ahead = {
  /** The records, definition, moment and company details as they were. */
  readonly on: string;
  /** It answers these very ones and no others, however alike. */
  readonly who: Who;
  readonly commands: ReadonlyArray<Cmd>;
  readonly numbers: Numbers | undefined;
  /** The store's own: nothing else reads it. */
  readonly decided: unknown;
};
export interface SpaceStore {
  readonly company: (org: string) => Io<Company>;
  /** What formulas read as `company.x`. */
  readonly details?: ((org: string) => Io<CompanyDetails>) | undefined;
  readonly who: (org: string, person: { readonly id: string; readonly owner: boolean }) => Io<Who>;
  readonly setRoles: (
    org: string,
    /** Several go in together or not at all. */
    input: RolesGiven | ReadonlyArray<RolesGiven>,
    /** False when a version isn't live any more or someone has left; nothing changed. */
  ) => Io<boolean>;
  /**
   * The roles each person holds in the end, named as in `Who`: their own, everyone's, and what those
   * bring. Owners need none, so what everyone was given isn't counted for them.
   */
  readonly holding: (org: string) => Io<ReadonlyMap<string, ReadonlyArray<string>>>;
  readonly record: (org: string, who: Who, id: string) => Io<RawRow | undefined>;
  readonly list: (
    org: string,
    who: Who,
    ask: ListAsk,
    /**
     * Others who read the answer: it finds, counts, orders and shows only what each of them would
     * be given alone. Not for a list on a screen, its groups or its total.
     */
    others?: ReadonlyArray<Who>,
  ) => Io<ListAnswer | undefined>;
  /** The newest the asker can open, last added first. It looks no further than `most`, and doesn't count. */
  readonly newest: (org: string, who: Who, ask: NewestAsk) => Io<ReadonlyArray<RawRow>>;
  readonly figure: (org: string, who: Who, ask: FigureAsk) => Io<FigureAnswer | undefined>;
  /** Titles of the records among these that the asker can open. */
  readonly titles: (
    org: string,
    who: Who,
    ids: ReadonlyArray<string>,
  ) => Io<ReadonlyMap<string, string>>;
  /** What these files are called and are, whoever asks: ask only for files read from a cell. */
  readonly files: (
    org: string,
    ids: ReadonlyArray<string>,
  ) => Io<ReadonlyMap<string, AvalonEngineFile>>;
  /** All of the commands or none. `dry` answers the same way and saves nothing. */
  readonly act: (
    org: string,
    who: Who,
    ask: {
      readonly requestId: string;
      readonly via: string;
      /** The stamp of where its words came from, when that is outside and `via` can't say so. */
      readonly outside?: string;
      readonly commands: ReadonlyArray<Cmd>;
      /** What the person sent, where `commands` was joined with somebody else's save. */
      readonly sent?: ReadonlyArray<Cmd>;
      readonly dry?: boolean;
      /** Worked-out values a dry run also says of what it would add. */
      readonly shown?: Shown;
      /** Files made for this request alone, which nobody could open before. */
      readonly newFiles?: ReadonlySet<string>;
      /** What `ahead` said of these. It counts only while nothing it went by has changed since. */
      readonly ahead?: Ahead | undefined;
      readonly numbers?: Numbers;
      /** Said by the service a kind comes from, whose own those fields are (`sync/`). */
      readonly feeding?: true;
    },
  ) => Io<Outcome>;
  /**
   * Works out what `act` would decide, before it takes the lock that keeps everyone else from
   * writing. Worth it for hundreds of records at once.
   */
  readonly ahead: (
    org: string,
    who: Who,
    commands: ReadonlyArray<Cmd>,
    numbers?: Numbers,
  ) => Io<Ahead>;
  /** Takes back records just as they were added, each one that can go, and says why the others stay. */
  readonly takeBack: (
    org: string,
    who: Who,
    ask: {
      readonly via: string;
      readonly records: ReadonlyArray<AddedRecord>;
      /** Only says what would go. */
      readonly dry?: boolean | undefined;
      /** As on `act`: these go or come back whatever became of them since, and with their parts. */
      readonly feeding?: true;
    },
  ) => Io<
    | {
        readonly gone: ReadonlyArray<string>;
        readonly stayed: ReadonlyArray<Stayed>;
        /** How many stay that the asker can't open. */
        readonly hidden: number;
      }
    | { readonly no: string }
  >;
  /**
   * What `act` would take of many changes at once and why it would turn the others away, each on
   * its own terms. Saves nothing: send those that go to `act`.
   */
  readonly sift: (
    org: string,
    who: Who,
    ask: {
      readonly units: ReadonlyArray<ReadonlyArray<Cmd>>;
      readonly reader?: Who | undefined;
      /** As on `act`. */
      readonly feeding?: true;
    },
  ) => Io<SiftedOutcome>;
  /** Brings back records just as they were removed, each one that can come, with its parts. */
  readonly putBack: SpaceStore["takeBack"];
  /** For each step of this record that makes one for each of a list: how many it would add now. */
  readonly adds: (org: string, who: Who, id: string) => Io<ReadonlyMap<string, number>>;
  /** Adds the next of each of these repeating records that this day brings, each by itself, and names those. */
  readonly rounds: (
    org: string,
    who: Who,
    ask: { readonly via: string; readonly ids: ReadonlyArray<string>; readonly since: string },
  ) => Effect.Effect<ReadonlyArray<string>, SqlError.SqlError | RepeatRefused>;
  /** Puts a record's print into the field that keeps it, on a locked step too. False: not saved. */
  readonly keepPrint: (org: string, who: Who, ask: PrintToKeep) => Io<boolean>;
  readonly history: (org: string, who: Who, id: string) => Io<ReadonlyArray<Change> | undefined>;
  /** Puts checked sources live in one transaction, or says what moved underneath. */
  readonly publish: (
    org: string,
    ask: {
      readonly sources: ReadonlyArray<Source>;
      readonly over: number;
      readonly checkId: string;
      readonly by: string;
      readonly why?: string;
      /** What is written down about each new version, or instead of one. */
      readonly notes?: ReadonlyArray<SpaceNote>;
      /** Refuses when the records there are now don't fit, looked at in the same transaction. */
      readonly holds?: boolean;
      readonly back?: ReadonlyArray<GoingBack>;
      /** What an owner was asked about goes by this. Anything new in it since stops the publish. */
      readonly looked?: GoingBack & WrittenBack;
      /** Spaces that come back paused, as they were put away. */
      readonly paused?: ReadonlyArray<string>;
      /** Records that change with it: both are saved, or neither. */
      readonly moving?: Moving;
      /** An owner let the reminders go that end with it. Without this they go on. */
      readonly letGo?: boolean | undefined;
      /** Roles given with it: both, or neither. */
      readonly gives?: ReadonlyArray<RolesGiven>;
    },
  ) => Io<
    | { readonly ok: true; readonly definition: number }
    /** `isNews`: more was written, or a role given, since what was `looked` at. */
    | { readonly ok: false; readonly say: string; readonly isNews?: true }
  >;
  /** What `publish` with `holds` would refuse, once `moving` has happened. Saves nothing. */
  readonly misfits: (
    org: string,
    sources: ReadonlyArray<Source>,
    moving?: Moving,
    back?: ReadonlyArray<GoingBack>,
  ) => Io<ReadonlyArray<Misfit>>;
  /** What people wrote since a version was live, and before where someone came or got a role since. */
  readonly writtenSince: (org: string, back: GoingBack) => Io<WrittenBack>;
  /** The number a serial field would give next, were this definition live. */
  readonly numberUnder: (org: string, c: C, kind: string, field: string) => Io<string>;
  readonly kept: (org: string) => Io<ReadonlyArray<KeptSpace>>;
  /** Newest first. */
  readonly versions: (org: string, space: string) => Io<ReadonlyArray<SpaceVersion>>;
  readonly held: (org: string) => Io<ReadonlyArray<HeldRole>>;
  /** What was done to a Space itself, newest first, from before `before`. */
  readonly notes: (org: string, space: string, before?: number) => Io<ReadonlyArray<Noted>>;
  /** False when whoever asks is no owner any more: then it stays as it was. */
  readonly pause: (
    org: string,
    space: string,
    paused: boolean,
    by: string,
    /** How many open records an owner let reminders stop for, kept in its history. */
    quiet?: number,
  ) => Io<boolean>;
  /** Writes down that a service began or stopped keeping a kind, and has every page read again. */
  readonly serviceNoted: (
    org: string,
    by: string,
    note: Extract<SpaceNote, { readonly did: "service" }>,
  ) => Io<void>;
  readonly changes: (
    org: string,
    after: number,
  ) => Stream.Stream<
    { readonly seq: number; readonly kinds: ReadonlyArray<string>; readonly definition: boolean },
    SqlError.SqlError
  >;
}
