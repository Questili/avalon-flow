# Avalon Flow: retired phone-signed approvals

Avalon Flow no longer issues phone approval keys, creates pending actions, or runs signed grants. Code merges still happen in GitHub, not through Avalon Flow. Confirmations
for money, mail, roles, access and connections still use their existing human-controlled paths.

## Compatibility

The old phone-signed approval requests and web settings route are no longer available.
`avalon.levels.raise` still refuses. The existing reads and lowering of levels keep their gates.

Tapping a saved approval notification on a current phone opens the named company's Chats after the usual link checks. Approval topics settle without reading
the old action tables.

The approval tables stay during the compatibility window. A later migration can remove them only
after the host's minimum phone app is raised past the first build without approvals; web and the
desktop app always match the host. Device sign-in and its proof keys are separate and stay; see [Avalon Flow's sign-in rules](../auth.md).

## 10. GitHub: the bot app, the owner's review, rulesets

Avalon Flow watches GitHub with the owner's login, connected from the phone at Settings → Connections → GitHub (`gh auth login` by device code, then `gh auth setup-git`, as the server's OS user). Owner-only turns that have read no outside text get a shell; `avalon_github_review`, `avalon_github_watch` and `avalon_github_link` show only while that login is connected; the watch polls the owner's repos and wakes the lead on an `/avalon` comment (triggers spec). Signing out stops all of it.

Agents write as Avalon Flow's GitHub App when Settings holds one (`appStore.ts`), made there or adopted once from the host's `AVALON_GITHUB_APP_ID`; a Disconnect marks that id taken so a restart doesn't adopt it again (`AvalonGitHubApp.ts`). The server keeps the key and mints one-hour installation tokens without administration, secrets, members, hooks or organization permissions, so a token can't change who has access; it writes them, with the bot's identity, to files the agent shell's `gh`, `git` and credential helper read (`ghSign.ts`). Repos without an installation fall through to the owner's login. `avalon-as-owner <command>` runs one command as the owner, and the server records each run (agent, repo, command with secrets stripped) for Connections. Avalon Flow's own posts (reviews and reactions) use the App where installed and the owner otherwise.

Avalon Flow never merges code or approves. The shell's `gh` refuses merging, approving and settings changes under either identity; under the owner that refusal is the only wall, since the shell runs as the server's OS user. Branch protection is whatever the owner sets on GitHub. The watch checks whether Avalon Flow's App could change a watched repo's default branch, and the owner can have it add one ruleset that stops that (`branchGuard.ts`). Comments and PR bodies carry the agent's signature line.

The App's webhook exists only as a reason to look sooner: Avalon Flow points it at its public address with a secret it makes and keeps beside the App's key, verifies each delivery's signature before reading it, and queues a look at the one thread it names (`appHook.ts`, `hookHttp.ts`). A delivery carries no authority and none of its text is kept or shown; the look reads GitHub as the poll does and claims the same keys, so a lost, late or repeated delivery changes nothing the poll wouldn't. Setting the hook needs no new permission. The owner's merge token, `RequestAction` handlers, `scripts/avalon-github-app.ts` and `scripts/avalon-rulesets.ts` stay removed.

## Audit

`avalon_operations` is the log of governed actions through
[Operations.ts](../../../apps/server/src/avalon/operations/Operations.ts): what was sent or changed,
who tapped, when, to whom and with what result, including what was held, refused or failed. It is the
company's proof, so those rows are kept for good. Only mailbox and calendar reads through Avalon Flow's
own tools, that nobody was asked to allow, are deleted, after 90 days (`pruneOldOperations`), whether
they worked, failed or were refused.

So customers' addresses stay too. A sent mail's row holds its recipients; its subject and words are on
its `avalon_connection_asks` row, which is also kept. A mail refused before it became a card has no such
row: the log holds it as the agent wrote it, cut at 8 KB, and after 90 days the daily clean takes the
words out and keeps to whom and about what.

A mail that may have gone keeps its words. When a send got no clear answer, or a restart cut it off,
its row says `error`, and the clean takes nothing out of it. Only `refused` proves nothing was sent.

A mail that got a card but never went (cancelled, replaced, failed, or its card never answered) keeps its whole
text on its `avalon_connection_asks` row, with no time limit. Clearing chats in the app leaves it there.

No button or setting deletes these rows, and clearing chats, disconnecting a mailbox or removing a
person leaves them. They go with the whole database, when the host is wiped.
[`wipe-company.sh`](../../../ops/avalon/host/wipe-company.sh) deletes the data folder, which holds the
database and any copy a restore moved aside, and the copies `update.sh` and the clear-all made in their
usual folders. It is plain deletion; destroying the server and its disks is what erases them.

It doesn't delete the nightly backups, on their own disk or another server, the continuous copy in a
storage bucket, update copies kept in a custom folder, or the provider's snapshots. Avalon Flow no
longer ages those out once the host has stopped, so each holds the log until somebody deletes it: the
script prints them as a checklist, and [the runbook](../../operations/avalon-client-hosts.md) has the
steps.

The per-company `avalon_audit` hash chain and its `avalon.audit.*` reads were removed; the table stays
only in historical migrations.
