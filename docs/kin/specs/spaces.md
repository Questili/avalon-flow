# Spaces

A Space is software a company describes and Avalon Flow runs. An AI agent writes the description, the checker tries to break it, an owner taps to publish, and one engine stores the records, holds the rules and works out every figure. Chats and Files stay part of the app. Clients, projects, tasks, deals and money become Spaces like any other.

**The test that decides whether this is right:** no line of the engine knows what an invoice, a client or a task is. If one ever has to, the design has failed.

## Words

| Word | Means |
|---|---|
| Definition | The text that describes a Space. Every published version is kept for ever. |
| Kind | A sort of record, such as an appointment. It has one home Space; other Spaces can link to it. |
| Field, value | What someone enters; what a formula works out. Values are never stored. |
| Stage, move | Where a record can be, and the only ways between. |
| Posted | Can be added and reversed, never edited. For things that happened: money, stock, attendance. |
| Rule | Must hold after every save, on every record the save touches. |
| `waits` | Who a record is waiting on and until when. The app reminds them. |
| Role | What its holders see, are shown and may do. Nothing listed means nothing seen. |
| Example | A short story with the answers the owner expects. |

## Decisions, and why

**One typed formula tree, two readers.** Every formula is parsed and typed once. The product reads records through SQL written from that tree. The checker reads them through a second, in-memory reader of the same tree, because it visits far too many states to use a database for each. The two are compared for every definition before it is published; a check of the engine in our own tests would not show that they agree on *this* definition.

**A currency is a type.** Amounts in different currencies can be listed together but never added. A formula that tries does not compile.

**Totals are worked out on reading.** A stored total can drift from its records. If a page proves too slow, publishing may add a kept sum made by database triggers, and nothing else changes.

**One table per kind, named by number.** The database itself then refuses a wrong type or a link to nothing, and no word from a definition ever becomes part of a query. In testing, records held as JSON gave a wrong total without any error.

**Rules may not read today's date.** Such a rule would start failing at midnight with nobody doing anything. "Late" is a value. A condition that matters only at the moment of a move is `only_if`.

**A page is worked out by the host, for one person.** The apps draw what they are sent and never add up or hide anything themselves. A link someone can't open arrives with no id, because an id alone shows that two tasks share a client.

**The apps draw with their own components.** A definition can't choose a colour, a size or a layout. `spaceLook` turns a page into roles such as "main button" and "late", and each app maps those to the components it already has, so a Space looks like the rest of the app on iPhone, Android and web.

## Spaces used together

1. A link gives no access. Linking a task to a client doesn't let the task's owner open the client.
2. Both sides see a link. A project's page lists the tasks that point to it without anyone writing that down.
3. A Space can add fields and values to another Space's kind. They leave with it, and it can't change the other Space's own fields, stages, rules or access.
4. A rule lives in the Space with something to lose and works both ways: a project can't close with open tasks, and an open task can't join a closed project.
5. Publishing checks every Space that uses what changed. If a change would break another, both go live together or neither does.
6. An agent that drafts a second kind for something the company already has is stopped and shown the first. Only a person can keep both.
7. Several records in several Spaces are saved together or not at all. Rules are checked once, at the end.

## Before a Space goes live

All checking happens while a Space is being built or changed. The live version carries on untouched, and nobody using it waits.

| Step | Catches |
|---|---|
| Names, types, currencies | Formulas that can't mean anything |
| Exploring | Records that can never be finished, a repeat that counts twice, a posted amount that vanishes, a period that counts a day twice, a hidden record that changes what someone sees |
| Examples | A definition that disagrees with what the owner said |
| Breaking it on purpose | Examples too weak to notice a mistake |
| SQL against the second reader | A figure on screen that differs from the one that was checked |
| Against the live version | Records with nowhere to go, access that widened |

The checker runs in its own process with limits on time and memory. **Running out is "not checked", never "passed".** What it did not reach is listed. A new version of the engine makes earlier checks stale.

It can't know that a tax rate should have been 5, or that a rule was never mentioned. Two things narrow that gap: the owner answers one example without being shown the draft's answer, and an agent building something with money starts from a Space we ship.

## Publishing

An agent can draft, check and ask. Only an owner can publish. The card is written by the host from the definition and the check, never by the model: who can newly see what, what it stops, what it sends out, which totals change, which records need a look. Five lines at most; more than that is two cards.

The tap publishes only the version that was checked, by the engine that checked it, over the version it was compared with.

## While it is used

Each save is one transaction that checks the definition's rules on the records it touches. Sending the same request twice changes nothing. A refusal shows the records or field that would fix it, or, if that is hidden from the person, says only that a rule doesn't allow it.

## Replacing today's screens

A built-in screen, tool or method goes only when every line of its list of behaviours is shown to work through the Space, on web, on the phone and through agents, against the same company's records. Until then both are compared, record by record and person by person.
