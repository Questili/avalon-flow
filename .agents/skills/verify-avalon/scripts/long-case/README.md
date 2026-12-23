# The long bank case

One long, real-model case on an invented three-person company (Kestrel Loom Supplies: owner Aditya
Varma, sales head Kabir Anand, accounts head Nalini Desai). Two years of mail in each mailbox hide one
true story: quarterly stock and book-debt statements sent to Harbourline Bank double-counted invoices
that sales had credited or cancelled, and the bank's letter (a PDF) asks for corrected statements,
a reconciliation, the invoices and credit notes, and a signed explanation by 31 December.

It needs both teammates' mailboxes, reads a text PDF, two scanned PDFs, five spreadsheets and a
forwarded `.eml` holding a PDF, and has red herrings (another bank, a similar client name, a
superseded draft). `mail.mjs` writes `ground-truth.md` with every key mail, attachment and the
correct list of reports; grade a run against it.

```bash
node .agents/skills/verify-avalon/scripts/long-case/mail.mjs apps/server /tmp/avalon-long-case/fixture
AVALON_VERIFY_REAL_MODELS=1 AVALON_VERIFY_FAKE_MAIL=google:hello@kestrelloom.example \
  node scripts/avalon-verify.ts --instance longcase up --fresh --seed empty
node .agents/skills/verify-avalon/scripts/long-case/seed.mjs longcase /tmp/avalon-long-case/fixture <provider instance>:<model>
.agents/skills/verify-avalon/scripts/long-case/ask.sh /tmp/avalon-long-case/run owner-1 owner chat:chief "<the owner's words>"
node scripts/avalon-verify.ts --instance longcase down
```

- `seed.mjs` writes the people and agents through owner RPCs and invite links, loads the mail into the
  fake mailbox without change records (so connecting starts no turns), and signs each person in to
  their own mailbox the way Settings › Connections › Your mailboxes does.
- `ask.sh` types one message as a person, waits until every wake-up it started has settled, and
  writes the turn's wake-ups (with token usage), every tool call, new messages and cards. Tap cards
  with `kv as owner rpc avalon.widgets.act` or `web click` before or after, not while it waits.
- A bank alert reaches Money only from a sender the owner approved (`avalon.bankSenders.add`) and with
  `--auth "…; dmarc=pass header.from=<bank domain>"` on `kv mail deliver`.
- Real models spend money: price `avalon_wakeups.tokens_json` with the per-model rates in
  `evals/mcp-tool-use/run.ts`.
