---
name: verify-avalon
description: Verify Avalon end to end without paying for a model. Starts an isolated, seeded Avalon, acts as its seeded people on the web and over RPC, runs agent tools through the real MCP entry point with a scripted agent, and reads fake mail and the database. Use to prove an Avalon change works for owner, co-owner, lead and member, to reproduce an Avalon bug, or to run the lifecycle scripts. Use test-t3-mobile for the phone itself.
---

# Verify Avalon

`node scripts/avalon-verify.ts` drives an Avalon dev instance the way its people would. Everything runs on
this checkout's `.t3/avalon-verify/<instance>/`: never the live `~/.t3/userdata`, never a real model,
never real mail. Output is short and stable; every error says what to do next; every command can
be run again.

## Verify a change: one command

```bash
node scripts/avalon-verify.ts verify <scenario>… [--fresh] [--down]
node scripts/avalon-verify.ts verify edited-mail-reaches-agent task-chat-push-lands   # names in scripts/
```

It runs `up`, restarts the people's browsers under a wire recorder, runs each scenario script and
prints `PASS`/`FAIL <name> <seconds>: <line>` per scenario, any `KNOWN GAP` line, and the
evidence folder: `.t3/avalon-verify/evidence/<instance>/<time>/` (kept across `--fresh`) with each scenario's log and kept
outputs, `wire.jsonl` (every WebSocket frame and HTTP response of every person's browser and RPC
connection, with bytes and the RPC it belongs to), `wire-summary.md` (bytes per person per kind),
`mail-sent.json`, `push-sent.json` and `result.json`. Exit status is 0 only if all passed. A cold
`--fresh` run of the five scenarios below takes about five minutes with no model and no window.

Write the scenario first, watch it fail on the unfixed code, then make it pass. A scenario is a
short bash script from `scripts/lib.sh` (below): act as the people, then assert on what each one
sees (`web snapshot`), what left the building (`mail sent --json`, `push sent --json`, `push tap`),
what the agent was told (`prompt wait`) and what the database holds (`expect_row`,
`expect_no_row`). Use `$RUN` in every name so it can run again on the same instance.

| Scenario                      | Proves                                                                                                                                                                                                           |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `edited-mail-reaches-agent`   | the owner edits a mail card and sends it: the edited body goes out and the agent's next turn quotes it                                                                                                           |
| `mail-saved-on-notifications` | a co-owner saves an address on a mail card opened from Notifications: the card, its row and the owner's chat show it, with no error, and nothing is sent                                                         |
| `dismiss-all-mine`            | dismiss all closes the caller's questions live on their open page; the agent isn't woken and reads them on its next turn; a teammate's stays; a repeat clears none                                               |
| `question-in-own-words`       | a question without choices is a words card; an empty answer can't be sent; the words reach the agent                                                                                                             |
| `owner-devices`               | own device current and kept; another removed and cut off; chat-only and teammates refused; a second browser signs out from Devices & sign-in, the first stays in                                                 |
| `task-chat-push-lands`        | a message in a task's chat rings Zoya's phone once with it; the phone's own tap handler opens the chat at that message                                                                                           |
| `connector-journeys`          | standing connector & mailbox matrix (8 Gmail/Outlook mailboxes, bank/bill arrivals, Calendar, GitHub, Custom MCP, presets × own chat, shared chat, mail rules, check-ins, personal schedules, delegated helpers) |

### Standing connector & mailbox grid

```bash
node scripts/avalon-verify.ts connector-journeys --fresh --down
# or via verify directly:
node scripts/avalon-verify.ts verify connector-journeys --fresh --down
```

Driven from one declarative table (`scripts/avalon-verify/connector-journeys.table.ts`) and a known-gaps file (`scripts/avalon-verify/connector-journeys.known-gaps.json`). Cells failing on `main` are asserted as the desired behavior and recorded with their fixing branch in `connector-journeys.known-gaps.json`: a run is green only when every listed gap still fails and every other cell passes, so a PR fixing a gap must remove its line. Writes `GRID.md` and `grid.json` into the scenario's evidence folder. Give it an instance of its own: it has agents read people's own mailboxes, and from then on their relays wait for that person's tap, which fails scripts run after it.

## Start, check, stop

```bash
node scripts/avalon-verify.ts up            # cold ~20 s with the seed, warm (reuse) ~5 s
node scripts/avalon-verify.ts doctor        # ours, on this commit, healthy? Lists each problem.
node scripts/avalon-verify.ts down          # stops exactly what up, web and phone started
```

- `up --fresh` wipes the instance first; `up --seed empty` gives a bare company (owner only).
- `--instance <name>` (or `AVALON_VERIFY_INSTANCE`) runs a second instance beside the first; each has
  its own ports, database and browsers.
- `down --wipe` also deletes the instance's state. Always `down` before you end your turn.
- The server runs under `node --watch`: a change under `apps/server/src` restarts it in a few
  seconds and the instance keeps its data. After a commit, `doctor` asks for `down && up`.

## The seeded company

The `lifecycle` seed is Ambermill Studio (invented, `.example` addresses), written through the real
entry points: owner RPCs, invite links, `avalon import`, and one scripted agent turn.

| Who          | `as` name | Access                                                           |
| ------------ | --------- | ---------------------------------------------------------------- |
| Rhea Kapoor  | `owner`   | owner                                                            |
| Meera Iyer   | `meera`   | co-owner                                                         |
| Dev Malhotra | `dev`     | member, leads projects:1, on projects:2                          |
| Zoya Sheikh  | `zoya`    | member on projects:1, Sales in Clients, holds tasks:1 to tasks:3 |
| Arjun Rao    | `arjun`   | member on projects:1, holds tasks:5                              |

Agents `chief` (Chief of staff, the team agent) and `finance` run on the scripted provider. Records
live in Spaces and are named `<kind>:<number>`: `clients:1` to `3`, `projects:1` (open, led by Dev),
`projects:2` (retainer, renews in 9 days) and `projects:3` (done), `tasks:1` to `6` in the first,
`invoices:1` (₹47,200, 12 days late), `quotes:1` and `2`, `milestones:1`, `goals:1`, and docs D-1 to
D-10, D-7 the brief. Dates are relative to today. `people` prints the ids.

## Drive

```bash
kv() { node scripts/avalon-verify.ts "$@"; }
kv as zoya web open engine/tasks           # home | engine/tasks?record=tasks:1 | files?doc=D-4 | chat:chief | /settings/check-ins
kv as zoya web snapshot                    # the front sheet or dialog, else the main area; --full for the page
kv as owner web click --name "Add task"    # exact name first; --role option, --nth 2, --within "<card>"
kv as owner web type --name "What needs doing" "Check the logo files" --enter
kv as zoya web wait "Check the logo files" # or --gone; 20 s by default
kv as owner web screenshot /tmp/proof/new-task.png   # refuses any path under ~/.t3
kv as owner web view --width 390 --touch --dark  # phone width or wide, touch or mouse, light or dark; each stays until changed
kv as dev rpc avalon.engine.page '{"space":"tasks"}'    # orgId is filled in
kv as meera wire <method> '<json>' --watch owner,zoya --find Plan   # what each open page got
kv tool finance space_find '{"kind":"tasks"}'        # one real agent turn, no model
kv tool chief avalon_relay '{"to":"Zoya Sheikh","text":"…"}' --as-turn-of zoya
kv tool chief space_find '{"id":"tasks:1"}' --as-turn-of dev --chat <group chat id>   # the turn in a group chat
kv tool chief people_read '{}' --reply "Checked." --hold 12   # stays working 12 s, to watch the status line
kv mail expire hello@ambermill.example              # its sign-in stops working; --back restores it
kv mail sent                                          # what the fake mailbox sent
kv mail deliver --to hello@ambermill.example --from "Anita <anita@orbitdental.example>" --subject "Re: invoice" --body "Paid today"
kv clock set "mon 09:01"                              # now moves forward to then, company zone
kv clock advance 3d                                   # now moves 3 days forward; nothing restarts
kv db "select id, made_by from avalon_engine_ids limit 5"
kv vendor set '{"tools":[{"name":"refund_payment","description":"Refund a payment.","verdicts":{"sendsMoney":"yes"}}]}'
kv as owner rpc avalon.connections.add "{\"service\":\"custom\",\"label\":\"Ledgerline\",\"url\":\"$(kv vendor url)\",\"auth\":\"none\"}"
kv vendor calls                                        # what the fake vendor's tools were called with
kv mail sent --json                                    # every sent mail with its body
kv push sent --json                                    # each push: whose device, banner, deepLink, landing
kv push tap last --to zoya                             # the phone app's own tap handler: the screens it opens
kv prompt wait "Edited words" --timeout 60             # the agent prompt lines that hold the text
kv device add phone2                                   # the owner's next device via the host's `t3 pair`
kv device add chat1 --scope kin:chat                   # a narrower pairing; then `kv as chat1 rpc …`
kv device add web2 --web                               # another browser of the owner's: `kv as web2 web …`
```

- `vendor` is a connected service's tool server, answered inside the dev server at one invented
  `.example` host (`FakeTools.ts`), beneath the egress guard: every other host still goes through
  the guarded lookup and no redirect is followed. The fakes come only with the rig's own server
  entry (`apps/server/scripts/avalon-verify-server.ts`); the shipped server can't load them.
  Each tool's `verdicts` is what the decision model answers about it (a question left out is
  unsure); `"modelDown": true` makes it fail, so new tools come in not looked
  at yet. A new `set` is the vendor changing its tools: `refreshTools` re-lists them.
  A tool with `"lists": true` answers the file's `rows` of the `kind` it is asked for, 200 a page,
  for a Space kept in step with a service; `"cut": true` breaks the list off and `"status": 503`
  (or 401) takes the vendor down.
- Pushes never leave the machine: the server writes what it would send to APNs or FCM to
  `avalon-push-capture.jsonl`. `push tap` feeds one through `avalonPushPayload.ts`'s
  `avalonNotificationRoute`, the function the phone runs on a tap, so a landing is proven by a push,
  not by opening the link. It doesn't render the phone's screen; that still needs `test-t3-mobile`.
- Task news waits a minute to batch: `kv clock advance 2m` (`flush_news` in `lib.sh`) sends it.
- The scripted agent keeps every prompt it is sent (`up` turns this on); `prompt wait` reads them.

- Each person has their own headless Chrome, signed in the way they would sign in (pairing link
  for the owner, an invite link for others). It stays open between commands, so a page you opened
  is still there for `snapshot` and `click`.
- `view` sizes the person's Chrome window, so a phone-width popup or drawer opened by one command
  is still open for the next. `--touch` restarts that Chrome as a phone's touch screen (no hover,
  so touch-only controls show) and `click` then taps with a finger; `--mouse` goes back. Without a
  `view`, each browser is 1280×900 with a mouse.
- `tool` sends `[kv:<id>]` as the person to the agent's direct chat. The real wake-up starts the
  scripted agent (`scripts/avalon-verify/script-agent.ts`), which calls the tool on `/avalon/mcp` with the
  turn's own credentials, so the gate, levels and posting rules all apply. `"$event"` in the JSON
  becomes the turn's triggering event id; `"$chat"` the chat the turn replies to; `sourceEventId` is added when the tool takes one.
- A check-in's reply (Run now) is `<instance>/verify/checkin-reply.md` when that file exists; the
  scripted agent posts it once and deletes it.
- `clock set|advance|show` move the instance's now forward only (`DevClock.ts`: Avalon's clock and
  T3's scheduled tasks, on a dev server with `AVALON_DEV_CLOCK`); a due slot runs on the next tick.
  T3's orchestration, which Avalon's turns run through, keeps the real clock its worker reads, so a
  turn starts at once after a move. `mail deliver` stamps mail at the moved now.
  Avalon's screens in kv's browsers follow on their next `web` command. `clock age 3d` is the old
  move: it stops the server, moves stored times back and starts it again.
- A browser can't take an invite link once the moved clock is past the invite's week
  (`/api/avalon/invites/accept` answers 400), so bring someone back before moving days.
- `db` opens the database read-only. Write through RPCs or tools, never SQL.

## Lifecycle scripts

`.agents/skills/verify-avalon/scripts/` holds one script per lifecycle step. Each prints one `ok` or
`FAIL` line, exits non-zero on failure, and uses a fresh run token so it can run again on the same
instance.

```bash
.agents/skills/verify-avalon/scripts/run-all.sh          # up --fresh, every script, down; ~50 min
.agents/skills/verify-avalon/scripts/run-all.sh send-card-once private-task-hidden
bash .agents/skills/verify-avalon/scripts/relay-marked.sh   # one, on the running instance
```

| Script                       | Proves                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `assign-member-sees`         | owner's New task sheet gives Zoya a task; it is in her Tasks and her chat, not Arjun's                                                                                                                                                                                                                                                                                                                                                                                      |
| `private-task-hidden`        | a task marked private leaves Tasks, its project's page, search, the agents' answers and its own link for the lead and members, and comes back when opened up; Zoya hides her own from them the same way and shows it again                                                                                                                                                                                                                                                  |
| `member-no-money`            | every Space's page, the project and client pages, the money playbook, search and their agents' answers, alone and in a group, show Dev, Zoya and Arjun no amount, quote or invoice, while the same reads by the owner do                                                                                                                                                                                                                                                    |
| `send-card-once`             | Finance finds the printed invoice's PDF and proposes a mail with it; one Send sends exactly one mail; a second confirm and Zoya's send nothing                                                                                                                                                                                                                                                                                                                              |
| `overdue-invoice-reminder`   | the seeded late invoice waits on the owner alone, on Home and in Money; the reminder is a reply in the invoice's own mail thread and goes once, on his Send                                                                                                                                                                                                                                                                                                                 |
| `checkin-new-agent`          | a new agent gets a check-in from the Settings dialog; Avalon settings are owner-level; Run now wakes it                                                                                                                                                                                                                                                                                                                                                                     |
| `lead-adds-milestone`        | everyone on a project sees its milestones and adds one from its page, lead or not; New task offers each the projects they are on, and the host refuses Zoya the other                                                                                                                                                                                                                                                                                                       |
| `owner-money-forms`          | a goal the owner sets is listed in Plans; an advance pays part of an invoice once and is taken back; members are refused both                                                                                                                                                                                                                                                                                                                                               |
| `private-client-unnamed`     | a client kept to owners answers Zoya's tools, search and pages exactly as one nobody has; a client she sees still takes her call                                                                                                                                                                                                                                                                                                                                            |
| `told-once-quiet-hours`      | a late task is told once, an unchanged one starts no turn, a change is told; in quiet hours a check-in still runs once and a relay reaches Zoya once with one quiet push                                                                                                                                                                                                                                                                                                    |
| `character-and-undo`         | Finance's character changed by chat waits on Rhea's card until her tap, reaches the next turn and is restored from its history the same way; Zoya can't read it; "undo it" puts a moved task back                                                                                                                                                                                                                                                                           |
| `github-delegated-task`      | GitHub connected: an engineering agent's owner turn clones a repo and a delegated task opens a PR in its own worktree; one reply; Chief of staff has no coding tools; Zoya's turn is refused and offered to the owner                                                                                                                                                                                                                                                       |
| `github-protect-branch`      | Connections reads each watched repo's default branch as open, open once a review approves (the owner's review-only rules), or out of the plan's reach; a member is refused; Protect all protects two and names the third; Remove takes off Avalon's ruleset only                                                                                                                                                                                                            |
| `member-attaches-file`       | Zoya attaches a PDF in her chat, Chief of staff takes the turn (its pages as pictures), and she fetches it; Arjun, Dev, Meera and the owner, outside that chat, get not-found by its id or a case-folded one                                                                                                                                                                                                                                                                |
| `member-own-task`            | Zoya asks Chief of staff for two tasks of her own: both are saved at once as hers, arrive on her open Tasks page, and she ticks one; Arjun sees neither                                                                                                                                                                                                                                                                                                                     |
| `member-messages-teammate`   | Zoya messages Arjun: one chat from either side; owner, Meera and Dev get not-found; the picker and the chat say only the two of them read it; outside his hours her message rings him while Avalon's line is quiet                                                                                                                                                                                                                                                          |
| `member-refused-client`      | Arjun, with no role in Clients, opens a client's link and is told only who can open it; given a role, the same link opens the client                                                                                                                                                                                                                                                                                                                                        |
| `member-suggests-playbook`   | Zoya's Suggest a change on the Chasing money playbook opens her team-agent chat with a starter line and sends the doc with it                                                                                                                                                                                                                                                                                                                                               |
| `quote-invoice-loop`         | on the web a quote becomes one invoice, is issued, takes two payments and is paid; a second invoice from the quote, money on a draft and more than is owed are refused; Zoya can't open or find it                                                                                                                                                                                                                                                                          |
| `work-change-five-people`    | five people have Tasks open while a task is added, given and taken back: each page shows it come and go or is sent nothing about it, and reads again at most once                                                                                                                                                                                                                                                                                                           |
| `agent-page`                 | Finance's model changes from its page and by chat, the next turn runs on it and one on a switched-off provider is refused; its character is saved and restored; paused and resumed; retired and restored; Zoya gets neither the page nor a change                                                                                                                                                                                                                           |
| `open-questions`             | Finance asks the owner about a task on a card; a default is refused and asking again replaces the first; the owner sees it on Home, Zoya doesn't; its day wakes Finance once and it expires a week on; another ask is withdrawn once                                                                                                                                                                                                                                        |
| `github-events`              | GitHub watched with the owner's login: a teammate's PR gets one signed review, and the owner hears only that it blocks; their "/avalon" on it is answered in the thread by a turn that can run no command; the owner's avalon label on their issue opens a PR that closes it; a stranger's "/avalon" and the agent's own words start nothing; a call made while Avalon is down is handled once after a restart                                                              |
| `hours-two-zones`            | Arjun at 12:00 his time gets the owner's relay now with a ring; Zoya at 20:00 hers gets it now with one quiet alert and nothing again at 10:00; only she sets her quiet hours                                                                                                                                                                                                                                                                                               |
| `relay-marked`               | the owner's relay reads "Sent by Rhea Kapoor" via Chief of staff in Zoya's chat and push; Zoya's answer reads as hers in the owner's; a task's key in either reads as its name; Arjun sees neither                                                                                                                                                                                                                                                                          |
| `asker-is-giver`             | a task Zoya asks the agent to give Arjun reads as asked by her, is told in her name and comes back to her when handed back; "me" is whoever asked, never the agent                                                                                                                                                                                                                                                                                                          |
| `remove-and-bring-back`      | removing Arjun keeps his task his, starts no agent on it and closes the question an agent asked him, telling that agent once; his browser says his access ended and Zoya's chat with him leaves her list; adding "Arjun Rao" again offers to bring him back, and that link, made by an owner, brings back his level, his roles, his chats and his tasks                                                                                                                     |
| `decision-found-again`       | the owner answers Chief of staff's choice card; searching a word from it later finds it as Remembered and opens it in Settings → Memory; Zoya's search, over RPC and on screen, finds nothing                                                                                                                                                                                                                                                                               |
| `teammate-reminder`          | Zoya sets her own reminder and nothing for anyone else; it comes due in her chat, not the owner's, rings her phone, and her Done finishes it                                                                                                                                                                                                                                                                                                                                |
| `away-held`                  | the owner marks Zoya away (Arjun can't); the relay to her lands now with one quiet alert and no "arrives at" line; her I'm back posts nothing again                                                                                                                                                                                                                                                                                                                         |
| `hand-over-all`              | from Zoya's page the owner hands everything she looks after to Arjun in one step and undoes it; given again, his phone hears once; her private task stays out of what Arjun can count or hand over                                                                                                                                                                                                                                                                          |
| `retire-team-agent`          | retiring Chief of staff, the team agent, alone is refused; its page's Retire asks who the team talks to instead, and with Finance picked Zoya's list has Finance; restoring and picking it again puts it back                                                                                                                                                                                                                                                               |
| `money-place-follows`        | Zoya has Invoices open while the owner gives her a role in it, then takes it away: the page follows each way without her navigating                                                                                                                                                                                                                                                                                                                                         |
| `secret-value-nowhere`       | The owner's Finance replaces a key connection's key with `avalon_connection_key`; others' answers get `not_found`; the value is on disk only as that connection's key, with no file, tool answer, push, page frame or log holding it. Zoya (a member) is refused every way to ask, with no card and nothing under `secrets/`                                                                                                                                                |
| `own-key-connection`         | Zoya (member) and Dev (lead) each add a key connection of their own; Chief uses it and asks for its new key on the card only in their own chat, and the call's tap waits on them alone; the owner's agent is refused both, the owner and Meera can't re-key or open it, others' answers get `not_found`; the owner removes Zoya's and Dev his own, each key with it, and a later re-key of the removed one writes nothing; Zoya adds and removes a server that needs no key |
| `outside-mail-relay-card`    | after a stranger's mail, Chief's relay to Zoya waits on Rhea's card showing its words and Zoya's name; her Send delivers it once, marked                                                                                                                                                                                                                                                                                                                                    |
| `outside-mail-tool-marks`    | A stranger's mail asks Chief to write into a closed connected service and share it: the read-only look-up and the Allowed write run as in a clean turn, and the access change waits on Rhea's card in both, which her Confirm runs once                                                                                                                                                                                                                                     |
| `project-people-loop`        | the owner puts Zoya on a project from its page: she is told once, opens it and its tasks arrive; taken off, they leave her open list at once; Arjun never sees them; Zoya can't put herself on a project                                                                                                                                                                                                                                                                    |
| `member-sees-agent-name`     | a task Finance holds in Zoya's project reads "Finance" to her in her list, on the task's page and from her agent, though she can't message Finance                                                                                                                                                                                                                                                                                                                          |
| `teammate-request-routed`    | Zoya asks Chief of staff for something Finance handles: while the owner restricts the pair it reaches no one and the agent is told the owner can lift it; lifted, her words reach Finance at her access, twice, with no card or words in the owner's chat                                                                                                                                                                                                                   |
| `batch-all-or-nothing`       | Finance files two invoices with the second refused: nothing is saved, the answer names which one and what is owed doesn't move; one call drops two tasks                                                                                                                                                                                                                                                                                                                    |
| `late-task-told`             | a member's late task is told once in their own chat, and an agent's late task once to whoever asked for it; another pass repeats neither; a moved due day tells once more                                                                                                                                                                                                                                                                                                   |
| `quiet-teammate-left-be`     | Arjun reads nothing: two reminders of his task reach him, then none, and the owner who gave it to him is told once with what she can do; the date stands; once he reads, the next reminder comes                                                                                                                                                                                                                                                                            |
| `promise-kept`               | a promise to ask Zoya in a minute wakes Chief of staff once to ask her, with no card in the owner's chat; a promise to ask the owner comes back as his card (about a minute of real time)                                                                                                                                                                                                                                                                                   |
| `retry-agent-reply`          | a retried agent reply leaves one original message, and both people see the reply with no give-up line, live and after a reconnect                                                                                                                                                                                                                                                                                                                                           |
| `outside-mail-links-wait`    | a stranger's mail holds a picture and a payment link; Chief repeats both to Rhea after reading it, and her screen loads the picture only on her tap and shows the link's real host beside its words                                                                                                                                                                                                                                                                         |
| `task-discuss`               | a pair on a task talk in their own chat; a third person gives it a chat of its own; unread shows and clears; a coding agent's key posts words and a file and reads them back; Arjun can't read it until the task is his, and Zoya can't after                                                                                                                                                                                                                               |
| `phone-view-holds`           | at 390 px with touch, the view menu on Tasks and the drawer's row menu are each still open in the next command                                                                                                                                                                                                                                                                                                                                                              |
| `role-card-parity`           | owner, co-owner, lead and member see the same schedule, follow-up and reminder cards in a group; only the owner and co-owner get buttons that work                                                                                                                                                                                                                                                                                                                          |
| `viewport-context-fence`     | a task or Space pointed at in a message opens for those who may see it, is refused in a shared chat otherwise, and is masked once private; only the owner gets Undo and Start again                                                                                                                                                                                                                                                                                         |
| `own-mail-asked`             | mail in Zoya's own mailbox wakes no agent until she asks: her morning schedule reads it, and once she says which mail to tell her of, only that one is told, in her chat alone, until she stops it; the owner sees only that a private schedule exists                                                                                                                                                                                                                      |
| `report-pdf-keeps`           | Finance makes a report, then makes it again with a change: two cards, each with its own PDF, the first as it was; a made file can't be put back like a page; Zoya opens neither                                                                                                                                                                                                                                                                                             |
| `mail-becomes-record`        | mail from one sender becomes tasks once the owner turns it on: a real mail makes one with its day read from the text; a forged one and one with no day wait with the reason; another sender's makes nothing, nor does any once paused                                                                                                                                                                                                                                       |
| `character-after-mail`       | a mail telling Finance to rewrite its own character changes nothing until Rhea taps Apply on a card with the new words                                                                                                                                                                                                                                                                                                                                                      |
| `issue-and-payee-after-mail` | a mail asking to issue a draft and change a contact's email waits on one card each; only Rhea's tap does them, once                                                                                                                                                                                                                                                                                                                                                         |
| `schedule-after-mail`        | a standing job that was a mail's idea is saved paused until Rhea's Start on its card; one in her own words starts at once                                                                                                                                                                                                                                                                                                                                                   |
| `my-instructions`            | how Zoya wants to be answered is saved as hers, reaches only her turns and is cleared from the agent's page; after a mail Rhea's own waits for her tap                                                                                                                                                                                                                                                                                                                      |
| `subscriptions-one-card`     | Zoya's agent asks for the company's first day when nobody said it, refuses her mail in a group, reads her old mail adding nothing, and shows one card only she can read; her tap adds what she left ticked, a payment put in by hand isn't there twice, the next receipt adds itself, and Stop ends that                                                                                                                                                                    |

`provider-conformance.sh <provider instance id> <model> [effort]` is the live half of the providers' conformance suite and is not in `run-all.sh`: it spends real model turns. It runs fourteen fixed turns (a plain reply, an Avalon tool, a deferred tool, a choice card, a picture, scanned, text and compressed PDFs, a spreadsheet, the owner's signed shell and the web, then a teammate's same picture and PDF and no shell) and prints a table. Start the instance with `AVALON_VERIFY_REAL_MODELS=1` and the provider's credentials in its environment (without it, `up` puts failing provider CLIs first on the server's `PATH` and drops provider keys); see [Providers for Avalon agents](../../../docs/avalon/providers.md).

A script that sees a known product bug prints a `known` line on stderr instead of passing
silently. Write a new script from `lib.sh`: `kv`, `act`, `added`, `acted`, `refused`, `agent_does`, `record`, `found_by`, `cant_open`, `eventually`, `day`, `now_local`, `fail`, `pass`, `known`, `expect_in`, `expect_not_in`,
`expect_row`, `expect_no_row`, `rows`, `keep` (saves an output into the evidence folder),
`flush_news`, `sent_count`, `card_id`. Assert on what a person sees (snapshot text) or what left the building
(mail), and add a negative check (someone who must not see it). Before trusting a new script,
break the behaviour in the product, watch it fail, and revert.

## Proof standards

- A claim about a screen needs a `snapshot` line or a screenshot path, as that person.
- A claim about hiding needs every place the thing could leak: list, record, count, search, pulse,
  chat. A screen that fails to load hides everything; check it loaded.
- A claim about mail needs `mail sent` before and after; count, thread and `inReplyTo`.
- A claim that something happens once needs the second attempt and its refusal.

## Phone

The phone app is the same server. To look at it on a simulator or device:

1. `vp run mobile:install ios` (or `android`) on the device host installs the dev client.
2. `node scripts/avalon-verify.ts phone metro` starts Metro for this checkout; `down` stops it. It runs
   the Avalon-only app (`EXPO_PUBLIC_AVALON_ONLY=1`); `--full-app` shows Avalon inside the T3 Code shell.
3. `node scripts/avalon-verify.ts phone pair [--android] [--as zoya]` prints a `t3code-dev://` link.
   Open it on the device (see `test-t3-mobile` for the device tools). Without `--as` it pairs the
   owner; with it, the link joins that person through a fresh invite. To switch person, leave
   first (Avalon settings, Sign out or Leave): a phone with full access refuses a join link.

`phone` does not tap the phone for you. Drive it with the device tools from `test-t3-mobile`, and
check the same facts through `as <person> rpc` while you do.

`bash .agents/skills/verify-avalon/scripts/card-gallery.sh <person>` makes every chat card in that
person's chats with real scripted turns, about a minute: a long reply with a list, table, code and
link, a question, a plan, a chart, a visual, a relay, a working line, a reaction, and for the owner
and co-owner a check-in, a money chart, an invoice PDF, a send card and a receipt. It also makes a
turn that couldn't start and one that stopped partway, three pictures in one message, and for the
owner level a profile change, a nudge to Dev, a bank statement and a group with a mention. It is a
gallery to look at, not a pass/fail check; each line says what was made or why Avalon refused it.

## When it goes wrong

- `doctor` first. It names stale processes, a port someone else holds, an old commit, or a wake-up
  stuck for more than five minutes.
- The server log is `.t3/avalon-verify/<instance>/verify/dev.log`; Chrome's are under `verify/chrome/`.
- A person's browser whose page stops answering is restarted on the same profile automatically.
- Never kill by pattern. `down` stops the process trees it recorded at spawn.
