# Avalon Flow: the end goal

Set by the owner on 10 Nov 2026; Spaces added by the owner on 22 Dec 2026; first line changed by the owner on 1 Jan 2027; the line on approvals changed by the owner on 2 Jan 2027. Read this before planning, appraising, or cutting scope. It overrides any summary, plan, or review that reads Avalon Flow as only a single-owner assistant. Any change to it needs the owner's sign-off.

**An operating system for any group of people and agents, which adapts to how that group lives and works.** Avalon Flow is a messaging app, like WhatsApp, where the people and AI agents of a company work together. Think Grok bot plus T3 Code, but for every function of the company, not just coding.

- **A chief of staff for the owner.** A personal lead the owner talks to one-on-one belongs in the app: it remembers, sets reminders, and follows up. It is one part of Avalon Flow, not the whole of it.
- **Many leads, in many domains.** Engineering is the first, with Tech lead. Growth strategy, marketing, social media, billing, finance, and any other domain the owner creates each get their own lead.
- **Every kind of chat in one list:**
  - DMs with a lead;
  - DMs with people;
  - groups of the owner and several agents;
  - groups of the owner, other people, and several agents.
- **Teams of people and agents.** Team members join the same group chats. Several agents on different models work in the open without drowning out the people. The groups, levels, floor, and organizations in [DESIGN.md](DESIGN.md) all serve this goal. Don't cut them as "not needed for one user".
- **Members bring their own leads.** "Teammate" and "lead" mean the same thing. Any member can create and customise a lead through a creation form: its name, domain, charter and model. It runs on the main host. Its authority comes from the member who made it, never from the group, and never more than that member has. Self-hosted agents, running on a member's own machine, are deferred.
- **Work goes to T3 threads.** Coding work runs in Claude Code and Codex threads. The lead decides, remembers, and follows up, and the workers do the work.
- **Only Chats and Files are built in**, with one quiet list behind them, Promises and dates (below). Everything else a company works with is a Space: tasks, projects, clients, deals, money, invoices, stock, appointments, whatever that company needs. A new company starts with Chats and Files and nothing it didn't ask for.
- **A Space is made for one company.** Someone says what they need to keep track of. An agent builds the Space with them: its records, rules, figures and screens. They try it, accept it, and keep changing it by asking. It works the same on phone, desktop and web.
- **Spaces rest on three things:** governance for the whole app, building blocks for screens and functions, and agents that put those blocks together with tools. Governance is the strongest of the three. A Space is checked before anyone relies on it, by running the same code that will run it, so an agent can't publish one that loses money, counts it twice, shows someone what they may not see, or leaves work with no way to finish it. The checks show that a Space kept its rules in every case they tried, which is strong evidence and not a proof. Whether they are the right rules is for a person to say.
- **Nothing owed is forgotten.** Who owes whom what, and by when, is kept by the app itself, whichever Spaces a company has or changes. What has no other home goes on Promises and dates, a list every company has: a safety net and never a gate, so any Space keeps its own dates and does its own reminding. Status comes from there and from the records in Spaces, never from a lead's recollection.
- **Agents act on what people ask for.** Your clear words are enough for anything you're allowed to do yourself. Anything else waits for a person's yes, and no agent can give it.

## Surfaces

- **Mobile:** the Avalon Flow app is Avalon Flow and nothing else. It opens on Chats, the list of every lead, DM, and group, with Files, the company's Spaces and Settings beside it. Coding sessions live in the T3 Code app.
- **Desktop:** Avalon Flow, and nothing that leads to T3's coding threads; it opens on Avalon Flow. Coding happens in each person's own T3 Code, connected to Avalon Flow through its MCP endpoint.
- **Web:** the same as desktop, wherever it's reasonable.

## Standing choices

- The leads run on Opus, for every reply. Don't switch conversation to a cheaper model to save money or latency without asking the owner.
- Avalon Flow reuses T3 Code's own client components wherever they fit: the composer and chat input, message rendering, working and thinking indicators, lists, and settings. On web, desktop, and mobile alike, Avalon Flow should feel like the regular T3 experience. Build a component of its own only for something T3 has no equivalent for, such as approval or memory cards, and extend a shared component with a variant rather than forking it.
- Speed matters, but not at the cost of slop.
