# Spaces

A Space is software a company describes and Avalon Flow runs. An AI agent writes the description,
the checker tries to break it, an owner taps to publish, and one engine stores the records, holds
the rules and works out every figure. Chats and Files stay part of the app. Clients, projects,
tasks, deals and money become Spaces like any other once they match today's behaviour.

**The test that decides whether this is right:** no line of the engine knows what an invoice, a
client or a task is. If one ever has to, the design has failed.

## Words

| Word            | Means                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Definition      | The YAML text that describes a Space. Every published version is kept for ever.                                                                               |
| Kind            | A sort of record, such as an appointment. It has one home Space; other Spaces can link to it.                                                                 |
| Field, value    | What someone enters; what a formula works out. Values are never stored.                                                                                       |
| Stage, move     | Where a record can be, and the only ways between.                                                                                                             |
| Posted          | Can be added and reversed, never edited. For things that happened: money, stock, attendance.                                                                  |
| Rule, `only_if` | A rule must hold after every save, on every record the save touches; `only_if` is asked once when adding or making a move.                                    |
| `waits`         | Who a record is waiting on, until when, and while what holds. Ranked first on pages and checked so nothing waits on nobody (notifications are not wired yet). |
| Role            | What its holders see, are shown and may do. Nothing listed means nothing seen.                                                                                |
| Example         | A short story with the answers the owner expects.                                                                                                             |

## Decisions, and why

**One typed formula tree, two readers.** Every formula is parsed and typed once. The product reads
records through SQL written from that tree. The checker reads them through a second, in-memory
reader of the same tree, because it visits far too many states to use a database for each. The two
are compared for every definition before it is published; a check of the engine in our own tests
would not show that they agree on _this_ definition.

**A currency is a type.** Amounts in different currencies can be listed together but never added. A
formula that tries does not compile.

**Totals are worked out on reading.** A stored total can drift from its records. No totals are
stored today.

**One table per kind, named by number.** Each kind gets a `STRICT` table named by its integer id,
with columns named by field number. The database itself then refuses a wrong type or a link to
nothing, and no word from a definition ever becomes part of a query. In testing, records held as
JSON gave a wrong total without any error.

**Rules may not read today's date.** Such a rule would start failing at midnight with nobody doing
anything. "Late" is a value. A condition that matters only at the moment of an add or move is
`only_if`, which may read `today` or `now`.

**A page is worked out by the host, for one person.** The apps draw what they are sent and never add
up or hide anything themselves. A link someone can't open arrives with no id (`id: null`), because
an id alone shows that two tasks share a client.

**The apps draw with their own components.** A definition can't choose a colour, a size or a layout.
`spaceLook` turns a page into roles such as "main button" and "late", and each app maps those to the
components it already has, so a Space looks like the rest of the app on iPhone, Android and web.

## Spaces used together

1. A link gives no access. Linking a task to a client doesn't let the task's owner open the client.
   `follows` can take access away: a record that follows a link is hidden from anyone who can't open
   the linked record.
2. Both sides see a link. A project's page lists the tasks that point to it without anyone writing
   that down, filtered to what the viewer can open.
3. A Space can add fields and values to another Space's kind through `uses`. They leave with it, and
   it can't change the other Space's own fields, stages, rules or access.
4. A rule lives in the Space with something to lose and works both ways: a project can't close with
   open tasks, and an open task can't join a closed project.
5. Publishing compiles and checks the draft alongside every live Space, so a change that breaks
   another Space is refused. When a draft uses a kind from another unpublished draft, both are
   checked and published together as one.
6. An agent that drafts a second kind for something the company already has is stopped and shown the
   first. Only a person can keep both.
7. Several records in several Spaces are saved together or not at all. Rules are checked once, at
   the end.

## Before a Space goes live

All checking happens while a Space is being built or changed. The live version carries on untouched,
and nobody using it waits. The checker runs in its own worker process, one check at a time, with
time and memory caps, streaming progress as it goes.

| Step                          | Catches                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Names, types, currencies      | Formulas that can't mean anything, or a new money figure with no example                                                                                                                                                                                                                                                                                          |
| Examples                      | A definition that disagrees with what the owner said, or a Space with no examples                                                                                                                                                                                                                                                                                 |
| Against the live version      | Dropped kinds, stages or choices, changed field types, flipped `posted`, or live records that wouldn't fit when going back to an earlier version                                                                                                                                                                                                                  |
| Exploring small worlds        | Records that can never reach `done` or only by rewriting the past, a total that changes with paging, a period that drops or double-counts a record, a posted sum that moves without an add or reversal, a posted duplicate accepted or refused instead of asked about, a wait naming nobody, a live record left stuck by a new version, or a part nothing can use |
| Role proof and role checks    | Hidden records changing what a role sees, what the app fills in for it, or what a refusal tells it                                                                                                                                                                                                                                                                |
| Breaking it on purpose        | Examples too weak to notice a small mistake in a formula, rule or stage's `done`                                                                                                                                                                                                                                                                                  |
| SQL against the second reader | A figure, count or field from SQL that differs from the in-memory reader                                                                                                                                                                                                                                                                                          |

When updating a live company, the checker narrows its scope to the kinds, figures, lists and roles
that changed (`touchedBy`): unchanged kinds are tried only where they interact with what changed,
and planted mistakes are asked only of touched places.

### Role proof

Every read goes through `eyes`, which leaves hidden records out. Taking hidden records away can only
change a role's view or answers through: visibility rules (`see`) that read across kinds the role
doesn't open in full, fields auto-filled (`start` or move `sets`) from hidden records into fields
the role sees, rules the role runs into that depend on hidden records, or values explicitly marked
`in_full`.

Before searching a role's worlds, `proveRole` checks those paths directly on the formulas:

- **No holes found:** the formulas alone show that hidden records cannot change what the role sees
  or what is filled in for it. Any access or refusal dependencies are surfaced as notices for the
  publish card. The checker still runs a small sanity sample of states (up to 400 per role world) to
  catch engine bugs, without marking the role unfinished when larger worlds are not exhausted.
- **Holes found:** the checker explores the role's worlds and compares `view` and `decide` against
  the same state with hidden records removed (`withoutHidden`, keeping only hidden records that hold
  up visible ones). Any unfollowed combinations or unexamined states make the check `unfinished`.

### What "passed" means

The checker produces one of three verdicts: `passed`, `failed` or `unfinished`. Limits count
situations, never wall-clock seconds, so the same draft gets the same answer on any machine; the
worker's time and memory caps are only hard stops against a hang or runaway memory, and tripping
either returns `unfinished`.

**`passed` requires a full check with zero problems and nothing structural left out:**

- Every combination of records, stages, choices and blanks (`outlines`) in each world was followed
  to the end.
- No structural limit left a governing interaction untried (such as a count threshold higher than
  the world holds, two interacting kinds never tried together, more than 512 combinations on one
  add/move/edit, more than 4 significant dates, an exhausted `finish`/`forward` search budget, or a
  role with holes whose states were cut short).
- Kinds whose finishing depends on rules in other kinds outside their slice are checked in focused
  cuts (`finishCone` / `cutTo`) and any apparent failure is replayed in the whole company to confirm
  or expand the cut; an unresolved suspect makes the check `unfinished`.
- Every example passed, every reachable planted mistake was caught by the examples (including `done`
  tested at every stage), and SQL matched the in-memory reader on every checked state.

**`unfinished` is never `passed`, and cannot be published.** Everything left out is listed under
`unchecked`. A quick check always returns `unfinished`. A new engine fingerprint (`ENGINE_ID`) makes
earlier checks stale.

### What is sampled

Even when a check returns `passed`, continuous values and huge state counts are bounded and
sampled, and the report says so explicitly under `unchecked`:

- **Amounts, days and words** are tried only at the edges formulas name (comparison boundaries and
  just past them, half-amounts for money, zero when a rule reads the field, blank, month boundaries,
  today, and date spans written in formulas), not every possible number or date.
- **World size and days passing** are bounded (up to the small number of records of a kind each
  world needs—typically 1 to 3, up to 5 when a rule counts higher—and up to 4 date advances). When
  several of every kind at once would overflow, the checker splits into worlds with several of one
  kind at a time and one of each other; if rules tell apart several of two kinds at once, that split
  is reported and counts as `unfinished`.
- **Look-alike states** that agree on every comparison (differing only in amounts, days or words)
  are collapsed by `likeness`; skipped look-alike states are counted and reported.
- **Repeated finishing searches** on the same outline are trusted after 12 states of that outline
  are shown finishable; the trusted count is reported.
- **Secondary checks sample reached states:** paging samples up to 120 states per world; planted
  mistakes check reachability across the first 1,500 reached states plus a sample of 2,000 later
  ones; SQL parity checks a sample of up to 600 reached states across the owner, each role alone and
  all roles together; proven-safe roles sanity-check up to 400 states per role world.

No check can know whether a formula matches the owner's business intent (such as whether a tax rate
should be 5% or 18%, or a rule nobody mentioned). Two safeguards narrow that gap: every new money
figure must be pinned by an example, and the publish card asks the owner one example question
(preferring money) without showing the draft's answer.

## Publishing and managing

An agent can draft, check and ask. Only an owner can publish, give or take roles, pause, resume,
archive or bring a Space back. The publish card is written by the host from the definition and the
check, never by the model: who can newly see what, what it adds or stops, what it reminds people of,
which totals change, and which live records need a look. Five lines at most; when access widens
and there is more to say, access comes first on its own card.

The tap publishes only the exact draft rev that passed, by the engine that checked it, over the live
company definition it was compared with. Going back to an earlier version drafts that version,
checks live records against it (`misfits`), runs the check, and publishes it as a new version
number. Archiving is blocked while another live Space uses its kinds; bringing an archived Space
back goes straight live only if the engine and every Space beside it are unchanged, otherwise it
opens as a draft to check first.

## While it is used

Each save is one transaction that checks the definition's rules on the records it touches. Sending
the same request twice (`requestId`) changes nothing. A refusal shows the records or field that
would fix it, or, if that rests on records hidden from the person, says only that a rule doesn't
allow it.

## Replacing today's screens

A built-in screen, tool or method goes only when every line of its list of behaviours is shown to
work through the Space, on web, on the phone and through agents, against the same company's records.
Until then both are compared, record by record and person by person.
