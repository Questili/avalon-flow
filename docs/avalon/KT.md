# Avalon Flow: handover brief

Read this first if you're joining Avalon Flow, whether you're a person or an agent. It tells you what exists, where it lives and how to run it. The specs hold the detail.

## What Avalon Flow is

Read [VISION.md](VISION.md) first. It's short, and it overrides any summary that treats Avalon Flow as a single-owner assistant.

In one line: Avalon Flow is a messaging app, built on [T3 Code](https://github.com/pingdotgg/t3code), from which the owner runs a company on his phone. AI leads (one per domain: engineering, growth, finance and so on) and people talk in DMs and groups. Leads decide, remember and follow up. The actual work runs in ordinary T3 threads ("workers"). The owner level (the owner and his co-owners) controls privileged actions directly through each operation's own gate, without phone-signed approvals; who may do what is in [RULES.md](RULES.md).

[DESIGN.md](DESIGN.md) is the full design, [PLAN.md](PLAN.md) the roadmap, and [specs/](specs/) describe each area as built.

## Where the code lives

All Avalon Flow work is on branch `main` of `Questili/avalon-flow`, a public fork. `upstream/main` is T3 Code's branch. [AVALON.md](../../AVALON.md) has the branch, sync and branding rules.

| Where                                     | What                                                                                                                                                                                                               |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/server/src/avalon/spaceEngine/`     | SpaceEngine: YAML-defined Spaces (tasks, clients, projects, deals, money, custom), typed formula tree, SQL & in-memory readers, isolated checker, starters, feeds, prints, transfer, live streams, triggers, waits |
| `apps/server/src/avalon/work/`            | Company profile and details, country/currency, exchange rates by day, playbooks and offerings, statements, export bundles, task discussion, `teamView` visibility guards, and lead Work/Money helpers              |
| `apps/server/src/avalon/docs/`            | Versioned docs, sections, embeds, access rules and agent doc drafts                                                                                                                                                |
| `apps/server/src/avalon/bills/`           | Bill scanning, sender rules and payment ingestion                                                                                                                                                                  |
| `apps/server/src/avalon/arrivals/`        | Inbound mail ledger, mail rules and arrival feed                                                                                                                                                                   |
| `apps/server/src/avalon/access/`          | Scopes (`AvalonScopes`) and cross-record sight rules                                                                                                                                                               |
| `apps/server/src/avalon/pulse/`           | The pulse: what is open, late or quiet, read at tick time and told once (`avalon_pulse_told`); check-ins and the morning brief                                                                                     |
| `apps/server/src/avalon/open/`            | Everything open for one person, built at read time from the sources' own reads                                                                                                                                     |
| `apps/server/src/avalon/chat/`            | Chats, messages, members, identity, the live hub, task cards, chat RPCs                                                                                                                                            |
| `apps/server/src/avalon/floor/`           | Who may speak: `FloorManager` (pure rules) and `AvalonFloor` (runs and grants in SQLite)                                                                                                                           |
| `apps/server/src/avalon/lead/`            | Agent turns: the event queue, wake-up runner, instructions, sessions per provider, budget, stop switch, workers                                                                                                    |
| `apps/server/src/avalon/reply/`           | The reply bridge (lead text → chat messages) and presence ("thinking", "working")                                                                                                                                  |
| `apps/server/src/avalon/people/`          | People, roles and who may do what (`AvalonAccess`), profiles, a leaver's hand-over                                                                                                                                 |
| `apps/server/src/avalon/questions/`       | An agent's open questions to a person                                                                                                                                                                              |
| `apps/server/src/avalon/sales/`           | The sales seat: its instructions, pipeline reads and policies                                                                                                                                                      |
| `apps/server/src/avalon/connections/`     | Mail, Google and GitHub sign-ins, inbound mail, the outbound guard                                                                                                                                                 |
| `apps/server/src/avalon/gendocs/`         | Documents an agent makes: quotes, invoices, receipts and their numbering                                                                                                                                           |
| `apps/server/src/avalon/memory/`          | Memory reads, scoped writes, change cards and legacy import                                                                                                                                                        |
| `apps/server/src/avalon/dreaming/`        | The nightly dream                                                                                                                                                                                                  |
| `apps/server/src/avalon/triggers/`        | Time triggers, deferrals, routines, watchdogs, pings, GitHub readers, the trigger inbox                                                                                                                            |
| `apps/server/src/avalon/scheduled/`       | Scheduled tasks, runs and trigger controls                                                                                                                                                                         |
| `apps/server/src/avalon/bell/`            | Per-person notification bell feed                                                                                                                                                                                  |
| `apps/server/src/avalon/levels/`          | Gated reads and lowering of stored agent levels and chat caps                                                                                                                                                      |
| `apps/server/src/avalon/github/`          | The owner's GitHub watch, its triggers, signed replies and `avalon_github_*` tools                                                                                                                                 |
| `apps/server/src/avalon/widgets/`         | Chat cards: tasks, choices, charts, reminders and their actions                                                                                                                                                    |
| `apps/server/src/avalon/tasksKey/, you/`  | Keys for a person's own coding agent, and what that agent is told                                                                                                                                                  |
| `apps/server/src/avalon/auth/`            | Avalon Flow's hooks into T3's sign-in and sessions                                                                                                                                                                 |
| `apps/server/src/avalon/push/`            | Avalon Flow's own APNs sender                                                                                                                                                                                      |
| `apps/server/src/avalon/cli/`             | The `avalon` commands on the host (`lead`, `people`, `chats`, `pulse`, `blocks`)                                                                                                                                   |
| `apps/server/src/avalon/persistence/`     | Avalon Flow's migration track (`avalon_sql_migrations`, K001 onward)                                                                                                                                               |
| `apps/server/src/avalon/mcp/`             | The `/avalon/mcp` endpoint that only registered agent threads get                                                                                                                                                  |
| `apps/server/src/avalon/featureMap/`      | Every feature, where it is on web and phone, for which roles, and its proof                                                                                                                                        |
| `apps/server/src/avalon/fence/`           | The agent fence (`AgentFence`): runs agent processes in a separate runner (Linux) or sandbox (macOS). Off unless the host sets `AVALON_AGENT_FENCE=on`; [what runs in it](../../ops/avalon/host/README.md)         |
| `apps/server/src/avalon/operations/`      | Every action as one audited operation with its risk mark (`registry.ts`); held actions settle here                                                                                                                 |
| `apps/server/src/avalon/agentReasons/`    | Why something happened or didn't: a turn's writes, held items, trigger and push decisions                                                                                                                          |
| `packages/contracts/src/avalon*.ts`       | Schemas shared by server and clients                                                                                                                                                                               |
| `packages/client-runtime/src/avalon/`     | Client logic and words shared by web and mobile                                                                                                                                                                    |
| `apps/mobile/src/features/chats/`         | The mobile app's Avalon Flow screens                                                                                                                                                                               |
| `apps/web/src/avalon/`                    | The web and desktop Avalon Flow screens                                                                                                                                                                            |
| `ops/avalon/host/`                        | Host install, update, backup and restore                                                                                                                                                                           |
| `evals/mcp-tool-use/cases/avalon*.ndjson` | Avalon Flow's agent evals and their gate (`evals/README.md`)                                                                                                                                                       |

Avalon Flow code lives in its own files. Upstream files get a hook of a line or two at most, so upstream merges stay easy.

## How a message flows

1. **Chat.** A client calls `avalon.messages.send`. `AvalonChatService` checks membership, stores the message with the next sequence number, and calls `AvalonFloor.open`, which opens a floor run and grants a turn. In a direct chat that is the lead; in a group it is the mentioned agent, and with no mention it is the chat's lead, unless the chat's default answerer is off. After commit, `AvalonChatHub` publishes the message to every member's stream.
2. **Queue.** `ChatWake` turns the message into a `chat.message` event in `AvalonEventQueue` (`avalon_events`) and shows the lead's working line ("Catching up", or "Finishing something else" when it has to wait: a lead answers four people at once, one turn per chat) at once. Triggers and finished tasks become events the same way. Code sets each event's priority; an owner message is P0.
3. **Wake-up.** `WakeupRunner` waits briefly for a burst to finish, then claims a batch of events for one lead and one chat. It checks the stop switch and budget, loads a scoped memory snapshot, builds the prompt (`LeadPrompt`) and runs the lead as a T3 thread. A message that arrives during a wake-up is steered into it.
4. **Lead.** The lead acts through Avalon Flow's MCP tools: memory, deferrals, cards, Spaces (`space_*`) and Docs. In a turn only the owner reads that has read nothing from outside, it also gets a shell (with the owner's GitHub login) and T3's `delegate_task`. It speaks through one `avalon_send` a turn; text outside a tool reaches no one.
5. **Reply bridge.** `AvalonReplyBridge` posts what the lead sends through `LevelGate`, so membership, the floor and permissions apply.
6. **Clients.** Members' streams deliver the reply, and `AvalonPushSender` pushes it to phones that aren't showing the chat.

The [lead spec](specs/lead.md) covers queue, wake-up and replies in full. The [chat spec](specs/chat.md) covers chats, streams and the floor.

## Spaces (`spaceEngine/`)

Spaces replace fixed business tables with company-defined software run by one domain-agnostic engine in `apps/server/src/avalon/spaceEngine/`: no line of the engine knows what an invoice, a client or a task is.

- **One typed tree, two readers.** YAML definitions compile into a single typed formula tree (`lang.ts`). Production reads run SQL generated from that tree (`sql.ts`) over per-kind `STRICT` tables named by integer id; the pre-publish checker evaluates the same tree in memory (`engine.ts`) and verifies SQL parity on reached states before publish. Currencies are static types that never add across currencies, and totals are always computed on read, never stored.
- **Pre-publish checker (`checker/`).** Runs in an isolated worker process (`checker/process.ts`); exploration uses deterministic situation limits, with worker time and memory safeguards. It checks types and currencies, owner examples, page usability (`checker/ease.ts`), role non-interference (`checker/roleProof.ts`), bounded small-world exploration, mutation checks against planted mistakes, and SQL parity. An `unfinished` verdict cannot publish.
- **Starters (`starters/`).** Ready-made YAML Spaces (`tasks`, `clients`, `projects`, `deals`, `invoices`, `spending`, `bank`, `plans`, `overview`) ship with precomputed check passes (`starters/passes.json`, regenerated with `node apps/server/src/avalon/spaceEngine/starters/makePasses.ts` after changing search files or starters). Unopened dependencies go live `asleep` so cross-Space rules stay enforced without surfacing unused tabs.
- **Lifecycle and boundaries.** Everything a Space does runs with a person's rights (agents inherit the caller's ceiling; automations act as the owner who enabled them). `build/` handles drafts, owner-only publish/restore cards and starter upgrades; `feeds/` handles mail and bank-statement ingestion (including private per-person mailbox feeds invisible to owners); `prints/` renders PDFs bound to the company's historical details as of the numbering change; `transfer/` runs CSV imports through normal `decide` mutation rules and CSV exports through viewer-scoped reads and field permissions; `views/`, `live/`, `triggers/` and `waits/` supply host-computed pages, live subscriptions, automations and reminders.

See the [Spaces spec](specs/spaces.md) for the full design and checker contract.

## Memory

Avalon Flow stores memory as Markdown. SQLite tracks each organization's scopes, paths and versions; the host's blob store holds the text. `MemoryWriter` checks the source of each change, scans for secrets and saves through `ScopedMemoryStore`. A lead's L0 edits stay in its own shadow scope. See [the scoped writer](specs/lead.md#the-memory-interface-and-scoped-writer-design-4).

## Dreams

Once a night per organization, `DreamRunner` collects the day's originals (journal, chat messages, finished tasks, GitHub events) and runs an isolated lead session in dream mode on a scratch checkout. It merges duplicates, supersedes stale items and lists contradictions, which a second turn on the same model turns into a resolution or a question for the owner. Code checks every change (schema, sources, no deletions, secret scan) before the writer stages the result in a temporary dream scope and applies it to company memory. There is no GitHub pull request. It does not land when memory changed under any file it touched since it started; that night fails and its material is offered again. A night's material counts as dreamed in the transaction that lands it, or when the night passed its checks and changed nothing, so the next night starts where that night ended. See the [triggers spec, "Dreaming pipeline"](specs/triggers.md#dreaming-pipeline-one-per-org-per-night).

## Triggers

Everything that wakes a lead without a chat message goes through one inbox (`avalon_trigger_inbox`) into the event queue. Time triggers (deferrals, morning and evening routines, watchdogs that chase stale items) run on T3's scheduler in the owner's time zone. GitHub activity comes from the owner's watch, which polls his watched repos with his own login and wakes a lead on an `/avalon` call or a review request. A deferral is a memory item with a due time and an `on_due` of remind, start, ask or chase; the lead creates one with `avalon_defer`. See the [triggers spec](specs/triggers.md).

## Authority and audit

Authority never passes through a model. Phone-signed approvals are retired; the old RPC names
remain for [compatibility](specs/approvals.md). A person still uses the control for each protected
operation. Avalon Flow never merges code: a lead can say a PR is ready, and the owner merges it in GitHub.
The [level read and lowering gate](specs/lead.md#permissions-design-10) remains. Governed actions are recorded in `avalon_operations`.

## Running Avalon Flow locally

Set up the repo as upstream's [development runbook](../operations/00_development.md) describes (`vp i`). For checks that include the standalone agent runner or UI properties, install their pinned packages too. Neither is part of the workspace. The UI package supplies types; the [UI walk](../../verification/avalon/ui/README.md) uses a separate executable.

```sh
npm ci --prefix ops/avalon/agent --ignore-scripts --no-audit --no-fund
npm ci --prefix verification/avalon/ui --ignore-scripts --no-audit --no-fund
```

Then:

1. Start the dev server with Avalon Flow on:

   ```sh
   AVALON_ENABLED=true T3CODE_DEV_SEED=0 vp run dev
   ```

   Neither development nor installed hosts need a memory repository. If upgrading a host that used one, read [Memory storage and upgrades](../../ops/avalon/host/README.md#memory-storage-and-upgrades) first.

2. Fake mail accounts that answer in process, so mail can be tested with no vendor, come only with the avalon-verify rig (`AVALON_VERIFY_FAKE_MAIL=google:a@x.example,microsoft:b@x.example`, read by its own server entry `apps/server/scripts/avalon-verify-server.ts`); the server itself has no switch for them.

3. Pair a browser, then create a lead from another shell. Point `--base-dir` at the dev server's home (in a worktree, its `.t3`):

   ```sh
   AVALON_ENABLED=true node apps/server/src/bin.ts avalon lead create --base-dir .t3 \
     --person kin-default-owner --name "Tech lead" \
     --model claudeAgent:<model>
   ```

   Leads run on the four first-class harnesses: Claude Code, Codex, Antigravity and OpenCode. A dev server also allows the dev-only ACP agent (see [docs/avalon/providers.md](providers.md)).

Real lead turns cost money. Use an inexpensive model on a supported provider while developing.

To verify without a model, `node scripts/avalon-verify.ts up` starts an isolated, seeded Avalon Flow whose leads run on a scripted no-model agent (allowed only on a dev server); `.agents/skills/verify-avalon/SKILL.md` covers it and its lifecycle scripts.
Every Avalon Flow route, pane, phone screen and agent tool belongs to a feature in `apps/server/src/avalon/featureMap/feature-map.yaml`; `featureMap.test.ts` fails when one is unlisted, a proof file is missing, or a path breaks the depth rule without a reason, and `node apps/server/scripts/avalon-feature-map.ts <out.md>` renders it.

## The Avalon Flow host

Avalon Flow runs from a source build on an always-on Linux machine, as a dedicated `avalon` user. [ops/avalon/host/README.md](../../ops/avalon/host/README.md) covers install, updates, creating the first lead, backups and reading reply latency.

## Shipping work

- Pick a task from [PLAN.md](PLAN.md). Branch from `main` and open the PR against the fork, never upstream: `gh pr create --repo Questili/avalon-flow --base main`.
- Run `vp run check:changed <remote>/main` and the task's own tests before pushing. Don't run repo-wide checks.
- Conventional Commits (`feat(avalon): …`). PR body: **Why**, **How**, **Tests**.
- If a spec turns out to be wrong, fix it in the same PR.
- Never give an agent a way to approve, merge or change permissions. If a task seems to need one, stop and say so.
- The repo is public. Organization data, memory, tokens and keys never go in it.

## Words we use

| Word             | Meaning                                                                                                                                                          |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lead             | The code name for an agent that talks in chats, decides and keeps memory. People and agents only ever read "agent".                                              |
| Worker           | A T3 thread a lead starts for one piece of work, in its own worktree.                                                                                            |
| Wake-up          | One run of a lead over a batch of events for one chat.                                                                                                           |
| Owner            | The person whose machine, subscriptions and repos Avalon Flow uses. Protected actions check the operation's own gate.                                            |
| Historical grant | A record from the retired phone approval flow, not authority for a current action.                                                                               |
| Floor manager    | Plain code that decides which agent may speak in a chat. There is no judge model.                                                                                |
| Deferral         | "Let's do this Friday": a memory item with a due time and what to do then.                                                                                       |
| Dream            | The nightly job (`DreamRunner`) that tidies memory and lands it the way a wake-up's writes land. The morning brief is a routine of its own (`lead/routines.ts`). |
| L0–L3            | The server's internal permission gate per lead and chat. Never shown to the owner.                                                                               |

## Who to ask

Nishchay Chandra ([GLDRoger](https://github.com/GLDRoger)) owns the design and approves security-sensitive work. Ask about a task on its PR, and about the design in a PR that edits DESIGN.md, so the answer ends up written down.
