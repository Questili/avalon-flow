# Setting agents' characters from the host

Each Avalon Flow agent has a character: a private company doc it owns (owner level only) that says how it
sounds. Avalon Flow writes a default for the five standard agents (Chief of staff, Finance, Tech lead,
Growth, Social) and a starter for any other, the first time the server starts or the agent is
made. The owner changes one in the agent's chat; this command sets one from a Markdown file on the
host instead, for example to bring characters written elsewhere.

```bash
avalon lead character                                   # list each agent, its id and its doc
avalon lead character --agent <agent-id> --file finance.md
avalon lead character --from-dir ~/characters           # every live agent with a matching file
```

- `--from-dir` matches `<domain>.md` first (`chief-of-staff.md`, `finance.md`, `engineering.md`,
  `growth.md`, `social.md`), then the agent's name as a slug (`tech-lead.md`).
- Each set is a new version of the doc, so the doc's history (**History** on the agent's page)
  brings the old one back. Setting the same text again changes nothing.
- The running server picks the change up on the agent's next turn.

A character file is Markdown. Avalon Flow reads three parts of it:

- a `To colleagues:` line, which every other agent sees as this one's one-line description;
- the prose, which is the agent's voice on every turn;
- an optional `## Examples` section, carried only in the owner's own chats, since examples may hold
  figures.

On an installed host, `avalon` in an avalon shell is that CLI with Avalon Flow on, against avalon's own data (see
the [host guide](../../ops/avalon/host/README.md)). Copy the files somewhere avalon can read, then:

```bash
sudo -iu avalon avalon lead character --from-dir /home/avalon/characters
```
