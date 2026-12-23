# Avalon Flow: roadmap

What is still open on the road from today's Avalon Flow to [VISION.md](VISION.md). Finished work is not listed: the [specs](specs/) and the code describe it, and git history has the old wave tables. Ids are kept from those tables.

The code keeps the earlier name "Kin" in its identifiers (commands, file and folder names, environment variables, tool names), and this document writes them as they are.

★ marks a task that touches authority: identity, permissions or who may speak. Whoever merges one reads the authority diff themselves. UI tasks need captures from a real client.

## Owner decisions that still bind

- No level ladder, no shadow week and no promotions. A lead works at L2 from day one in its DM with its owner and in groups the owner owns. Code merges happen in GitHub; privileged operations keep their own human-controlled path. The server's permission gate stays internal, for chats members create later.
- Group floor: the mentioned agent speaks, else the group's lead. No bids and no judge model.
- The chief of staff is also the router.
- Members can create their own leads through a form (name, domain, charter, model). These leads run on the main host, with authority taken from the member who made them and capped at that member's. Self-hosted and outside agents are deferred.
- DMs between two people are private from agents.
- Who pays for a teammate's requests, and for member-created leads, is decided before W5-5.
- The first teammate uses iOS.

## Built, needs live proof

The code is there; nobody has recorded the acceptance passing on the real host and phones.

| Task                                  | Goal                                           | Acceptance                                                                                                                                                                                                        |
| ------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W1-4 Delegation end to end (gate)     | The whole loop works on the host and the phone | From the iPhone: ask Tech lead for a small change; a delegated task starts; the task card updates in place; its end wakes the lead; a PR exists; the lead says when it is approved and green; the owner merges it |
| W5-5 First teammate, live (gate)      | Two real people, two phones, one week          | The teammate joins by invite, shares a group with the owner and two leads, and asks a lead for a change the owner approves. The hostile-member checklist passes from the teammate's device                        |
| W6-2 Dreams and briefs for many leads | A week of dreams and briefs worth reading      | Seven nightly dreams in a row complete on the host. Each lead with something to say sends one morning message; the chief of staff sends one digest across leads                                                   |

**After W5-5: usable daily by the owner and the first teammate.** Measured over one week: both people use Avalon Flow every working day; at least three leads are live, one not engineering; at least one mixed group is active; code merges happen in GitHub; no reminder was missed; nothing on the hostile-member checklist succeeded.

## Open

Only Chats and Files are built in. Everything else, tasks included, belongs in Spaces a company defines and creates. Spaces are being rebuilt from the ground up: governance and verification, building blocks, and the AI that builds them. (Owner, 22 Dec 2026)

| Task                                       | Goal                                        | Acceptance                                                                                                                                                           | Where it stands                                                                                                                                                       |
| ------------------------------------------ | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W5-6 ★ Member-created leads                | A member creates their own lead             | A member creates a lead through the form (name, domain, charter, model) on the main host. Its authority is capped at the creating member's, never the group's (test) | A teammate whom an owner gave **Manages agents** can create a company agent, which the company's owner owns. No agent belongs to a teammate or is capped at theirs.   |
| W6-3 Chief of staff as router              | "Tell whoever handles this" works           | The chief of staff hands a message to the right lead word for word, keeping author and provenance. One agenda across leads flags two leads planning the same thing   | The hand-off works (`kin_hand_off`). Nothing flags two leads planning the same thing.                                                                                 |
| W7-2 Guests and group cards                | Suggest-only guests; polls and decisions    | See below                                                                                                                                                            | The guest role, the `suggested` status and the card types exist in the contracts; a guest can't write and no poll can be made.                                        |
| W7-3 What Avalon Flow knows about me       | Members can read, dispute and opt out       | A member sees what Avalon Flow remembers about them, disputes an item, and turns off being chased                                                                    | Only owners and co-owners can read what is remembered.                                                                                                                |
| W7-6 Cleanup                               | Less to carry                               | Avalon Flow tests green; the docs describe the product that exists                                                                                                   | Ongoing.                                                                                                                                                              |
| W8-1 ★ A second organization and its walls | Two companies on one host, nothing crossing | A second org with its own memory repo, leads, budget and keys; a test per store proves no read or write crosses                                                      | Every row carries its organization, and one organization is ever made. Memory now lives in the host's database, so "memory repo" means the organization's own memory. |
| W8-2 Organization switcher                 | One app, several companies                  | A switcher on the Avalon Flow list; **Home** gathers every org , each item labelled                                                                                  | Not started.                                                                                                                                                          |
| W8-3 ★ Organization policy and roles       | Approvers by role, locked settings          | "Merges in this repo need a tech admin" holds; a locked setting can't be changed by a member or an agent                                                             | Not started.                                                                                                                                                          |
| W8-4 ★ External members and partners       | The consultant case                         | A partner manages setup without reading content. Outside agents stay deferred (owner decision)                                                                       | Not started.                                                                                                                                                          |

W7-2 is done when:

- a guest's message is not visible to agents (`kin_chat_read`) or members until the owner sends it, and a fourth waiting suggestion fails `limit`;
- two members voting in one poll see one shared tally in both streams, and a run closing on an objection posts one decision card awaiting the owner.

## Deferred or retired

- W1-2, phone approvals: retired. Saved cards are read-only ([compatibility](specs/approvals.md)).
- W4-3, workspace projects (a documents repo per non-engineering lead), W7-1, delegations and the low-risk merge gate, W7-4, first outside action, and W7-5, next of kin: deferred. Any of them needs its own person-controlled, scoped authority; code merges remain in GitHub.

## Done

Avalon Flow is done when all of these hold for four straight weeks:

- The owner and at least two teammates use it every working day, from phones, with desktop as a second screen.
- At least four leads are live in at least three domains, each producing output the owner used that month.
- The list holds all four kinds of chat, and at least one group mixes people and several agents on different models, with agent talk folded.
- `kin_operations` records governed actions cleanly, and the hostile-member checklist passes on the current build.
- No reminder was missed. With three leads active, W0-2's latency targets still hold.
- A second organization runs on the same app and the walls suite is green.

W0-2's targets, on the host: p50 first visible state < 1 s, first token < 8 s cold and < 4 s warm.

## Waiting on the owner

- **GitHub on the host:** the owner connects his GitHub from the phone (Settings → Connections → GitHub). Needed for W1-4.
- **One paid eval run,** now with group cases.
- **Teammate cost:** decided before W5-5.
