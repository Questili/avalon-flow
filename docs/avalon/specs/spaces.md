# Spaces

A Space is software a company describes and Avalon Flow runs. An AI agent writes the description,
the checker tries to break it, an owner taps to publish, and one engine stores the records, holds
the rules and works out every figure. Chats and Files stay part of the app. Clients, projects,
tasks, deals and money become Spaces like any other once they match today's behaviour.

**The test that decides whether this is right:** no line of the engine knows what an invoice, a
client or a task is. If one ever has to, the design has failed.

## Words

| Word            | Means                                                                                                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Definition      | The YAML text that describes a Space. Every published version is kept for ever.                                                                                                            |
| Kind            | A sort of record, such as an appointment. It has one home Space; other Spaces can link to it.                                                                                              |
| Field, value    | What someone enters; what a formula works out. Values are never stored.                                                                                                                    |
| Stage, move     | Where a record can be, and the only ways between.                                                                                                                                          |
| `tick`          | The one tap a list offers at the start of a row: a move, or a yes or no. Only where the definition says so, since one tap can cancel something.                                            |
| `late`          | Which answers of a value or figure are shown as late. Beside such a mark the app adds no late of its own.                                                                                  |
| Posted          | Can be added and reversed, never edited. For things that happened: money, stock, attendance.                                                                                               |
| Removed         | One added by mistake can go: by an owner, or by whoever added it while nobody has changed it. Refused while it is locked or anything links to it. Its parts go too, and its history stays. |
| Rule, `only_if` | A rule holds after every save on every record touched; `only_if` is asked once when adding or making a move.                                                                               |
| `closes`        | A stage that shuts records of other kinds: those dated within its own days, or that link to it. They can't be added, changed or removed until a move opens it again.                       |
| `waits`         | Who a record waits on, until when, and while what holds. Ranked first on pages, reminded about, and checked so nothing waits on nobody.                                                    |
| Automation      | Something the Space does by itself: `when` a thing happens, `tell` people or ask the `agent`.                                                                                              |
| Role            | What its holders see, are shown and may do. Nothing listed means nothing seen.                                                                                                             |
| `holds`         | The Spaces kept inside this one, as tabs in one place.                                                                                                                                     |
| Asleep          | Live and checked with the rest, but met by nobody until an owner wants it. It has no records.                                                                                              |
| Example         | A short story with the answers the owner expects, and who takes each step.                                                                                                                 |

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

**A closed total is kept by its formula, not by a copy.** While a record is at a stage that `closes`
others, what it adds up must not move. Totals are never stored, so the definition is refused unless
everything such a total reads is shut with it: the closed records' own fields, their parts and its own.
A rate on another record is not, which is why a rate that matters later is kept on the record itself,
by `start` or a move's `sets`. The checker then does everything anybody could do while it is closed and
compares. A value that is meant to go on changing is named in `live`, and a move that may still happen
in `still`. Only a move opens it again, given to a role like any other.

**A kept value belongs to the record its link leads to.** It stays as it was when that record changes,
and is taken again when the link itself does. That is what lets a role be shown a kept rate exactly
where it is shown the rate it came from, while whoever recorded it is shown neither.

**A page that went out reads the company as it was then.** A record goes out at the move that gives its
number (`at`). From then on its pages, and every formula behind them, read the company's details as they
were at that change, so nothing about the company is copied onto a record and no definition lists what to
keep. `avalon_company_profile_past` holds what the details said up to which change, written by a trigger
whoever changes them. A record from before that table, or brought over from the old app, reads the first
details kept: those there were when it came. A correction is a change like any other, so what went out
stays as it was sent. A formula on another record reads the company as of that other record, which is why
an invoice still keeps what its taxes were called, for a credit note made after the company moved.

**Rules may not read today's date.** Such a rule would start failing at midnight with nobody doing
anything. "Late" is a value. A condition that matters only at the moment of an add or move is
`only_if`, which may read `today` or `now`.

**A page is worked out by the host, for one person.** The apps draw what they are sent and never add
up or hide anything themselves. A link someone can't open arrives with no id (`id: null`), because
an id alone shows that two tasks share a client.

**The apps draw with their own components.** A definition can't choose a colour, a size or a layout.
`spaceLook` turns a page into roles such as "main button" and "late", and each app maps those to the
components it already has, so a Space looks like the rest of the app on iPhone, Android and web.

**A page is laid out by the engine, and what it can't mend is refused.** It has one row of tabs, never
two. A screen's lists are tabs in one row, and the open one is all there is below. Where
the Space already has a row, of its own screens or the Spaces it holds, the lists stand under each other
instead: their first rows each, late ones first, empty ones left out, and a name that opens the whole
list. A list that would repeat a row above it, as "All" does, is only its name, last. Above them
stands one panel (`engine/panel.ts`): the page's first figure large, the others that aren't zero beside it, and at most two
charts with something to compare. What is held back waits in the page's menu, and a page with nothing
to add up has no panel. A figure says "of N you can open" when the person's role leaves records out,
never because of what the records hold, so the line itself gives nothing away.
Any number made of counts and sums opens its records (`service/behind.ts`): a list whose test is the
figure's own sums, read with the figure's own sight, so the two can't disagree and a definition says
nothing for it. A record that adds nothing to a sum is left out. Only a record's own page keeps its
parts apart: all its figures stand on top, a search leaves them there, and its charts come last. A long record or form folds. The less a definition says about layout, the less it can
get wrong. `instead_of` and other views are still read where a live definition says them, and refused
in a draft (`build/retired.ts`). `checker/ease.ts` then measures the pages as `spaceLook` draws them, so it judges what people get and not how the file
is written, and no rule in it knows what a record is about.

**A record past its first stage always says so.** Its page does, and so does its row in any list that
can hold more than one stage, for whoever may read it. Only a word that can't be the same at another
stage takes its place (`service/stageSaid.ts`): "Overdue" stands for issued, while "On track" would
hide that a project is on hold. A list the engine makes itself, as a client's invoices, goes by the same
rule, so one record reads alike wherever it is listed.

**What waits on someone who may only look falls to the owners.** It goes by what their roles let them
do at the record's stage (`waits/answers.ts`), so nobody has a badge they can't bring down.

**An imported number is given at the step where the app would give one.** A company's old invoices keep
their numbers. No command can carry a number: an import sends them beside its commands
(`numbers` in `types.ts`), and `decide` puts each in at the add or the move that gives that field, for
a record the same request adds, to someone who may make that move. So a row with a number goes through
its "Issue" and is no draft, that move's rules and questions apply, and nothing the checker showed of a
numbered record stops being true. Each count is moved past the numbers that come in before the app
gives one beside them, and again at every publish, since a new pattern may read an old number as its own.
Undoing the import takes back what it brought in locked, as long as nobody touched it since, and leaves
the counts where they are.
A number already on a record the importer can't open stops the whole import and names no row. The check
before it only warns that this can happen, so numbers can't be tried there for free.

**A Space inside another is only a place to find it.** `holds` groups whole Spaces under one row with
tabs. It changes no record, role or rule, so an owner moves one without a check. Where a part is
drawn is worked out from the live, unpaused holder and never stored on the part: pausing or
archiving the holder gives its parts their own rows back, and nothing can strand them. Addresses
stay those of the part, so every link keeps working wherever it sits. One level only.

**A file on a record opens by its field.** Nobody sets access on it. Files asks the engine which
records hold a file and whether this person may read that field on one of them, each time, in the one
place Files, chats, search, export and agents already ask (`filesThroughRecords` in
`store/held.ts`). Never copy that answer onto the file: it would outlive a role or a changed record.
A person who reaches a file only this way can open it, and changes it on the record.

## Who acts

One rule: **everything a Space does is done by a person, with that person's access.**

- People act by their role in the definition. Owners see and may do everything.
- An agent acts for the person it is working for, and never sees or does more than they may.
  In a chat others read, it answers with only what each of them may see: a record all may open, a
  field all may read, a figure or worked-out value whose every record all of them open and that
  goes by nobody in particular. That is read from their roles, never from how it came out. An answer says when it may be
  narrowed, whether or not it was. Changes and drafts stay in the person's own chat.
- An automation acts as whoever switched it on: the owner who published the version it came with,
  or the owner who switched it on again since. A later version moves only the automations whose own
  trigger or action it changes; every other one keeps its person, whoever saves, publishes, undoes or
  goes back, since nobody agreed to anything else. Moving a Space into another or out of it changes
  nothing here. If they stop being an owner, it stops and says so.
- An outside MCP client acts as the person who holds its key.
- A Space has no rights of its own, and neither has the link between two Spaces.

What an agent wants to change or send waits for a tap, and is then done by whoever tapped.

A chat hides any amount from people below owner level, except on a card made for one person, in
their own chat, from their own rights. That card seals each amount with the field it is from
(`service/ownAmounts.ts`), and every reader asks again, when it is read, whether their role gives
them that field. It goes by the field and never by the figure alone: a figure they may see in one
place is still hidden where an agent wrote it in a note, since there it may be another record's.

### Mail from a person's own mailbox

What someone paid themselves is read from their own mail (`feeds/ownCharges.ts`). The kind that takes
bills says where it goes: the shop, the amount, who paid and that it is owed back are its
`takes.bills` slots, so nothing in the engine or on a screen knows what an expense is.

- **Theirs alone.** The feed belongs to the person whose mailbox it is: only they set it up, turn it
  on, answer its questions or learn that it exists. To an owner it looks like nothing there. An
  agent can offer it only in that person's own chat, on a card only their tap takes, and the turn is
  private to them once their mail was read.
- **One sender, asked of the mail service.** Company feeds go through the arrivals ledger. A person's
  mailbox has no ledger, and none is made for this: the service is searched for the chosen address, so
  no other mail is listed, let alone read.
- **Their rights.** The Space lets a teammate add only what they could open afterwards, which is what
  they paid. Losing that right, or the last mailbox, only pauses the feed, as a role is often given
  back. Leaving the company deletes the feed, its mail's subjects and the shops they answered for, and
  so do 30 days without a way into the Space, whatever state the feed is in. The records stay.
- **The record says nothing of how it came.** Its history reads as if the person had added it by hand,
  to an owner and to an owner's agent, since "through mail" would tell them of the feed. Its words
  still carry the mark of a stranger's (`OWN_ROAD`, `outside.ts`).
- **Counting once asks when it can't be sure.** Amounts in two currencies are compared at the rates of
  the charge's own day (`work/referenceRates.ts`), only to tell whether they can be one payment: no
  amount shown, kept or added up is ever converted. A receipt and its card alert settle by themselves
  only for the same amount at the same shop, one alert for one receipt; anything else that looks alike
  waits for the person. Their word that a shop's receipt and a card's alert are one payment is kept for
  that pair of senders with the last few amounts, so a subscription billed in another currency than the
  card's isn't asked about each month, nor two plans at one shop. The next is settled when it is the
  only record it can be, no other mail was settled to it, and both amounts are near a kept one, each in
  its own currency. The shop's two names then share a yes. Another purchase there within three days and
  15% that sends no mail of its own is taken for it: accepted, as the mail list shows it. Adding one
  after all takes the word back. It is looked for in the transaction that writes, as two mails of one
  charge can be answered at once. A record the person can't open is not told of, or a mail naming a
  shop would find out what is there: the charge may then be there twice, which an owner sees.
- **A statement is looked at, not kept.** Its lines go to the person's screen and back
  (`feeds/ownStatement.ts`); only what they tick is stored, as records and the note that lets them take
  one out. So everything that stops it is an answer and not an error, since errors are written down where
  others read. A statement whose lines don't come to its printed totals shows none.
- **Each line becomes money owed to a person, so nothing is guessed.** What a file doesn't prove is asked
  once for all of it, or the file is turned down with what to do. Its days and its currency are never
  settled by a bank or a country it names, as that can be a holder or a street. A sign alone proves no
  direction: only a Cr or Dr, or balances it comes to. One amount column is asked about otherwise.
- **Lines and records are matched as a whole.** A line is posted up to five days after its charge, so a
  line that takes the nearest record can leave a later one looking new. As many lines as can have a record
  get one, each record one line, and it is matched again with every line of the statement in the
  transaction that adds: another device, a mail or a person can have added one meanwhile. What they took
  out stands for its line too, or that line would take the record of another.
- **What only its person can tell is said, and not ticked.** A record in dollars may be any rupee line of
  that shop in those days: with one such line it is that one, with more each says it may be there. The
  day's rate, where there is one, says which it likely is. A record no line is may still be a part of
  one: a split bill, a tip, a posting up to ten days late, or another name in another currency at the
  day's rate. A mail like that waits. One whose own mail came is whole, so the next coffee there is not
  asked about.
- **The model is sent only words that can name a shop** (`feeds/readLines.ts`), and not a line with things
  cut out of it: every bank writes its numbers in its own way. Nothing with a digit in it goes, in any
  script, nor what counts by one. People's names do, which the guide says. Without a model the lines still
  show, in the bank's words, and a shop's standing yes counts only when nothing else is in the line.
- **A receipt finds its subscription by payer, shop and amount** (`feeds/subscriptionOf.ts`), and which
  kind and fields those are is the Space's `takes.subscriptions`. Any price it had before counts as its
  price. Two that fit are told apart by which renews about then, else the person is asked. A subscription
  that is the company's or somebody else's is never named to them.
- **Only what was paid is a payment.** The reader says which mails are, and two things don't rest on it:
  a day still to come, and a missing amount, wait for the person. The subscription's own price is used
  only when they tap, and the record's title says so (`feeds/ownCharges.ts`).
- **Their mail answers before they are asked.** A question with `ask_on` waits until the person's own
  senders are read up to its day and nothing of theirs about it is open, four days at most
  (`feeds/mailMayTell.ts`). Only senders they added are looked at: the rest of a mailbox stays unread.
- **Old mail needs no saved place of its own.** Every mail found is a row before it is read, and each is
  finished in its own transaction, so a restart lists again (seconds) and reads only what still waits.
- **One card can take all of a person's subscriptions** (`feeds/ownPlan.ts`). Their old mail is read first
  (`ahead_to` on the feed) and held: nothing is added before the tap. The tap writes the subscriptions,
  their old payments and the yes to each sender and shop in one transaction, or none of it. That yes is
  for a shop's subscription receipts alone (`avalon_engine_own_follows`); anything else from the shop
  asks once. Renewals with no receipt are worked out each time and never stored. Nobody else can read the
  card, an owner neither.
- **A card that is over takes back what was read for it** (`feeds/aheadOver.ts`). Once no open card names a
  sender, after a No, a newer card without it, or a day with no card at all, one that was there before goes
  back as it was (`ahead_was`) and its held mail asks about its shop again. One read only for the card is
  forgotten. This is worked out from the cards each minute, so a restart misses nothing. Mail that came
  after `ahead_to` is never the card's: it rings while the card still stands.
- **A mail in words already read twice needs no model** (`feeds/mailShapes.ts`). What is kept is a hash
  of the mail's words without its links, numbers and months, and where the values stood. Any doubt, such
  as a value that reads two ways, goes to the model. Deleting the feed deletes them.
- **Read to the last page, or not at all.** How far a mailbox was read moves on only once a listing
  reached its last page. A page that fails ends the listing and the next begins at the first page, or
  what came between would be lost. Asked too often, the mailbox is left alone for ten minutes or as long
  as it says, and the listing goes on from its page. A company mailbox that was shut for long leaves a
  gap in the arrivals ledger, and each sender a Space takes is searched for in it
  (`feeds/collectMail.ts`). The ledger notes sign-in mail and such a search doesn't, so every mail is
  checked for a code where it is opened, before a word of it is kept or sent to a model.

### Kept up to date by an app

An owner can have a connected service fill one of a Space's kinds and keep it in step
(`spaceEngine/sync/`). In the code this is a **sync**, since "source" already means a Space's definition
text. What is read, what fills what and how often sits beside the definition, as a mailbox does: a
connection belongs to one company and changes without a check.

- **No model reads it.** One read-only tool is asked for all its pages on a clock, through the
  connection's own sign-in and guard (`spaceRead` in `ConnectionsService`), and only while an agent's
  helper might run that tool unasked. Paused, signed out, changed or set to ask: it waits and says so.
- **How often is each one's own choice,** 30 minutes unless an owner says otherwise, since a read costs the
  service something too. "Late" is measured against it. After a failure it asks again sooner than a long
  one would, then less and less often.
- **Everything is read before anything is written.** A page that fails writes nothing. A list that
  broke off updates what came, and only a list the service calls `whole` says what is gone.
- **The service's own id decides which record a row is**, never its name. A hash of the mapped values is
  kept beside each row, so the same answer twice writes nothing: no history, no refresh. `updatedAt` is not
  looked at, as some services move it by themselves.
- **Gone is not deleted.** A row no longer listed leaves lists and counts as an undone import does, keeps
  its links and history, and comes back when it is listed again.
- **What the service fills is closed here to everyone**, owner, agent, move, import and undo alike. The
  store holds it (`sync/fed.ts`), after the engine decided, so the checker and its proofs know nothing of
  it and no Space needs a new check. The fields beside them stay people's.
- **The service acts, not the owner who set it up.** Otherwise that owner would never be told of a new
  row. It reads only while they are still at owner level.
- **The first fill is no news**, as an import isn't. Later reads are, under the limits every automation has.
- **Hand-made records are put away when the first real rows arrive, not when it is set up**, so a key that
  is wrong empties nothing. When not one of those rows can be kept, they come back in the same read and the
  next one is still the first. Taking the service out brings exactly those back. Disconnecting leaves what
  was read as ordinary records, marked as no longer kept.
- **A value that doesn't fit is left blank**, and the row says why. Showing the old one would show what the
  service no longer says.
- **Written 250 at a time**, each part with what is known of its rows, so others can write in between and a
  restart goes on from there.

- **An agent is told where it is from, and when it is old.** `space_find` and figures answer with a `from` line:
  the service and as of when, or that it is not current, why, and to say so. `space_map` names the fields
  that are changed there. Kinds people keep themselves get no such line.

It fills text, numbers, money, dates, choices and yes/no. Links, people, files and steps need more than a
value to be told. Kinds that are posted, repeat or are parts can't be kept this way.

## What a Space does by itself

`automations` are part of the definition, so a Space arrives with them working. They are compiled,
checked and versioned with everything else, and written out in words before it is published. A chat's card has
one line for what only tells their own people something, and names what an agent does or what
changes records.

- **Each can be switched off** under Manage, without a new version. Off stays off when the Space is
  published again: only a person switches it back on.
- **Starting is quiet.** What was already late or already past a limit when one is switched on is
  not announced. Neither are records moved in from the app's older lists or from a file: nothing
  about them happened now, so no automation starts on them and what is late among them reminds
  nobody. What becomes due after that reminds as usual.
- **Many at once are one notice** with the count, and each person's count holds only what they can
  open. Past its limit for the hour an automation waits and tells the
  rest together; how much people record never switches it off.
- **Who did it isn't told**, except an owner who asked to hear of all of it. What one save gave a
  person is one message, and an asker told of a step isn't told again that the record is finished.
- **`needs`** names the kind of connected app an agent can't do without. Until that person or the
  company has it, the automation waits; it doesn't fail or pile up work. What happened while it
  waited is counted in its history and not replayed.
- **A waiting agent holds no words from the Space.** Between queueing and its turn a chat can gain
  a reader and a record can change hands, so what happened is read when the turn starts, for whoever
  is in the chat then (`triggers/wakeNow.ts`). If someone there can't read it, or the record was
  taken back, there is no turn and the history says why.
- **Giving an agent a record opens that record, not the giver.** The agent works in Spaces with the
  giver's rights, but their own mailbox, connections and keys stay closed: they asked for none of
  those. These turns count towards the hour like any the automation starts.
- **A repeating record is the one thing it adds by itself.** The next comes once, when `repeats.when`
  comes to be so: in the save that made it so, whichever record that was, or by the day when it reads
  `today`. The day is looked at by the same sweep that reminds people (`waits/rounds.ts`), and it is
  done by the owner who published the Space. Of old ones brought in together only the last goes on,
  and one somebody added already counts as the next. With `roll` its own date moves on instead, one
  round at a time and only in that sweep, so `when` can hold it at a round until another record
  comes, as a subscription waits for its payment.
- **A question is asked once.** A wait with `ask_on` starts on that day and is told once, in the words of
  its `say`, by the same reminders. It is never due or late, so nothing repeats it: moving the day, as
  "look again later" does, is what asks again.
- **No loops, by two means.** A telling changes no record, and an agent's changes wait for a tap.
  When a tapped change would set off an automation that led to it, the chain is cut
  (`triggers/limits.ts`). Agents may pass work on to one another; it stops where it comes back to
  one it already woke. That can't be read off a definition, because it depends on what the agent
  asks for, so the compiler refuses only what is certain: two that do the same, one that repeats the
  app's own reminder, one that watches the parts of a record.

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
6. A ready-made Space brings what it can't do without: what its records must link to or are made as,
   and what it `holds`. The rest of what it names goes live **asleep** (`asleep.ts`). Nothing is cut
   from a definition for it, since a rule such as "hidden if its project is hidden" has to stay true.
   The company is read through a view that lists only what is awake, so pages, forms, search, files,
   automations and agents leave the rest out without knowing. A name someone sends is asked of
   `isListed`, because looking one up still finds it for the rules.
7. A company's own Space may bring a kind only a sleeping one has. It takes that one's place when
   everything else still fits it; otherwise the sleeping one goes by another name from then on
   (`build/together.ts`), and isn't offered again.
8. An agent that drafts a second kind for something the company already has is stopped and shown the
   first. It may say they are different things; the card then tells the owner there will be both, and
   only their tap keeps them.
9. Several records in several Spaces are saved together or not at all. Rules are checked once, at
   the end.

A definition never lists countries. Where a country has its own word for something, the definition
names a company detail (`words: company.tax_id_name`), and a field only some companies use says which
(`applies: { company.has_second_tax: [yes] }`). What each country calls and does is one row of the
table in contracts' `avalonRegion.ts`. Until a new company's country is chosen it has no currency, and
an amount typed then is refused rather than saved as somebody else's money.

## Before a Space goes live

All checking happens while a Space is being built or changed. The live version carries on untouched,
and nobody using it waits. The checker runs in its own worker process (`checker/process.ts`), one
check at a time, with time and memory caps, streaming progress as it goes.

| Step                          | Catches                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Names, types, currencies      | Formulas that can't mean anything, or a new money figure with no example                                                                                                                                                                                                                                                                                          |
| Examples                      | A definition that disagrees with what the owner said, or a Space with no examples                                                                                                                                                                                                                                                                                 |
| Money left open               | A new kind whose amounts are added up while anyone who may edit one can still change them: not posted, with no stage, parent or closing. An example that edits each such amount shows it is meant (`checker/unlocked.ts`)                                                                                                                                         |
| Pages people can use          | Two things that read the same, rows nobody can tell apart, a record no page leads to, no page at all, a red number that never goes down, or a first day with nothing to begin. On a live Space, only what the change makes worse                                                                                                                                  |
| Against the live version      | Dropped kinds, stages or choices, changed field types, flipped `posted`, or live records that wouldn't fit when going back to an earlier version                                                                                                                                                                                                                  |
| Exploring small worlds        | Records that can never reach `done` or only by rewriting the past, a total that changes with paging, a period that drops or double-counts a record, a posted sum that moves without an add or reversal, a posted duplicate accepted or refused instead of asked about, a wait naming nobody, a live record left stuck by a new version, or a part nothing can use |
| Role proof and role checks    | Hidden records changing what a role sees, what the app fills in for it, or what a refusal tells it                                                                                                                                                                                                                                                                |
| Breaking it on purpose        | Examples too weak to notice a small mistake in a formula, rule or stage's `done`                                                                                                                                                                                                                                                                                  |
| SQL against the second reader | A figure, count or field from SQL that differs from the in-memory reader                                                                                                                                                                                                                                                                                          |

When updating a live company, `touchedBy` (`checker/touched.ts`) narrows the check to the kinds,
figures, lists and roles that changed: unchanged kinds are tried only where they interact with what
changed, and planted mistakes are asked only of touched places.

### A printed page's own look

A look is options the one page template reads (`prints/look.ts`), never a template or words of a
company's. A free template can't be made safe by reading its PDF back: it can cover, swap or invent
what the page says in ways no comparison sees. So a wish a look can't meet is a new option, not a way in
for templates.

It is kept with the company's details, by kind, so a record that went out finds the look of then by the
same change number that finds its address of then. Only an owner's own tap changes one.

### A printed page on a mail

Send refuses a page printed from a record once the record would print something else, such as an
invoice after a payment. Each PDF is known by its bytes (`files/printedPages.ts`), so the one check
before a mail leaves (`printedChanged` in `connections/Sending.ts`) holds for a copy or a file under
another name as well. Anything new that files a printed page needs nothing of its own. A page a person
uploaded, even one they downloaded here first, or an earlier version they brought back in Files, is
what they meant to send and goes as it is.

The refused mail comes back by itself on a new card. Its agent is told only when it can't, or it would
make the mail a second time. If it does anyway, a mail in the same chat to the same people with exactly
the same records is that one made again, whichever id attached them. This holds only for a mail refused
for its PDF, also once it came back: any two others to one person stay two, whatever file they share.
Words a person saved on a card stand until that person writes to the agent again.

### The same question is searched once

The search looks at what Spaces do and never at what they call it. So a pass is kept under a key of
what they do (`checker/behaviour.ts`), beside what was live and which parts were narrowed to, and
answers the next check with the same key (`checker/passes.ts`).

- **Left out of the key:** what kinds, steps, fields, values, figures and the Space are called, its
  icon, what a wait and an example say, what a printed page holds, and the letters of a number's
  pattern. A refusal can name a field or a step, and two that read alike pass for one, so which of
  those labels are the same stays in. So does the whole pattern when a formula, a uniqueness rule or
  another number could tell it by its letters. When unsure, it stays in.
- **Always looked at:** that it reads, its own examples, what differs from the live version, live
  records, and its pages. Words can break those.
- **Where passes come from:** the company's own last checks, and `starters/passes.json` for every
  company of unchanged ready-made Spaces. A live Space whose words alone changed needs none but its own.
- **A pass is only as good as its search.** It carries a fingerprint of the files a search runs, so
  one from another search is never read. After changing those files or a ready-made Space, run
  `node apps/server/src/avalon/spaceEngine/starters/makePasses.ts`; a test fails until you do.

### Examples that are untrue already

A live company can have an example that no longer comes out as told, after a change to the engine or the
move from the old lists. It can't stop every other Space from changing, and it can't vouch for anything:

- One that is untrue live doesn't fail a draft of another Space. "Live" is all that runs now (`live` in
  `CheckAsk`), never `before`, which leaves Spaces out when an earlier version returns.
- Every example of the Space that changes has to come out as told, and every one that is true live has to
  stay true, in any Space.
- Only one that comes out as told can notice a planted mistake. A Space left alone whose examples were
  untrue isn't asked to notice any, and a pass kept for that answers no question without it.

### Role proof

Every read goes through `eyes` (`sight.ts`), which leaves hidden records out. Taking hidden records
away can therefore change a role's view or answers only through visibility rules (`see`) that read
across kinds the role doesn't open in full, fields auto-filled (`start` or move `sets`) from hidden
records into fields the role sees, rules the role runs into that rest on hidden records, or values
explicitly marked `in_full`.

Before searching a role's worlds, `proveRole` (`checker/roleProof.ts`) checks those paths directly
on the formulas:

- **No holes found:** the formulas alone show that hidden records cannot change what the role sees
  or what is filled in for it. Any access or refusal dependencies are reported as notices for the
  publish card. The checker still runs a small sanity sample of states per role world to catch
  engine bugs, without marking the role unfinished when larger worlds are not exhausted.
- **Holes found:** the checker explores the role's worlds and compares `view` and `decide` against
  the same state with hidden records removed (`withoutHidden` in `checker/roleEyes.ts`, keeping only
  hidden records that hold up visible ones). Any unfollowed combinations or unexamined states make
  the check `unfinished`.

### Whether people can do their job in it

Every rule can hold in a Space nobody can work in. So before the long search, `checker/usable.ts` asks
whether its people could use it. What it refuses is known in a moment.

- **Its pages** (`checker/ease.ts`), as each role is drawn them on the first day, in use and full. A full
  page is the examples told many times over, so rows are proven alike only within one telling. Where each
  example adds just one, rows alike across two of them are told. A red number, on whichever Space's page,
  is worked out again long after: one that has gone down by then, or shown for a day or a month, is right.
  One that only a change to the finished records themselves would bring down is told.
- **Its examples, held to what they say.** `people` says what each person in one holds and `who` takes a
  step. `checker/stories.ts` replays the example and asks, before each such step, whether that person's
  role allows it and whether a page they are drawn has a button for it. Each role that does anything
  needs one example of its job. Without `who`, a step is an owner's, as every step once was: that is how
  a Space could pass while nobody but an owner could finish anything in it.
- **A new field has to be good for something** (`checker/unread.ts`). One that no page or print shows and
  no formula or automation reads on that kind is refused. One that something reads, or that only a role isn't shown, is
  told: `hides`, beside a role's `show`, says that leaving it out is meant.
- **What is only likely to be wrong** (`checker/walk.ts`) is told to whoever builds it, as `hard` in the
  report: a step only an owner has, an add nobody may correct, a wait on someone without the step that
  ends it, a count of more than its reader can act on. Any of these may be meant, so none stops a Space,
  and no owner is shown them. An example where an `owner` takes the step says that it is meant.

Two things are never refused here, only told as `hard`:

- **What was so already** in the live version, or in the version or ready-made Space it was made from. A
  Space from before these rules still takes an urgent fix, even when a new example is the first to come
  to an old gap.
- **What an owner changes by hand in Settings.** They decide, and nobody is there to write the example or
  the list this would ask for.

### What "passed" means

A check (`checker/full.ts`) ends as `passed`, `failed` or `unfinished`. Limits count situations,
never wall-clock seconds, so the same draft gets the same verdict on any machine; the worker's time
and memory caps are only hard stops against a hang or runaway memory, and tripping either returns
`unfinished`.

**`passed` requires a full check with zero problems and nothing structural left out:**

- Every combination of records, stages, choices and blanks (`outlines`) in each world was followed
  to the end.
- No structural limit left a governing interaction untried (such as a count threshold higher than
  the world holds, two interacting kinds never tried together, an add/move/edit with too many field
  combinations to try all of them, too many significant dates to advance past, an exhausted
  finishing search budget, or a role with holes whose states were cut short).
- Kinds whose finishing depends on rules in other kinds outside their slice are checked in focused
  cuts (`finishCone` and `cutTo` in `checker/cone.ts`), with any apparent failure replayed in the
  whole company to confirm or expand the cut; an unresolved suspect makes the check `unfinished`.
- Every example passed, every reachable planted mistake was caught (including `done` tested at every
  stage), and SQL matched the in-memory reader on every checked state.
- Every page the examples lead to could be drawn and sent, for an owner and for each role, as somebody in
  the examples who has records there, and nothing on them is refused as too hard to use. No check can
  tell that a word means nothing to its readers, that nobody knows an answer yet, or that a list can
  never fill for one role.
- Everyone an example names could take the steps it gives them, and each role that does anything has one.

**`unfinished` is never `passed`, and cannot be published.** Everything left out is listed under
`unchecked`. A quick check always returns `unfinished`. A new engine fingerprint (`ENGINE_ID`) makes
earlier checks stale; its second part names the search alone, and passes hold for as long as that does.

### What is sampled

Even when a check returns `passed`, continuous domains and large state counts are bounded and
sampled, and the report discloses this under `unchecked` (`checker/full.ts`, `check.ts`,
`world.ts`):

- **Amounts, days and words** are tried only at the edges formulas name (comparison boundaries and
  just past them, half-amounts for money, zero when ruled, blank, month boundaries, today, and date
  spans written in formulas).
- **World size and date advances** are bounded to the small number of records each kind's rules
  require together and a small number of date advances. When several of every kind at once would
  overflow, the checker splits into worlds with several of one kind at a time and one of each other;
  if rules tell apart several of two kinds at once (`tellsApart`), that split is reported and counts
  as `unfinished`.
- **Numbers** are tried as the app writes them, not as an import may bring them. Which step has one and
  that no two are the same holds for both, so this is reported only when a formula compares a number.
- **Look-alike states** that agree on every comparison (differing only in amounts, days or words)
  are collapsed by `likeness`; skipped look-alikes are counted and reported.
- **Repeated finishing searches** on the same outline are trusted once a fixed number of states of
  that outline are shown finishable; the trusted count is reported.
- **Secondary checks sample reached states:** paging, planted-mistake reachability, SQL parity
  (across the owner, each role alone and all roles combined), and proven-safe role sanity checks
  each run on a bounded sample of reached states rather than every state explored.

No check can know whether a formula matches the owner's business intent (such as whether a tax rate
should be 5% or 18%, or a rule nobody mentioned). One safeguard narrows that gap: every new money
figure must be pinned by an example, which the owner can look at in the draft.

## Publishing and managing

An agent can draft, check and ask. Only an owner can publish, give or take roles, pause, resume,
archive or bring a Space back. Pausing, archiving, or a change to a kind's `waits` never silences open
records unsaid: the card counts them and names the first few (`waits/goingQuiet.ts`), and pausing and
archiving keep the count in the Space's history. Their reminders go on from Promises and dates unless
the owner says to let them go. The publish card (`build/card.ts`) is written by the host from the
definition and the check, never by the model. It is one card. In chat a change says only what people
will notice, worst first; what doesn't fit is on the Space's page, and the card says so. That page
says it in order: what is new, what goes, who can do more, what happens by itself, and the rest folded
under **All changes**. A line may be folded only if it takes nothing away, sends nothing and lets nobody
see or do more. A ready-made update opens with our own lines instead of the list of what it adds. Who
sees or does more is never what is left out or folded, and whatever a role isn't shown on a kind it opens is named or
counted, never passed over: an owner can't otherwise tell a good draft from one that forgot to hide
something. Its lines are about people, not roles (`build/peopleWords.ts`): all that a person's roles and
everyone's give together before, against after. A loss that rests on a test the host can't compare is
said as "may".

Someone who isn't an owner can still get a change going: their agent asks an owner on a card that
names each new part. The owner's tap is their own ask for those parts and no others (`tappedBuilds`
in `work/ownRequest.ts`, held to by `build/askedBuild.ts`), so the turn it wakes drafts them and
posts the publish card. It never covers who may see or do more, and it is an owner's typed ask that
does.

A publish can give roles too, when the owner has said who should have the Space. They are part of
what the card is sealed to (`sealOf` in `build/drafts.ts`), so a card asked for without them can't
stand in for one with them, and both are saved in one transaction or neither is. A card closes when
its draft or anything it was checked against moves on.

The tap publishes only the exact draft rev that passed, by the engine that checked it, over the live
company definition it was compared with. A change to a live Space waits on that Space's own page,
over its real records, and one waits at a time. Its owners see it there, and never as another Space.

Undo and going back are one act (`restore` in `build/build.ts`), today or in a year. It is an
owner's tap, and it publishes that exact version as a new one:

- It takes back what the versions after it changed in the definition, and never a record. When a
  record holds something the version has no place for (`store/fits.ts`), nothing changes and one line
  says what stands in the way.
- What a later publish itself changed on records, such as the stage or choice Settings moved them to,
  goes back with it, except where someone has changed that since: then theirs stays. A version without
  stages clears them, with a line in each record's history, so no record is ever at a stage its live
  version doesn't have.
- A detail that left kept its column, and going back reads the very column that version had, written
  down with the version. Versions from before that was done (`K329`) have it worked out from when each
  column left, which the migration froze: it only tells while no version has gone back to an older
  column. Where the clock ran backwards nothing tells, and going back says so. Nothing is copied
  between columns to fill a blank one, because a blank can be something a person cleared. Only what
  people wrote or cleared after that version ended, under the same name in another column, is
  brought over, as a line in each record's own history
  (`store/goingBack.ts`). Where that version can't read it, it stops the way back.
- A detail the version doesn't have stops an owner's tap only where someone wrote in it since that
  version ended. So Undo right after always works, and gives exactly what was there. An agent's draft
  of an earlier version may take a filled-in detail away, since its card says so.
- Where it would show someone what was written while they couldn't see it, it asks once first, by role
  and detail, or by person where they came or got the role only since (`shownAgain` in
  `build/peopleWords.ts`). The publish itself looks once more for anything written after that. An
  agent's card carries the same line. For the same reason only an owner reads the history of a detail
  that had the name of one of now (`store/logged.ts`).
- What differs only in looks needs no check. Nor does Undo of the last publish, when that changed one
  Space only and was made on this very engine, and nothing was published or paused since: it puts back
  the company that was running until then (`stood` on the publish's note). A pass alone would not say so
  after an update of the checker, and Undo would wait minutes for a new one. Anything else needs a pass by today's checker, for that
  exact text beside today's other Spaces. A kept pass is used at once. Without one the check runs
  behind the tap, and going live follows the pass, over the live version the owner tapped on; if that
  moved on meanwhile, nothing changes.
- A change that waits is neither replaced nor lost: it is compared again with what is live then.

Which Spaces sleep is read from the history alone, so it goes wherever the history goes. Only
an owner's tap wakes one, on the usual card; it needs no new check while the engine that last passed
it is the same. Archiving is blocked while another live Space uses its kinds, unless it is empty and
none needs it: then it goes to sleep. What sleeps goes and comes back with what it stands on.
Bringing an archived Space
back goes straight live only if the engine and every Space beside it are unchanged, otherwise it is
checked first and waits for a tap.

**Promises and dates is in every company** (`spaceEngine/promises/`): a Space like any other underneath,
so its waits, rights, history and Undo are the engine's. It can't be paused, archived or changed, it is
left out of every list of Spaces and out of checks unless a Space is built on it, and other Spaces may
link to it or add to it with `uses`. It never holds anything back:

- An entry that names a record (`record`) stays silent while that record waits for someone by a day, and
  finishes with it, so there is one reminder. The id is held as text: a link would stop the record from
  being removed.
- Pausing, archiving or publishing puts what would no longer be asked for on the list in the same
  transaction (`promises/keepOn.ts`), so it is there or the change didn't happen.
- In a turn that read words from outside the company, changing or closing an entry waits for a tap.
- A company that already had a Space of that name keeps its own, and has no such list.

**Adding a ready-made Space is the same publish in one tap.** `starterAdd` (`build/buildStudio.ts`) drafts it
as it ships, runs the same check and publishes that draft, for the owner who tapped and by no tool.
The list, preview and Add name the same shipped revision, including its dependencies. Two simultaneous
Adds can need each other's text without either tap waking the other Space. It
refuses one somebody has changed, or one that stands on a draft somebody has changed: those go live
from their own draft page, where what changed can be read. It asks about access but gives nobody a role. A failed check
leaves the draft with its report for an agent, and tells the person only that it wasn't added. What a
ready-made Space shows before that is one invented company (`starters/samples.ts`). Its own examples
are the checker's cases, and the invented company never reaches the checker.

### A newer ready-made Space

At host start, an unchanged ready-made Space can take a checked update to labels and layout
automatically. Owners see it on the Space with Undo. Going back keeps that update from returning.
A custom copy, a pending change or anything that might change how the Space works waits for review. `build/newerJoin.ts` joins three texts part by part: the ready-made one this Space
goes by, what is live, and the ready-made one now. `build/newer.ts` makes that an ordinary draft.

- **What it goes by is written down at each publish** (`ready` on the note, `build/goesBy.ts`). Version 1
  can't stand in for it: an agent often changes a ready-made draft before it first goes live, and the
  move from the old lists makes each one fit the company, so version 1 already holds changes of theirs.
  Where nothing was written down, it is the shipped text nearest to version 1, of those with all their
  kinds, steps, moves and fields still in it (`starters/before` holds the older ones). A wrong guess is
  safe because whatever differs from it counts as theirs: it keeps too much, or offers again what they
  took out, and the card shows that. What they may have put back to an older shipped wording is replaced.
  The card names it only when something else of theirs says they began with the later text, as a change
  named that nobody made costs more trust than one missed: the card lists every change anyway. If no text
  is all there, nothing is offered. A version that goes back goes by the text of the one it
  leaves, so an update that was undone isn't offered again.
- **What an owner changed is held whole where halves would mislead:** a role's rights on a kind, a test and
  its words, and a list there was none of before, since no list may mean everything. An example of theirs
  holds back what would make it untrue.
- **What works today still does.** A part that can't be read beside what they have is left out, and so is
  one that makes an example untrue which holds now. The card names what was left out, and it is offered
  again once it fits, as when the Space it leans on was brought up to date too.
- **Steps, choices and kinds never go this way**, nor does a field with something in it. A rename in a
  text reads as one gone and one new, so records keep the old name until someone moves them.
- **Its check leaves out one thing**, as for a change made in Settings: whether the examples would notice
  a planted mistake. All of it either shipped or was live, and nobody is there to write sharper ones.
  Any edit makes it a draft like all others.

## While it is used

Each save is one transaction that checks the definition's rules on the records it touches. Sending
the same request twice (`requestId`) changes nothing. A refusal (`refuse.ts`) shows the records or
field that would fix it, or, if that rests on records hidden from the person, says only that a rule
doesn't allow it.

## Replacing today's screens

A built-in screen, tool or method goes only when every line of its list of behaviours is shown to
work through the Space, on web, on the phone and through agents, against the same company's records.
Until then both are compared, record by record and person by person.
