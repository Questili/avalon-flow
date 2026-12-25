# Avalon Flow UI fuzzing with Bombadil

[Bombadil](https://github.com/antithesishq/bombadil) taps around Avalon Flow's web client at random, as
each role, and checks properties on every screen it reaches. It runs against a fresh, isolated Avalon Flow
with an invented company; no model is called and nothing leaves the machine.

## Run

```sh
node verification/avalon/ui/run.ts --out ~/avalon-ui-fuzz-out                       # desktop (1280x800), every role
node verification/avalon/ui/run.ts --out ~/avalon-ui-fuzz-mobile --viewport mobile  # phone (390x844), every role
node verification/avalon/ui/run.ts --out <dir> --roles member,lead --time 90s --headed
```

Use `--strict` to exit with code 2 after writing the summaries if any trace records a violation.
By default, completed walks report violations without failing. Missing traces, empty walks and
runner errors fail in either mode.

It uses `BOMBADIL`, `~/.cache/avalon-bombadil/bombadil` if present, or `bombadil` on `PATH` (macOS arm64:
[release](https://github.com/antithesishq/bombadil/releases) asset `bombadil-aarch64-darwin`; check
its sha256 against the digest GitHub shows for the asset). Bombadil drives its own headless Chrome.

The runner wipes and uses `<worktree>/.t3/avalon-ui-fuzz` (gitignored) and starts the verification
server there. It pairs the owner, invites teammates, grants roles in the starter Spaces and runs
the commands in `seed.jsonl` through `avalon.engine.act`. Each role walks a fresh copy of the
seeded company so its taps can't change what the next one sees. It writes `summary.json` and
stops the server it started. It refuses an `--out` under `~/.t3`.

The server uses the scripted verification provider and stubs real provider CLIs.
The runner fails if any turn produced a token.

For each role, `<out>/<role>/trace` holds Bombadil's trace and screenshots:

- `bombadil browser inspect <out>/<role>/trace` opens a timeline viewer.
- `node verification/avalon/ui/explain.ts <out>/<role>` prints the taps before each violation.

## The company

Rhea Kapoor (owner), Arjun Mehta (co-owner), Dev Iyer (member who leads the Lumen Grove project),
Zoya Sheikh (tasks and projects), Kabir Rao (also sales and bookkeeping) and Neha Shah
(also bookkeeping), plus two agents, **Chief of staff** (`chief-of-staff`, set as team agent) and
**Finance** (`finance`). Three clients, three projects, milestones, tasks held by different people,
a private overdue invoice of ₹7,31,941, four quotes, two contacts and two
owner-private tasks titled `CANARY-PRIVATE-…`, an owner direct chat with Chief of staff containing
a collapsible morning Brief card, a pending Send/Confirm card and pending Question card (for
`AvalonApprovalDock` `"1 of 2"` stepping and `Needs you`), a local-CSP inline HTML visual, and an
owner-private chat canary (`CANARY-PRIVATE-CHAT-SECRET`), plus a shared group chat and member
direct chats. Leaks are detected by these strings.

## Properties

| Property                                                                                      | Meaning                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `privacyMoney`                                                                                | Members see only amounts their Space roles allow. Dev can see the Lumen Grove quote. Even bookkeepers cannot see the private Orbit invoice or the private Harbourline quote. |
| `privacyOwnerPrivate`                                                                         | Lead and members never see an owner-private `CANARY-PRIVATE` title or `CANARY-PRIVATE-CHAT-SECRET` owner chat text.                                                          |
| `privacyContact`                                                                              | A member without the Clients place never sees the contact's email or phone.                                                                                                  |
| `noCouldntLoad`, `noGoneRecord`, `noSomethingWrong`, `noNotAvailable`                         | No screen reached by tapping what the app offered says it couldn't load, the thing is gone, something went wrong, or it is not available.                                    |
| `enabledNeverRefused`                                                                         | A tapped control never brings up a refusal ("You can't do that here", "Only the owner … can") that wasn't on screen before it.                                               |
| `noConnectionBlame`                                                                           | Nothing says to check the connection or that Avalon Flow isn't answering: the server is up, so a refusal or an empty result never reads as one.                              |
| `noBlankScreen`, `spinnersEnd`                                                                | The main area is never blank for more than 6 s; a spinner ends within 10 s.                                                                                                  |
| `countMatchesList`                                                                            | Tapping something labelled "N open/dates/clients…" shows a new list of N items.                                                                                              |
| `noDeadControls`                                                                              | A tapped button or link changes the screen, opens a sheet, or shows a message within 3 s.                                                                                    |
| `noRecordInRecord`, `noSheetOnSheet`                                                          | Nothing deeper than dock tab → list → record → sheet: one record open at a time, one sheet at a time. Confirmation prompts and toasts don't count.                           |
| `noBrokenValues`, `noATeammate`, `noInternalWords`, `noRawIds`                                | No `undefined`/`NaN`/`[object Object]`/`null`, no "A teammate", no internal words (widget, wake, deferral, L2, "lead agent", pulse, floor), no raw ids.                      |
| `backClosesWhatOpened`                                                                        | Opening something and pressing Back returns to where you were.                                                                                                               |
| `noDuplicateChatBubbles`                                                                      | Identical non-trivial message text from the same author/timestamp never renders twice consecutively in a chat feed.                                                          |
| `noApprovalDockCrash`                                                                         | Expanding or stepping through `AvalonApprovalDock` or toggling `Read brief`/`Collapse` never triggers a blank screen, error notice, or stacked sheet.                        |
| `inlineVisualSandboxed`                                                                       | Every rendered visual iframe carries `sandbox`, never combines `allow-same-origin` + `allow-scripts`, and never loads an external `src`.                                     |
| `noUncaughtExceptions`, `noUnhandledPromiseRejections`, `noConsoleErrors`, `noHttpErrorCodes` | Bombadil's defaults: the console stays clean and no request fails.                                                                                                           |

Each property reports its first failure per run, so the kinds are split to keep one leak from
hiding another.

## Excluded

The walk only taps, scrolls and presses Back. It never types, so nothing is sent to an agent. The
taps come from `spec.ts`'s own generator, which lists visible, enabled controls by their visible
name and leaves out destructive or outward actions (`Send`, `Confirm`, `Decline`, `Retire`,
`Delete`, `Clear chat`, `Dismiss`, `Revoke`, `Sign out`, `Save HTML`, `Pause`, etc.) and empty-chat
suggestion chips so seeded chats, briefs, visuals, and approval dock cards stay intact across the
walk. Outside `/avalon` the walk only presses Back and no property is checked.
