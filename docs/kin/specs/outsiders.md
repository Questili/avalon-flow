# People outside the company

Someone with no account takes part in a Space through a link. Three jobs, one idea:

| Job                                        | In the definition                         |
| ------------------------------------------ | ----------------------------------------- |
| Anyone with the link fills in a form       | `add: applications`, `asks: [...]`        |
| One person is shown one record and answers | `of: quotes`, `show: [...]`, `do: [...]`  |
| Someone sees their own few things          | `of: clients`, `show: [...]`, `lists: {}` |

**The idea: a link is one more role, held by nobody in the company and tied to one record.** The
definition says what that role is shown and may do, as it does for any role. The engine reads,
decides and refuses through the same code, the database answers through the same SQL, and the
checker plays it like any other role. There is no second way in to keep safe.

## The words

```yaml
outside:
  apply:
    add: applications # one record is added; the sender is shown nothing
    asks: [name, email, cv]
  approval:
    of: quotes # the link is for one of these
    where: "stage != 'draft'" # optional: the link opens only while this holds
    show: [number, total, valid_until]
    lists: { quote_lines: { show: [what, qty, amount] } }
    do: [accept, decline] # moves; what a move `asks` and `offers` is its form
    by: [sales] # who may make one, besides owners
    days: 14 # how long it lives
  account:
    of: clients
    show: [name, owed]
    lists:
      { invoices: { show: [number, due, total, owed, pdf], where: "stage != 'draft'", sort: -due } }
```

`words` names it, as elsewhere. A list holds the parts of the record, or a kind with one link to it
(`link` picks one when there are several).

- **A worked-out value is the one an owner sees.** `owed` over only the records shown here would
  tell a client a wrong amount, so a value is shown in full or not at all.
- **A link field can't be shown or asked.** It would name a record nobody mentioned. Show a value
  such as `client.name`. A form can't ask for a person either: the choices would be the team.
- **`follows` doesn't apply here.** It hides a record from a role that wasn't given the one above
  it. Here the record is named outright.
- **A move that `makes` another record, and adding or changing anything else, isn't offered.**

## Making one, and taking it back

Owners, and the roles named under `by`, tap **Link** on the record or, for a form, on the Space.
The link is shown once, to copy or share. Nothing is sent by the app. The same sheet lists the
links that are out, each with one button, Take back. An agent can't make, read or see a link; it
can only say where the button is.

A link **stands on whoever made it**. Each time it is used the host asks again whether that person
is still in the company, may still make this kind of link, and can still see everything it shows.
When any of that stops being so, the link is dead. It also dies when it is taken back, at its end
date (30 days unless `days` says otherwise, a year at most; a form has none unless `days` gives
one), when its record is removed, when its Space is paused or archived, and when the live version no
longer has it. A changed definition changes the links already out, and the publish card says so.

## What the publish card says

One sentence for each, written by the host from the definition:

> People outside, by the link “Work with us”: Anyone with the link can send an application: name, email
> and cv. Owners and Hiring make them.
>
> People outside, by the link “Your quote” for 14 days: Whoever has the link sees one quote: number and
> total, with its lines (what and amount). They can tap “Accept” or “Decline”. Owners and Sales make
> them.

These lines have a card of their own, before any other, and are never shortened. A line appears when
a link is new or anything about it changes, and says "Links already out change too" when the change
reaches them.

## What it is recorded as

The change is by `outside:<record>`, never by a person in the company, and its `via` is
`link:<link id>:<who made it>`. History reads "Someone outside", through "a link Zoya made". `me` is
blank for them, so no field can name them as a colleague. A name they give is only a field they
filled in. Every word is stamped as coming from outside in the transaction that saves it
(`sealWords`), so an agent that reads it has its turn marked. Every file is marked untrusted.

## What the checker proves

The outsider is one more role in every check, with three laws no ordinary role is held to:

1. **Learns nothing more.** The role proof runs on it, as on any role: hidden records change nothing
   it is shown. It is tried with a second record of the same kind beside theirs.
2. **Is told nothing more.** A refusal is an answer too. A rule that can stop their act and reads
   anything the link doesn't show has to say `tell: true`, which is the author saying they may know.
   Otherwise the check fails. They read a rule's own words only where it says `tell: true`; for any
   other they read that it can't be done now. So `unique: [email]` on a public form fails until
   someone decides whether a stranger may learn who has applied.
3. **Changes nothing more.** Only the named add or moves are open to them, and those take only the
   fields that are asked for. Everything else is refused with one answer.

The SQL is compared with the second reader for this role too.

## The link and the page

`https://<host>/api/kin/out#<token>`. The token is 256 random bits. The host keeps its SHA-256 and
nothing it could be made from.

- **After the `#`, never in the address.** A browser doesn't send that part, so it is in no server
  log, trace, proxy or referrer, and a chat app fetching a preview sees an empty page. The page's
  own small script sends it in a header, and the host checks it before it reads a body.
- **One answer for wrong, expired, taken back and not yours**: the same status, words and bytes.
- **No cookie, no account, nothing from elsewhere.** The host writes the HTML; the page policy
  allows its one script and style by hash and nothing else. It works without the app's bundle.
- **Tries and sizes.** Each link has a count of sends for the hour and the day and of bytes for the
  day, kept in the database and counted before the body is read, refused ones too. Reading is counted
  by the minute. Files: up to 5 in a field, 10 MB each, 20 MB together, and only kinds people send: a
  PDF, a picture, a document. A name and first bytes that disagree are refused.
- **A file is only ever a download**, both ways: a type no browser opens, never a page. They get the
  files in fields the link shows and no others, named by a hash that means nothing elsewhere.
- **Record ids stay in.** `invoices:12` would say how many there are.
- **Its fixed words are in the language of whoever made the link**, from the languages the app has.
  Before a link is known, they follow the browser.

A send carries an id the page drew once, so a tap sent twice saves once.

## A host that can't be reached

A link needs an address a stranger's phone can open. That is `KIN_PUBLIC_URL`, or T3 Connect's
tunnel while it serves this host. Traffic goes to the host itself; the relay holds nothing.

**On a host with neither, links don't work, and nothing here can change that.** A home network, a
tailnet or the desktop app alone gives an address only insiders reach. There the sheet says so and
makes no link, instead of giving one that opens for the person who made it and for nobody else. A
host that is asleep or offline can't answer either: its page doesn't open, nothing is held for it,
and someone halfway through a form is told it didn't go through.

## Not here

Picking a record in a form, such as a free slot from a list; adding parts such as order lines;
paying; a reply to the sender; proving who holds a link. Whoever has it can use it, like a key.
