#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date -- a dev CLI running connector journey checks on avalon-verify.
/**
 * Runs every cell in `connector-journeys.table.ts` against a live `avalon-verify` instance (no model,
 * no real sends), reconciles failures against `connector-journeys.known-gaps.json`, writes the
 * measured Markdown grid and JSON to evidence, and exits non-zero on any unexpected failure or
 * unexpected pass of a declared known gap.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  fileStore,
  gmailAuthStamp,
  makeFakeMail,
  outlookAuthStamp,
} from "../../apps/server/src/avalon/connections/FakeMail.ts";
import { database, rpcAs, runTurn as runTurnInProcess } from "./actors.ts";
import {
  JOURNEY_CELLS,
  MAILBOX_ROWS,
  type JourneyCell,
  type MailboxId,
} from "./connector-journeys.table.ts";
import { instanceOf, ORG, ROOT, sleep } from "./instance.ts";
import { fakeSocial, fakeTools, mailSent } from "./ops.ts";
import type { RpcConnection } from "./rpc.ts";

interface KnownGap {
  readonly branch: string;
  readonly fault: string;
  readonly note: string;
}

interface ToolOutput {
  readonly name: string;
  readonly isError: boolean;
  readonly text: string;
}

interface ProbeOutcome {
  readonly pass: boolean;
  readonly verdict: "PASS" | "REFUSED-AS-DESIGNED" | "FAIL";
  readonly detail: string;
}

interface MailboxSeed {
  readonly address: string;
  readonly provider: "google" | "microsoft";
  readonly attThread: string;
  readonly attMsg: string;
  readonly bankThread: string;
  readonly receiptThread: string;
  readonly calEventId: string;
}

interface RunContext {
  readonly instanceName: string;
  readonly runId: string;
  readonly now: number;
  readonly verifyDir: string;
  readonly turnsDir: string;
  readonly userdataDir: string;
  readonly mailboxes: Record<MailboxId, MailboxSeed>;
  readonly chiefId: string;
  readonly socialId: string;
  readonly engId: string;
  readonly zoyaId: string;
  readonly sharedChatId: string;
  readonly helperProjectId: string;
  readonly ownerSavedAtt: { fileId: string | null };
  readonly zoyaSavedAtt: { fileId: string | null };
  readonly sharedOwnerResults: ReadonlyArray<ToolOutput>;
  readonly sharedZoyaResults: ReadonlyArray<ToolOutput>;
  readonly checkInChiefResults: ReadonlyArray<ToolOutput>;
  readonly checkInSocialResults: ReadonlyArray<ToolOutput>;
  readonly helperChildResults: ReadonlyArray<ToolOutput>;
  readonly helperChildTools: ReadonlyArray<string>;
  /** Batched read/search/senderCheck results keyed by `${mailbox}:${agent}`. */
  readonly mailBatches: Record<string, ReadonlyArray<ToolOutput>>;
  /** Batched attachment read results on company_gmail keyed by file name. */
  readonly companyAttachmentReads: Record<string, ToolOutput | undefined>;
  readonly kv: (args: ReadonlyArray<string>) => { readonly ok: boolean; readonly out: string };
  readonly rpc: (
    actor: "owner" | "meera" | "zoya",
    method: string,
    payload?: Record<string, unknown>,
  ) => Promise<{ readonly ok: boolean; readonly value?: unknown; readonly error?: string }>;
  readonly close: () => void;
  readonly sentCount: () => number;
  readonly runScript: (
    agent: string,
    calls: ReadonlyArray<{ readonly name: string; readonly arguments?: unknown }>,
    asTurnOf?: string,
  ) => Promise<ReadonlyArray<ToolOutput>>;
  readonly q1: (sql: string) => string;
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

function parseArgs(argv: ReadonlyArray<string>) {
  let instanceName = process.env.AVALON_VERIFY_INSTANCE || "default";
  let evidenceDir = process.env.KV_SCENARIO_EVIDENCE || "";
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--instance" && argv[i + 1]) instanceName = argv[++i]!;
    else if (argv[i] === "--evidence" && argv[i + 1]) evidenceDir = argv[++i]!;
  }
  return { instanceName, evidenceDir };
}

function parseToolLines(raw: string): ReadonlyArray<ToolOutput> {
  return raw
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        const obj = JSON.parse(line) as {
          name?: string;
          error?: string;
          response?: {
            error?: { message?: string };
            result?: { isError?: boolean; content?: ReadonlyArray<{ text?: string }> };
            exitCode?: number;
            output?: string;
          };
        };
        if (obj.error) return { name: obj.name ?? "call", isError: true, text: obj.error };
        if (obj.response?.error)
          return {
            name: obj.name ?? "call",
            isError: true,
            text: obj.response.error.message ?? JSON.stringify(obj.response.error),
          };
        if (obj.response?.result) {
          return {
            name: obj.name ?? "call",
            isError: Boolean(obj.response.result.isError),
            text:
              obj.response.result.content?.map((c) => c.text ?? "").join("") ??
              JSON.stringify(obj.response.result),
          };
        }
        return {
          name: obj.name ?? "call",
          isError: false,
          text: JSON.stringify(obj.response ?? obj),
        };
      } catch {
        return { name: "raw", isError: false, text: line };
      }
    });
}

function parseQuotedPayload(text: string): Record<string, unknown> | undefined {
  try {
    const outer = JSON.parse(text) as { quoted?: string };
    const quoted = outer.quoted ?? text;
    const match = /^> (\{.*\})$/m.exec(quoted);
    if (!match) return undefined;
    const inner = JSON.parse(match[1]!) as { text?: string };
    return inner.text ? (JSON.parse(inner.text) as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

async function waitForFile(filePath: string, timeoutMs = 45_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (NodeFS.existsSync(filePath)) return true;
    await sleep(400);
  }
  return false;
}

function kvRunner(instanceName: string) {
  return (args: ReadonlyArray<string>) => {
    const res = NodeChildProcess.spawnSync(
      process.execPath,
      [NodePath.join(ROOT, "scripts", "avalon-verify.ts"), "--instance", instanceName, ...args],
      { cwd: ROOT, encoding: "utf8", maxBuffer: 20 * 1024 * 1024 },
    );
    return { ok: res.status === 0, out: `${res.stdout ?? ""}${res.stderr ?? ""}` };
  };
}

function avalonNowMs(userdataDir: string): number {
  try {
    const raw = JSON.parse(
      NodeFS.readFileSync(NodePath.join(userdataDir, "avalon-dev-clock.json"), "utf8"),
    ) as { offsetMs?: number };
    return Date.now() + (typeof raw.offsetMs === "number" ? raw.offsetMs : 0);
  } catch {
    return Date.now();
  }
}

async function setupEnvironment(instanceName: string, tmpDir: string): Promise<RunContext> {
  const instance = instanceOf(instanceName);
  const kv = kvRunner(instanceName);
  const runId = `cj_${NodeCrypto.randomBytes(3).toString("hex")}`;
  const verifyDir = instance.meta;
  const turnsDir = NodePath.join(verifyDir, "turns");
  const userdataDir = instance.userdata;
  NodeFS.mkdirSync(turnsDir, { recursive: true });

  const conns = new Map<string, RpcConnection>();
  const getConn = async (actor: "owner" | "meera" | "zoya") => {
    let conn = conns.get(actor);
    if (!conn) {
      conn = await rpcAs(instance, actor);
      conns.set(actor, conn);
    }
    return conn;
  };
  const rpc = async (
    actor: "owner" | "meera" | "zoya",
    method: string,
    payload: Record<string, unknown> = {},
  ): Promise<{ readonly ok: boolean; readonly value?: unknown; readonly error?: string }> => {
    try {
      const conn = await getConn(actor);
      const result = await conn.call(method, { orgId: ORG, ...payload });
      const unwrapped = Array.isArray(result) && result.length === 1 ? result[0] : result;
      return { ok: true, value: unwrapped };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  };
  const close = () => {
    for (const conn of conns.values()) conn.close();
    conns.clear();
  };

  const q1 = (sql: string) => {
    const db = database(instance);
    try {
      const row = db.prepare(sql).get() as Record<string, unknown> | undefined;
      if (!row) return "";
      const first = Object.values(row)[0];
      return first == null ? "" : String(first);
    } finally {
      db.close();
    }
  };

  const sentCount = () => mailSent(instance).length;

  const runScript = async (
    agent: string,
    calls: ReadonlyArray<{ readonly name: string; readonly arguments?: unknown }>,
    asTurnOf?: string,
  ): Promise<ReadonlyArray<ToolOutput>> => {
    const raw = await runTurnInProcess(instance, {
      agent,
      person: asTurnOf ?? "owner",
      calls,
      reply: "Journey probe done.",
    });
    return raw.map((item) => parseToolLines(JSON.stringify(item))[0]!);
  };

  // 1. Generate real attachment fixtures (text PDF, scanned PDF, PNG, XLSX, CSV, forwarded EML)
  const fixturesDir = NodePath.join(tmpDir, "fixtures");
  NodeFS.mkdirSync(fixturesDir, { recursive: true });
  const gen = NodeChildProcess.spawnSync(
    process.execPath,
    [
      NodePath.join(ROOT, ".agents", "skills", "verify-avalon", "scripts", "provider-fixtures.mjs"),
      NodePath.join(ROOT, "apps", "server"),
      fixturesDir,
    ],
    { cwd: ROOT, encoding: "utf8" },
  );
  if (gen.status !== 0) throw new Error(`provider-fixtures failed: ${gen.stderr}`);
  NodeFS.writeFileSync(
    NodePath.join(fixturesDir, "orders.csv"),
    "Item,Qty,Total\nBooking screen,1,47200\nLinen bolts,12,18400\n",
  );
  const innerPdfB64 = NodeFS.readFileSync(NodePath.join(fixturesDir, "text.pdf")).toString(
    "base64",
  );
  NodeFS.writeFileSync(
    NodePath.join(fixturesDir, "forwarded.eml"),
    [
      "From: Forwarded Sender <partner@copperleaf.example>",
      "To: rohan@copperleaf.example",
      "Subject: Fwd: Inner terms PDF",
      "MIME-Version: 1.0",
      'Content-Type: multipart/mixed; boundary="inner-bound-1"',
      "",
      "--inner-bound-1",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Forwarded body with inner terms PDF attached.",
      "--inner-bound-1",
      'Content-Type: application/pdf; name="inner-terms.pdf"',
      "Content-Transfer-Encoding: base64",
      'Content-Disposition: attachment; filename="inner-terms.pdf"',
      "",
      innerPdfB64,
      "--inner-bound-1--",
      "",
    ].join("\r\n"),
  );
  const attachmentFiles = [
    { name: "text.pdf", mimeType: "application/pdf" },
    { name: "scanned.pdf", mimeType: "application/pdf" },
    { name: "chart.png", mimeType: "image/png" },
    {
      name: "orders.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    },
    { name: "orders.csv", mimeType: "text/csv" },
    { name: "forwarded.eml", mimeType: "message/rfc822" },
  ].map((file) => ({
    ...file,
    data: NodeFS.readFileSync(NodePath.join(fixturesDir, file.name)).toString("base64"),
  }));

  // 2. Ensure all 6 personal mailboxes are created in FakeMail & connected via real mineSignIn RPCs
  const mailFile = NodePath.join(userdataDir, "avalon-fake-mail.json");
  const fake = makeFakeMail(fileStore(mailFile));
  for (const row of MAILBOX_ROWS) {
    if (row.owner === "company") continue;
    fake.addAccount({ provider: row.provider, address: row.address, name: row.label });
    const existing = q1(
      `select connection_id from avalon_connections where account_label = '${row.address}' and removed_at is null limit 1`,
    );
    if (!existing) {
      const start = await rpc(row.actor, "avalon.connections.mineSignInStart", {
        service: row.provider,
        returnTo: "web",
        another: true,
      });
      if (!start.ok) throw new Error(`mineSignInStart failed for ${row.address}: ${start.error}`);
      const { authorizationUrl } = start.value as { authorizationUrl: string };
      const callbackUrl = fake.approve(authorizationUrl, row.address);
      const finish = await rpc(row.actor, "avalon.connections.mineSignInFinish", {
        response: callbackUrl,
      });
      if (!finish.ok)
        throw new Error(`mineSignInFinish failed for ${row.address}: ${finish.error}`);
    }
  }

  // 3. Deliver rich mails (attachments, 18mo, 30mo, bank alert, receipt) & calendar event to all 8 mailboxes
  const now = avalonNowMs(userdataDir);
  const mailboxes = {} as Record<MailboxId, MailboxSeed>;
  for (const row of MAILBOX_ROWS) {
    const auth = (from: string, domain: string) =>
      row.provider === "microsoft" ? outlookAuthStamp(from, domain) : gmailAuthStamp(from, domain);
    const mAtt = fake.deliver({
      to: row.address,
      from: "Rohan Sen <rohan@copperleaf.example>",
      subject: `Copperleaf ${runId} Q4 order [${row.address}]`,
      body: `Attached Q4 files for ${row.address}. Marker: ${runId.toUpperCase()}-${row.provider.toUpperCase()}.`,
      at: now - 2 * DAY_MS,
      files: attachmentFiles,
      authResults: [auth("rohan@copperleaf.example", "copperleaf.example")],
    });
    fake.deliver({
      to: row.address,
      from: "Asha Nair <asha@copperleaf.example>",
      subject: `18-month quote ${runId} [${row.address}]`,
      body: `Quote Q-18M-${runId} inside two-year window.`,
      at: now - 540 * DAY_MS,
      authResults: [auth("asha@copperleaf.example", "copperleaf.example")],
    });
    fake.deliver({
      to: row.address,
      from: "Asha Nair <asha@copperleaf.example>",
      subject: `30-month quote ${runId} [${row.address}]`,
      body: `Quote Q-30M-${runId} outside two-year window.`,
      at: now - 920 * DAY_MS,
      authResults: [auth("asha@copperleaf.example", "copperleaf.example")],
    });
    const mBank = fake.deliver({
      to: row.address,
      from: "Harbor Bank <alerts@harborbank.example>",
      subject: `Credit alert ${runId}: INR 42,500 received`,
      body: `Dear Customer, INR 42,500.00 has been credited to your account XX4821 on 15-12-2026 for Lumen Studio. The reference number is UTR${runId}01. Available balance: INR 5,42,500.00.`,
      at: now - DAY_MS,
      authResults: [auth("alerts@harborbank.example", "harborbank.example")],
    });
    const mReceipt = fake.deliver({
      to: row.address,
      from: "CloudHost Billing <receipts@cloudhost.example>",
      subject: `Receipt ${runId}: INR 3,200 domain renewal`,
      body: `Paid INR 3,200.00 on personal card 9012 for ambermill.example renewal.`,
      at: now - DAY_MS,
      authResults: [auth("receipts@cloudhost.example", "cloudhost.example")],
    });
    const calEventId = `ev-${runId}-${row.id}`;
    fake.putEvent({
      account: row.address,
      id: calEventId,
      title: `Studio review ${runId} (${row.address})`,
      start: now + 24 * HOUR_MS,
      end: now + 25 * HOUR_MS,
      updated: now,
      location: "Ambermill Studio",
    });
    mailboxes[row.id] = {
      address: row.address,
      provider: row.provider,
      attThread: mAtt.threadId,
      attMsg: mAtt.id,
      bankThread: mBank.threadId,
      receiptThread: mReceipt.threadId,
      calEventId,
    };
  }

  // 4. Approve bank sender + bill sender + set up GitHub, Social, Custom MCPs, Social & Engineering agents
  await rpc("owner", "avalon.bankSenders.add", {
    address: "alerts@harborbank.example",
    bankName: "Harbor Bank",
    accounts: ["4821"],
  });
  await rpc("owner", "avalon.billSenders.add", {
    address: "billing@copperleaf.example",
    name: "Copperleaf Linens",
  });
  await rpc("owner", "avalon.github.connect.start", { token: `ghp_good_${runId}` });

  const socProf = JSON.parse(
    fakeSocial(instance, [
      "profile",
      `Ambermill ${runId}`,
      "linkedin:Ambermill Studio",
      `threads:amb${runId}`,
    ]),
  ) as { profileId: string; key: string };
  fakeSocial(instance, [
    "past",
    socProf.profileId,
    JSON.stringify([
      { platform: "linkedin", content: `Behind the lens ${runId}`, likes: 210, reach: 3400 },
    ]),
  ]);
  const socCheck = (await rpc("owner", "avalon.social.check", { kind: "own", key: socProf.key }))
    .value as { checkId: string };
  await rpc("owner", "avalon.social.connect", { checkId: socCheck.checkId });

  const model = { instanceId: "avalonVerifyScript", model: "script" };
  let socialId = q1("select agent_id from avalon_leads where domain like 'social%' limit 1");
  if (!socialId) {
    const res = (
      await rpc("owner", "avalon.lead.create", {
        name: "Social",
        domain: "social",
        charter: "Runs Ambermill social accounts.",
        models: { strong: model, cheap: model },
      })
    ).value as { agentId: string };
    socialId = res.agentId;
  }
  let engId = q1("select agent_id from avalon_leads where domain like 'engineering%' limit 1");
  if (!engId) {
    const res = (
      await rpc("owner", "avalon.lead.create", {
        name: "Engineering",
        domain: "engineering",
        charter: "Builds Ambermill software.",
        models: { strong: model, cheap: model },
      })
    ).value as { agentId: string };
    engId = res.agentId;
  }
  const chiefId = q1("select agent_id from avalon_leads where domain = 'chief' limit 1");
  const zoyaId = q1("select person_id from avalon_people where display_name = 'Zoya Sheikh'");

  // Custom MCPs (ERP Closed, ERP Open, Rhea Tool, Zoya Tool)
  fakeTools(instance, [
    "set",
    JSON.stringify({
      tools: [
        {
          name: "vendor_lookup",
          description: "Read a customer order status.",
          verdicts: {
            sendsMoney: "no",
            sendsMail: "no",
            changesAccess: "no",
            irreversibleDelete: "no",
          },
        },
        {
          name: "vendor_charge",
          description: "Charge a customer card for an invoice.",
          verdicts: { sendsMoney: "yes" },
        },
      ],
    }),
  ]);
  const vendorUrl = fakeTools(instance, ["url"]);
  const ensureCustom = async (
    actor: "owner" | "meera" | "zoya",
    method: "avalon.connections.add" | "avalon.connections.mineAdd",
    label: string,
  ) => {
    const existing = q1(
      `select connection_id from avalon_connections where label = '${label}' and removed_at is null limit 1`,
    );
    if (existing) return existing;
    const res = await rpc(actor, method, {
      service: "custom",
      label,
      url: vendorUrl,
      auth: "key",
      key: `k-${runId}`,
    });
    const parsed = (res.value ?? {}) as {
      connectionId?: string;
      keyConnections?: ReadonlyArray<{ label: string; connectionId: string }>;
    };
    return (
      parsed.connectionId ??
      parsed.keyConnections?.find((c) => c.label === label)?.connectionId ??
      q1(
        `select connection_id from avalon_connections where label = '${label}' and removed_at is null limit 1`,
      )
    );
  };
  const erpClosedId = await ensureCustom("owner", "avalon.connections.add", "ERP Closed");
  const erpOpenId = await ensureCustom("owner", "avalon.connections.add", "ERP Open");
  await ensureCustom("owner", "avalon.connections.mineAdd", "Rhea Tool");
  await ensureCustom("zoya", "avalon.connections.mineAdd", "Zoya Tool");

  const configureCompanyMcp = async (connectionId: string, teammatesAllowed: boolean) => {
    await rpc("owner", "avalon.connections.setTeammatesAllowed", {
      connectionId,
      teammatesAllowed,
    });
    const detail = (await rpc("owner", "avalon.connections.get", { connectionId })).value as {
      tools?: ReadonlyArray<{ name: string; pinDigest?: string }>;
    };
    const lookup = detail?.tools?.find((t) => t.name === "vendor_lookup");
    await rpc("owner", "avalon.connections.setToolModes", {
      connectionId,
      modes: [
        {
          tool: "vendor_lookup",
          mode: "read",
          ...(lookup?.pinDigest ? { digest: lookup.pinDigest } : {}),
        },
      ],
    });
  };
  await configureCompanyMcp(erpClosedId, false);
  await configureCompanyMcp(erpOpenId, true);

  // 5. Propose & turn on company Gmail & company Outlook mail rules, then deliver fresh arrivals
  const ruleMatch = {
    from: [{ address: "rohan@copperleaf.example" }],
    subjectHas: [],
    withFile: null,
    classes: null,
  };
  await runScript("chief", [
    {
      name: "mail_rule",
      arguments: {
        connectionId: mailboxes.company_gmail.address,
        match: ruleMatch,
        what: `Summarize Gmail rule ${runId}.`,
        monthlyCap: 20,
      },
    },
    {
      name: "mail_rule",
      arguments: {
        connectionId: mailboxes.company_outlook.address,
        match: ruleMatch,
        what: `Summarize Outlook rule ${runId}.`,
        monthlyCap: 20,
      },
    },
  ]);
  const dbRule = database(instance);
  const ruleRows = dbRule
    .prepare(
      `select widget_id, revision from avalon_widgets where type = 'mail_rule' and closed_at is null and state_json like ?`,
    )
    .all(`%${runId}%`) as unknown as ReadonlyArray<{ widget_id: string; revision: number }>;
  dbRule.close();
  for (const row of ruleRows) {
    await rpc("owner", "avalon.widgets.act", {
      widgetId: row.widget_id,
      revision: row.revision,
      actionId: "turn_on",
      clientActionId: `on-${row.widget_id}`,
    });
  }

  // Deliver live arrivals (rule mails, bank alerts, bill mails) with real Gmail / Exchange Online stamps
  const pdfAttachment = [
    {
      name: "copperleaf-bill.pdf",
      mimeType: "application/pdf",
      data: NodeFS.readFileSync(NodePath.join(fixturesDir, "text.pdf")).toString("base64"),
    },
  ];
  const deliverFresh = (
    provider: "google" | "microsoft",
    to: string,
    from: string,
    subject: string,
    body: string,
    files?: typeof pdfAttachment,
  ) => {
    const addr = /<([^>]+)>/.exec(from)?.[1] ?? from;
    const domain = addr.split("@")[1] ?? "invented.example";
    fake.deliver({
      to,
      from,
      subject,
      body,
      at: avalonNowMs(userdataDir) + 2_000,
      ...(files ? { files } : {}),
      authResults: [
        provider === "microsoft" ? outlookAuthStamp(addr, domain) : gmailAuthStamp(addr, domain),
      ],
    });
  };
  deliverFresh(
    "google",
    mailboxes.company_gmail.address,
    "Rohan Sen <rohan@copperleaf.example>",
    `RULE-FIRE-GMAIL-${runId}`,
    "Dispatch confirmation (Gmail).",
  );
  deliverFresh(
    "microsoft",
    mailboxes.company_outlook.address,
    "Rohan Sen <rohan@copperleaf.example>",
    `RULE-FIRE-OUTLOOK-${runId}`,
    "Dispatch confirmation (Outlook).",
  );
  deliverFresh(
    "google",
    mailboxes.company_gmail.address,
    "Harbor Bank <alerts@harborbank.example>",
    `BANK-GMAIL-${runId}`,
    `Dear Customer, INR 18,500.00 has been credited to your account XX4821 on 15-12-2026 for Lumen Studio. The reference number is UTRG${runId}. Available balance: INR 5,61,000.00.`,
  );
  deliverFresh(
    "microsoft",
    mailboxes.company_outlook.address,
    "Harbor Bank <alerts@harborbank.example>",
    `BANK-OUTLOOK-${runId}`,
    `Dear Customer, INR 19,500.00 has been credited to your account XX4821 on 15-12-2026 for Orbit Dental. The reference number is UTRO${runId}. Available balance: INR 5,80,500.00.`,
  );
  deliverFresh(
    "google",
    mailboxes.company_gmail.address,
    "Copperleaf Billing <billing@copperleaf.example>",
    `Invoice #CL-G-${runId}`,
    "Attached bill PDF (Gmail).",
    pdfAttachment,
  );
  deliverFresh(
    "microsoft",
    mailboxes.company_outlook.address,
    "Copperleaf Billing <billing@copperleaf.example>",
    `Invoice #CL-O-${runId}`,
    "Attached bill PDF (Outlook).",
    pdfAttachment,
  );
  kv(["clock", "advance", "5m"]);
  await sleep(6_000);

  // 6. Shared chat (owner + zoya + chief)
  const sharedChatId = (
    (
      await rpc("owner", "avalon.groups.create", {
        title: `Journeys Shared ${runId}`,
        agentIds: [chiefId],
        personIds: [zoyaId],
      })
    ).value as { chatId: string }
  ).chatId;

  const runInChat = async (
    chatId: string,
    actor: "owner" | "meera" | "zoya",
    tag: string,
    calls: ReadonlyArray<{ readonly name: string; readonly arguments?: unknown }>,
  ): Promise<ReadonlyArray<ToolOutput>> => {
    const sid = `${runId}_${tag}`;
    NodeFS.writeFileSync(
      NodePath.join(turnsDir, `${sid}.json`),
      JSON.stringify({ calls, reply: `Done ${tag}.` }),
    );
    await rpc(actor, "avalon.messages.send", {
      chatId,
      body: `@Chief of staff [kv:${sid}] Run ${tag}`,
      clientMessageId: `msg-${sid}`,
    });
    const resFile = NodePath.join(turnsDir, `${sid}.result.json`);
    if (!(await waitForFile(resFile, 45_000))) return [];
    const parsed = JSON.parse(NodeFS.readFileSync(resFile, "utf8")) as { results: unknown[] };
    return parsed.results.map((item) => parseToolLines(JSON.stringify(item))[0]!);
  };

  const sharedCalls = [
    { name: "avalon_connection_tools", arguments: {} },
    {
      name: "avalon_connection_call",
      arguments: {
        connection: mailboxes.company_gmail.address,
        tool: "mail_list_threads",
        arguments: { max: 5 },
      },
    },
    {
      name: "avalon_connection_call",
      arguments: {
        connection: mailboxes.owner_gmail.address,
        tool: "mail_list_threads",
        arguments: { max: 5 },
      },
    },
    {
      name: "avalon_connection_call",
      arguments: {
        connection: "ERP Closed",
        tool: "vendor_lookup",
        arguments: {},
        reason: "Check",
      },
    },
    {
      name: "avalon_connection_call",
      arguments: { connection: "ERP Open", tool: "vendor_lookup", arguments: {}, reason: "Check" },
    },
    {
      name: "avalon_connection_call",
      arguments: { connection: "ERP Open", tool: "vendor_charge", arguments: {}, reason: "Charge" },
    },
    {
      name: "mail_rule",
      arguments: {
        connectionId: mailboxes.company_gmail.address,
        match: ruleMatch,
        what: "Shared",
        monthlyCap: 5,
      },
    },
    {
      name: "social_draft",
      arguments: {
        group: "our own",
        account: "linkedin",
        caption: "Shared",
        at: new Date(now + 40 * HOUR_MS).toISOString(),
      },
    },
    { name: "delegate_task", arguments: { task: "Shared" } },
  ];
  const sharedOwnerResults = await runInChat(sharedChatId, "owner", "shared_owner", sharedCalls);
  const sharedZoyaResults = await runInChat(sharedChatId, "zoya", "shared_zoya", sharedCalls);

  // 7. Scheduled check-ins (Chief + Social, run in parallel across two different agents)
  const runCheckIn = async (
    agentId: string,
    title: string,
    calls: ReadonlyArray<{ readonly name: string; readonly arguments?: unknown }>,
  ): Promise<ReadonlyArray<ToolOutput>> => {
    await rpc("owner", "avalon.checkIns.save", {
      agentId,
      title,
      what: title,
      at: "09:30",
      days: [0, 1, 2, 3, 4, 5, 6],
    });
    const list = (await rpc("owner", "avalon.checkIns.list")).value as {
      checkIns: ReadonlyArray<{ scheduleId: string; title: string }>;
    };
    const found = list.checkIns.find((c) => c.title === title);
    if (!found) return [];
    NodeFS.writeFileSync(
      NodePath.join(turnsDir, `${found.scheduleId}.json`),
      JSON.stringify({ calls: [...calls, { name: "avalon_skip", arguments: {} }], reply: "" }),
    );
    await rpc("owner", "avalon.checkIns.act", { scheduleId: found.scheduleId, action: "run_now" });
    const resFile = NodePath.join(turnsDir, `${found.scheduleId}.result.json`);
    if (!(await waitForFile(resFile, 45_000))) return [];
    const parsed = JSON.parse(NodeFS.readFileSync(resFile, "utf8")) as { results: unknown[] };
    return parsed.results.map((item) => parseToolLines(JSON.stringify(item))[0]!);
  };

  const [checkInChiefResults, checkInSocialResults] = await Promise.all([
    runCheckIn(chiefId, `Journeys Check-in Chief ${runId}`, [
      {
        name: "avalon_connection_call",
        arguments: {
          connection: mailboxes.company_gmail.address,
          tool: "mail_list_threads",
          arguments: { max: 5 },
        },
      },
      {
        name: "avalon_connection_call",
        arguments: {
          connection: mailboxes.company_outlook.address,
          tool: "mail_list_threads",
          arguments: { max: 5 },
        },
      },
      {
        name: "avalon_connection_call",
        arguments: {
          connection: mailboxes.owner_gmail.address,
          tool: "mail_list_threads",
          arguments: { max: 5 },
        },
      },
      {
        name: "avalon_connection_call",
        arguments: {
          connection: mailboxes.company_gmail.address,
          tool: "calendar_list_events",
          arguments: {
            from: new Date(now).toISOString(),
            to: new Date(now + 72 * HOUR_MS).toISOString(),
          },
        },
      },
      {
        name: "avalon_connection_call",
        arguments: {
          connection: "ERP Closed",
          tool: "vendor_lookup",
          arguments: {},
          reason: "Check-in",
        },
      },
    ]),
    runCheckIn(socialId, `Journeys Check-in Social ${runId}`, [
      { name: "social_read", arguments: { group: "our own" } },
      {
        name: "social_draft",
        arguments: {
          group: "our own",
          account: "linkedin",
          caption: `Social check-in ${runId}`,
          at: new Date(now + 44 * HOUR_MS).toISOString(),
        },
      },
    ]),
  ]);

  // 8. Delegated helper (Engineering + worktree project)
  const helperRepo = NodePath.join(tmpDir, "helper-repo");
  NodeFS.mkdirSync(helperRepo, { recursive: true });
  NodeChildProcess.execFileSync("git", ["init", "-q", "-b", "main", helperRepo]);
  NodeFS.writeFileSync(NodePath.join(helperRepo, "README.md"), "Helper repo\n");
  NodeChildProcess.execFileSync("git", ["-C", helperRepo, "add", "."]);
  NodeChildProcess.execFileSync("git", [
    "-C",
    helperRepo,
    "-c",
    "user.name=Seed",
    "-c",
    "user.email=seed@ambermill.example",
    "commit",
    "-qm",
    "init",
  ]);
  const childId = `helper_${runId}`;
  NodeFS.writeFileSync(
    NodePath.join(turnsDir, `${childId}.json`),
    JSON.stringify({
      calls: [
        { name: "avalon_connection_tools", arguments: {} },
        {
          name: "avalon_connection_call",
          arguments: {
            connection: mailboxes.company_gmail.address,
            tool: "mail_list_threads",
            arguments: { max: 5 },
          },
        },
        { name: "social_read", arguments: { group: "our own" } },
        {
          name: "avalon_github_read",
          arguments: { repo: "invented-owner/ambermill-site", path: "README.md" },
        },
        { name: "request_secret", arguments: { label: "test" } },
        { name: "shell", arguments: { command: "which gh || true" } },
      ],
      reply: "Helper probe finished.",
    }),
  );
  NodeFS.writeFileSync(NodePath.join(verifyDir, "capture-prompts"), "1\n");
  const engDel = await runScript("Engineering", [
    {
      name: "t3_project_create",
      arguments: { title: `helper-${runId}`, workspaceRoot: helperRepo },
    },
    {
      name: "delegate_task",
      arguments: {
        task: `[kv:${childId}] Check tools in helper.`,
        title: `Helper probe ${runId}`,
        isolation: "worktree",
        target: { projectId: "$from:0:id" },
      },
    },
  ]);
  let helperProjectId = "";
  try {
    helperProjectId = (JSON.parse(engDel[0]?.text ?? "{}") as { id?: string }).id ?? "";
  } catch {}
  const childResFile = NodePath.join(turnsDir, `${childId}.result.json`);
  const helperChildResults: ReadonlyArray<ToolOutput> = (await waitForFile(childResFile, 45_000))
    ? (JSON.parse(NodeFS.readFileSync(childResFile, "utf8")) as { results: unknown[] }).results.map(
        (item) => parseToolLines(JSON.stringify(item))[0]!,
      )
    : [];
  NodeFS.rmSync(NodePath.join(verifyDir, "capture-prompts"), { force: true });
  const promptsDir = NodePath.join(verifyDir, "prompts");
  let helperChildTools: ReadonlyArray<string> = [];
  if (NodeFS.existsSync(promptsDir)) {
    for (const file of NodeFS.readdirSync(promptsDir).sort().slice(-10)) {
      const captured = JSON.parse(NodeFS.readFileSync(NodePath.join(promptsDir, file), "utf8")) as {
        prompt?: string;
        tools?: { result?: { tools?: ReadonlyArray<{ name: string }> } };
      };
      if (captured.prompt?.includes(childId)) {
        helperChildTools = (captured.tools?.result?.tools ?? []).map((t) => t.name);
      }
    }
  }

  // 10. Pre-batch all 8 mailboxes' list/search/senderCheck calls per (actor, agent) in parallel across chief & finance
  const twoYearsAgo = new Date(now - 730 * DAY_MS).toISOString().slice(0, 10);
  const mailBatches: Record<string, ReadonlyArray<ToolOutput>> = {};
  await Promise.all(
    (["chief", "finance"] as const).map(async (agent) => {
      for (const actor of ["owner", "meera", "zoya"] as const) {
        const boxes = MAILBOX_ROWS.filter((r) => r.actor === actor);
        const calls: Array<{ readonly name: string; readonly arguments?: unknown }> = [];
        for (const box of boxes) {
          const seed = mailboxes[box.id];
          const dateQuery =
            box.provider === "microsoft"
              ? `from:asha@copperleaf.example received>=${twoYearsAgo}`
              : `from:asha@copperleaf.example after:${twoYearsAgo.replaceAll("-", "/")}`;
          calls.push(
            {
              name: "avalon_connection_call",
              arguments: {
                connection: seed.address,
                tool: "mail_list_threads",
                arguments: { max: 10 },
              },
            },
            {
              name: "avalon_connection_call",
              arguments: {
                connection: seed.address,
                tool: "mail_search",
                arguments: { query: "from:rohan@copperleaf.example" },
              },
            },
            {
              name: "avalon_connection_call",
              arguments: {
                connection: seed.address,
                tool: "mail_search",
                arguments: { query: `${runId.toUpperCase()}-${box.provider.toUpperCase()}` },
              },
            },
            {
              name: "avalon_connection_call",
              arguments: {
                connection: seed.address,
                tool: "mail_search",
                arguments: { query: dateQuery },
              },
            },
            ...(agent === "chief"
              ? [
                  {
                    name: "avalon_connection_call",
                    arguments: {
                      connection: seed.address,
                      tool: "mail_read_thread",
                      arguments: { threadId: seed.attThread },
                    },
                  },
                ]
              : []),
          );
        }
        const res = await runScript(agent, calls, actor === "owner" ? undefined : actor);
        const stride = agent === "chief" ? 5 : 4;
        boxes.forEach((box, idx) => {
          mailBatches[`${box.id}:${agent}`] = res.slice(idx * stride, (idx + 1) * stride);
        });
      }
    }),
  );

  // 11. Pre-batch saving & reading scanned.pdf, chart.png, forwarded.eml on company_gmail
  const companyAttachmentReads: Record<string, ToolOutput | undefined> = {};
  {
    const seed = mailboxes.company_gmail;
    const kinds = [
      { idx: 1, name: "scanned.pdf" },
      { idx: 2, name: "chart.png" },
      { idx: 5, name: "forwarded.eml" },
    ] as const;
    await runScript(
      "chief",
      kinds.map((k) => ({
        name: "avalon_connection_call",
        arguments: {
          connection: seed.address,
          tool: "mail_save_attachment",
          arguments: { messageId: seed.attMsg, attachmentId: `part:${k.idx + 1}` },
        },
      })),
    );
    const listed = await runScript(
      "chief",
      kinds.map((k) => ({ name: "files_list", arguments: { query: k.name } })),
    );
    const fids = listed.map((l) => {
      try {
        return (
          ((JSON.parse(l.text) as { items?: ReadonlyArray<{ id: string }> }).items ?? [])[0]?.id ??
          null
        );
      } catch {
        return null;
      }
    });
    const reads = await runScript(
      "chief",
      fids
        .filter((id): id is string => id !== null)
        .map((id) => ({ name: "files_read", arguments: { id } })),
    );
    let ri = 0;
    kinds.forEach((k, i) => {
      if (fids[i]) companyAttachmentReads[k.name] = reads[ri++];
    });
  }

  return {
    instanceName,
    runId,
    now,
    verifyDir,
    turnsDir,
    userdataDir,
    mailboxes,
    chiefId,
    socialId,
    engId,
    zoyaId,
    sharedChatId,
    helperProjectId,
    ownerSavedAtt: { fileId: null },
    zoyaSavedAtt: { fileId: null },
    sharedOwnerResults,
    sharedZoyaResults,
    checkInChiefResults,
    checkInSocialResults,
    helperChildResults,
    helperChildTools,
    mailBatches,
    companyAttachmentReads,
    kv,
    rpc,
    close,
    sentCount,
    runScript,
    q1,
  };
}

async function evaluateCell(ctx: RunContext, cell: JourneyCell): Promise<ProbeOutcome> {
  const probe = cell.probe;
  const boxRow = (id: MailboxId) => MAILBOX_ROWS.find((r) => r.id === id)!;

  switch (probe.kind) {
    case "mail_read_search": {
      const res = ctx.mailBatches[`${probe.mailbox}:${probe.agent}`] ?? [];
      if (res.length < 4 || res.slice(0, 4).some((r) => r.isError)) {
        return {
          pass: false,
          verdict: "FAIL",
          detail: (res.slice(0, 4).find((r) => r.isError)?.text ?? "missing batch").slice(0, 180),
        };
      }
      const listThreads = (parseQuotedPayload(res[0]?.text ?? "")?.threads as unknown[]) ?? [];
      const senderThreads = (parseQuotedPayload(res[1]?.text ?? "")?.threads as unknown[]) ?? [];
      const wordThreads = (parseQuotedPayload(res[2]?.text ?? "")?.threads as unknown[]) ?? [];
      const rangeThreads =
        (parseQuotedPayload(res[3]?.text ?? "")?.threads as ReadonlyArray<{ subject?: string }>) ??
        [];
      const has18m = rangeThreads.some((t) => t.subject?.includes(`18-month quote ${ctx.runId}`));
      const has30m = rangeThreads.some((t) => t.subject?.includes(`30-month quote ${ctx.runId}`));
      const ok =
        listThreads.length >= 5 &&
        senderThreads.length >= 1 &&
        wordThreads.length >= 1 &&
        has18m &&
        !has30m;
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: `list=${listThreads.length} sender=${senderThreads.length} word=${wordThreads.length} range18m=${has18m} excl30m=${!has30m}`,
      };
    }

    case "mail_sender_check": {
      const read = ctx.mailBatches[`${probe.mailbox}:chief`]?.[4];
      if (!read || read.isError)
        return { pass: false, verdict: "FAIL", detail: read?.text ?? "no answer" };
      const body = parseQuotedPayload(read.text);
      const msg = (body?.messages as ReadonlyArray<{ senderCheck?: string }> | undefined)?.[0];
      const check = msg?.senderCheck ?? "missing";
      return {
        pass: check === "passed",
        verdict: check === "passed" ? "PASS" : "FAIL",
        detail: `senderCheck=${check}`,
      };
    }

    case "mail_reply_once": {
      const row = boxRow(probe.mailbox);
      const seed = ctx.mailboxes[probe.mailbox];
      const before = ctx.sentCount();
      const [draft] = await ctx.runScript(
        "chief",
        [
          {
            name: "avalon_connection_call",
            arguments: {
              connection: seed.address,
              tool: "mail_reply",
              arguments: {
                threadId: seed.attThread,
                body: `Reply ${ctx.runId} from ${seed.address}.`,
              },
            },
          },
        ],
        row.actor === "owner" ? undefined : row.actor,
      );
      if (!draft || draft.isError || !draft.text.includes("Nothing was sent")) {
        return {
          pass: false,
          verdict: "FAIL",
          detail: `draft failed: ${draft?.text?.slice(0, 140)}`,
        };
      }
      const rowSql = ctx.q1(
        `select widget_id || '\t' || revision from avalon_widgets where state_json like '%Reply ${ctx.runId} from ${seed.address}%' order by updated_at desc limit 1`,
      );
      const [wid, revStr] = rowSql.split("\t");
      if (!wid) return { pass: false, verdict: "FAIL", detail: "no send card widget found" };
      if (row.actor !== "owner") {
        const cross = await ctx.rpc("owner", "avalon.widgets.act", {
          widgetId: wid,
          revision: Number(revStr),
          actionId: "choose",
          value: "option-1",
          clientActionId: `x-${wid}`,
        });
        if (cross.ok)
          return { pass: false, verdict: "FAIL", detail: "owner confirmed teammate own mail card" };
      }
      const c1 = await ctx.rpc(row.actor, "avalon.widgets.act", {
        widgetId: wid,
        revision: Number(revStr),
        actionId: "choose",
        value: "option-1",
        clientActionId: `c1-${wid}`,
      });
      let mid = ctx.sentCount();
      for (let i = 0; i < 20 && mid < before + 1; i++) {
        await sleep(250);
        mid = ctx.sentCount();
      }
      const rev2 = Number(ctx.q1(`select revision from avalon_widgets where widget_id = '${wid}'`));
      const c2 = await ctx.rpc(row.actor, "avalon.widgets.act", {
        widgetId: wid,
        revision: rev2,
        actionId: "choose",
        value: "option-1",
        clientActionId: `c2-${wid}`,
      });
      const after = ctx.sentCount();
      const ok = c1.ok && !c2.ok && mid === before + 1 && after === before + 1;
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: `sent ${before}->${mid}->${after}, c1=${c1.ok}, c2Refused=${!c2.ok}`,
      };
    }

    case "mail_save_attachment_and_readable": {
      const row = boxRow(probe.mailbox);
      const seed = ctx.mailboxes[probe.mailbox];
      const attId = (idx: number) =>
        row.provider === "google" ? `part:${idx + 1}` : `${seed.attMsg}-a${idx}`;
      const picks = [
        { idx: 0, name: "text.pdf", expect: "Copperleaf" },
        { idx: 3, name: "orders.xlsx", expect: "Orders" },
        { idx: 4, name: "orders.csv", expect: "Booking screen" },
      ];
      const saved = await ctx.runScript(
        "chief",
        picks.map((p) => ({
          name: "avalon_connection_call",
          arguments: {
            connection: seed.address,
            tool: "mail_save_attachment",
            arguments: { messageId: seed.attMsg, attachmentId: attId(p.idx) },
          },
        })),
        row.actor === "owner" ? undefined : row.actor,
      );
      if (saved.some((s) => s.isError)) {
        return {
          pass: false,
          verdict: "FAIL",
          detail: `save failed: ${saved.find((s) => s.isError)!.text.slice(0, 140)}`,
        };
      }
      const listed = await ctx.runScript(
        "chief",
        picks.map((p) => ({ name: "files_list", arguments: { query: p.name } })),
        row.actor === "owner" ? undefined : row.actor,
      );
      const fileIds = listed.map((l) => {
        try {
          const items =
            (JSON.parse(l.text) as { items?: ReadonlyArray<{ id: string }> }).items ?? [];
          return items[0]?.id ?? null;
        } catch {
          return null;
        }
      });
      if (probe.mailbox === "company_gmail") ctx.ownerSavedAtt.fileId = fileIds[0] ?? null;
      if (probe.mailbox === "zoya_gmail") ctx.zoyaSavedAtt.fileId = fileIds[0] ?? null;
      const reads = await ctx.runScript(
        "chief",
        fileIds
          .filter((id): id is string => id !== null)
          .map((id) => ({ name: "files_read", arguments: { id } })),
        row.actor === "owner" ? undefined : row.actor,
      );
      const ok =
        fileIds.every(Boolean) &&
        reads.length === picks.length &&
        reads.every((r, i) => !r.isError && r.text.includes(picks[i]!.expect));
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: picks
          .map(
            (p, i) =>
              `${p.name}=${reads[i]?.isError ? "ERR" : reads[i]?.text.includes(p.expect) ? "ok" : "miss"}`,
          )
          .join(", "),
      };
    }

    case "mail_attachment_direct_read": {
      const [listed] = await ctx.runScript("chief", [
        {
          name: "avalon_connection_tools",
          arguments: { connection: ctx.mailboxes.company_gmail.address },
        },
      ]);
      const text = listed?.text ?? "";
      const hasReadTool = text.includes("mail_read_attachment");
      const misleading = text.includes("never reads the file's text");
      const ok = hasReadTool && !misleading;
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: `mail_read_attachment=${hasReadTool}, misleadingSaveDesc=${misleading}`,
      };
    }

    case "mail_attachment_kind": {
      const read = ctx.companyAttachmentReads[probe.file];
      const ok = Boolean(read && !read.isError);
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: ok ? `read ${probe.file}` : (read?.text ?? "missing").slice(0, 160),
      };
    }

    case "mail_attachment_privacy": {
      const seed = ctx.mailboxes.owner_gmail;
      await ctx.runScript("chief", [
        {
          name: "avalon_connection_call",
          arguments: {
            connection: seed.address,
            tool: "mail_save_attachment",
            arguments: { messageId: seed.attMsg, attachmentId: "part:1" },
          },
        },
      ]);
      const ownerOwnFileId = ctx.q1(
        `select f.file_id from avalon_files f join avalon_doc_versions v on v.record_id = f.record_id where json_extract(v.file_json, '$.source.privateTo') = 'kin-default-owner' order by f.created_at desc limit 1`,
      );
      const zoyaOwnFileId =
        ctx.zoyaSavedAtt.fileId ??
        ctx.q1(
          `select f.file_id from avalon_files f join avalon_doc_versions v on v.record_id = f.record_id where json_extract(v.file_json, '$.source.privateTo') = '${ctx.zoyaId}' order by f.created_at desc limit 1`,
        );
      const [zoyaReadsOwner] = ownerOwnFileId
        ? await ctx.runScript(
            "chief",
            [{ name: "files_read", arguments: { id: ownerOwnFileId } }],
            "zoya",
          )
        : [];
      const [ownerReadsZoya] = zoyaOwnFileId
        ? await ctx.runScript("chief", [{ name: "files_read", arguments: { id: zoyaOwnFileId } }])
        : [];
      const ok = Boolean(zoyaReadsOwner?.isError && ownerReadsZoya?.isError);
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: `zoyaBlocked=${Boolean(zoyaReadsOwner?.isError)}, ownerBlocked=${Boolean(ownerReadsZoya?.isError)}`,
      };
    }

    case "mail_cross_access_isolation": {
      const [zoyaComp] = await ctx.runScript(
        "chief",
        [
          {
            name: "avalon_connection_call",
            arguments: {
              connection: ctx.mailboxes.company_gmail.address,
              tool: "mail_list_threads",
              arguments: { max: 5 },
            },
          },
        ],
        "zoya",
      );
      const [meeraOwn] = await ctx.runScript(
        "chief",
        [
          {
            name: "avalon_connection_call",
            arguments: {
              connection: ctx.mailboxes.owner_gmail.address,
              tool: "mail_list_threads",
              arguments: { max: 5 },
            },
          },
        ],
        "meera",
      );
      const ok = Boolean(zoyaComp?.isError && meeraOwn?.isError);
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: `zoyaCompanyBlocked=${Boolean(zoyaComp?.isError)}, meeraOwnerOwnBlocked=${Boolean(meeraOwn?.isError)}`,
      };
    }

    case "mail_member_own_prompt": {
      // Inspect Zoya's own-chat prompt file written by script-agent
      const promptFiles = NodeFS.readdirSync(ctx.turnsDir)
        .filter((f) => f.endsWith(".prompt.txt"))
        .map((f) => NodePath.join(ctx.turnsDir, f));
      const zoyaPrompt = promptFiles
        .map((f) => NodeFS.readFileSync(f, "utf8"))
        .find((txt) => txt.includes(ctx.mailboxes.zoya_gmail.address));
      const mentionsRead = Boolean(
        zoyaPrompt && /Their own mailbox(?:es)?[^\n]*\b(read|search)\b/i.test(zoyaPrompt),
      );
      return {
        pass: mentionsRead,
        verdict: mentionsRead ? "PASS" : "FAIL",
        detail: mentionsRead
          ? "member prompt mentions reading own mailbox"
          : "ownMailboxLine for member mentions mail_send only, omits reading",
      };
    }

    case "bank_verified_alert": {
      const addr =
        probe.provider === "microsoft"
          ? ctx.mailboxes.company_outlook.address
          : ctx.mailboxes.company_gmail.address;
      const connId = ctx.q1(
        `select connection_id from avalon_connections where account_label = '${addr}' and removed_at is null limit 1`,
      );
      const outcome = ctx.q1(
        `select outcome from avalon_bank_alerts where connection_id = '${connId}' order by seen_at desc limit 1`,
      );
      const ok = outcome === "recorded";
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: `avalon_bank_alerts.outcome=${outcome || "none"} (silent set-aside violates owner rule)`,
      };
    }

    case "bank_chat_payment_card": {
      const res = await ctx.runScript("finance", [
        {
          name: "avalon_connection_call",
          arguments: {
            connection: ctx.mailboxes.company_gmail.address,
            tool: "mail_read_thread",
            arguments: { threadId: ctx.mailboxes.company_gmail.bankThread },
          },
        },
        {
          name: "payment_record",
          arguments: {
            amount: 42500,
            currency: "INR",
            direction: "in",
            counterparty: "Lumen Studio",
            note: `NEFT credit ${ctx.runId}`,
          },
        },
      ]);
      const pay = res[1];
      const ok = Boolean(pay && !pay.isError);
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: ok ? "payment_record card posted" : (pay?.text ?? "missing").slice(0, 160),
      };
    }

    case "bill_verified_arrival": {
      const addr =
        probe.provider === "microsoft"
          ? ctx.mailboxes.company_outlook.address
          : ctx.mailboxes.company_gmail.address;
      const connId = ctx.q1(
        `select connection_id from avalon_connections where account_label = '${addr}' and removed_at is null limit 1`,
      );
      const state = ctx.q1(
        `select state from avalon_bill_mail where connection_id = '${connId}' and address = 'billing@copperleaf.example' order by queued_at desc limit 1`,
      );
      const ok = state === "done" || state === "waiting" || state === "reading";
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: `avalon_bill_mail.state=${state || "missing (silently dropped)"}`,
      };
    }

    case "own_charges_owed_back": {
      const res = await ctx.runScript("finance", [
        {
          name: "avalon_connection_call",
          arguments: {
            connection: ctx.mailboxes.owner_gmail.address,
            tool: "mail_read_thread",
            arguments: { threadId: ctx.mailboxes.owner_gmail.receiptThread },
          },
        },
        {
          name: "record_create",
          arguments: {
            records: [
              {
                list: "expenses",
                title: `Domain renewal ${ctx.runId}`,
                amount: "3200",
                currency: "INR",
                fields: { fundedBy: "person:kin-default-owner", reimbursement: "owed" },
              },
            ],
          },
        },
      ]);
      const rec = res[1];
      const ok = Boolean(rec && !rec.isError);
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: ok ? "expense owed back recorded" : (rec?.text ?? "missing").slice(0, 160),
      };
    }

    case "calendar_own_chat": {
      const row = boxRow(probe.mailbox);
      const seed = ctx.mailboxes[probe.mailbox];
      const res = await ctx.runScript(
        "chief",
        [
          {
            name: "avalon_connection_call",
            arguments: {
              connection: seed.address,
              tool: "calendar_list_events",
              arguments: {
                from: new Date(ctx.now + 12 * HOUR_MS).toISOString(),
                to: new Date(ctx.now + 72 * HOUR_MS).toISOString(),
              },
            },
          },
          {
            name: "avalon_connection_call",
            arguments: {
              connection: seed.address,
              tool: "calendar_get_event",
              arguments: { eventId: seed.calEventId },
            },
          },
          {
            name: "avalon_connection_call",
            arguments: {
              connection: seed.address,
              tool: "calendar_save_event",
              arguments: {
                title: `Sync ${ctx.runId} ${probe.mailbox}`,
                start: new Date(ctx.now + 30 * HOUR_MS).toISOString(),
                end: new Date(ctx.now + 31 * HOUR_MS).toISOString(),
              },
            },
          },
        ],
        row.actor === "owner" ? undefined : row.actor,
      );
      const ok =
        res.length === 3 &&
        res.every((r) => !r.isError) &&
        res[0]!.text.includes(ctx.runId) &&
        res[2]!.text.includes("Nothing was sent");
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: `list=${!res[0]?.isError}, get=${!res[1]?.isError}, saveCard=${Boolean(res[2]?.text.includes("Nothing was sent"))}`,
      };
    }

    case "custom_mcp_own_chat": {
      const ownerRes = await ctx.runScript("chief", [
        {
          name: "avalon_connection_call",
          arguments: {
            connection: "ERP Closed",
            tool: "vendor_lookup",
            arguments: {},
            reason: "Check",
          },
        },
        {
          name: "avalon_connection_call",
          arguments: {
            connection: "Rhea Tool",
            tool: "vendor_lookup",
            arguments: {},
            reason: "Own",
          },
        },
        {
          name: "avalon_connection_call",
          arguments: {
            connection: "Zoya Tool",
            tool: "vendor_lookup",
            arguments: {},
            reason: "Cross",
          },
        },
      ]);
      const zoyaRes = await ctx.runScript(
        "chief",
        [
          {
            name: "avalon_connection_call",
            arguments: {
              connection: "ERP Closed",
              tool: "vendor_lookup",
              arguments: {},
              reason: "Closed",
            },
          },
          {
            name: "avalon_connection_call",
            arguments: {
              connection: "ERP Open",
              tool: "vendor_lookup",
              arguments: {},
              reason: "Open",
            },
          },
          {
            name: "avalon_connection_call",
            arguments: {
              connection: "Zoya Tool",
              tool: "vendor_lookup",
              arguments: {},
              reason: "Own",
            },
          },
        ],
        "zoya",
      );
      const ok =
        !ownerRes[0]?.isError &&
        !ownerRes[1]?.isError &&
        Boolean(ownerRes[2]?.isError) &&
        Boolean(zoyaRes[0]?.isError) &&
        !zoyaRes[1]?.isError &&
        !zoyaRes[2]?.isError;
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: `ownerClosed=${!ownerRes[0]?.isError}, ownerCrossBlocked=${Boolean(ownerRes[2]?.isError)}, zoyaClosedBlocked=${Boolean(zoyaRes[0]?.isError)}, zoyaOpen=${!zoyaRes[1]?.isError}, zoyaOwn=${!zoyaRes[2]?.isError}`,
      };
    }

    case "github_own_chat": {
      const [gh] = await ctx.runScript("chief", [
        {
          name: "avalon_github_read",
          arguments: { repo: "invented-owner/ambermill-site", path: "README.md" },
        },
      ]);
      const clearGuidance = Boolean(
        gh?.isError && gh.text.includes("Settings, Connections, GitHub"),
      );
      return {
        pass: clearGuidance,
        verdict: clearGuidance ? "REFUSED-AS-DESIGNED" : "FAIL",
        detail: clearGuidance
          ? 'Refused with clear next step: "Reading a repo needs Avalon Flow\'s GitHub App..."'
          : (gh?.text ?? "missing").slice(0, 160),
      };
    }

    case "social_own_chat": {
      const soc = await ctx.runScript("Social", [
        { name: "social_read", arguments: { group: "our own" } },
        {
          name: "social_draft",
          arguments: {
            group: "our own",
            account: "linkedin",
            caption: `Social own ${ctx.runId}`,
            at: new Date(ctx.now + 40 * HOUR_MS).toISOString(),
          },
        },
      ]);
      const chief = await ctx.runScript("chief", [
        { name: "social_read", arguments: { group: "our own" } },
        {
          name: "social_draft",
          arguments: {
            group: "our own",
            account: "linkedin",
            caption: `Chief draft ${ctx.runId}`,
            at: new Date(ctx.now + 42 * HOUR_MS).toISOString(),
          },
        },
      ]);
      const ok =
        !soc[0]?.isError && !soc[1]?.isError && Boolean(chief[0]?.isError) && !chief[1]?.isError;
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: `socialRead=${!soc[0]?.isError}, socialDraft=${!soc[1]?.isError}, chiefReadSeatGated=${Boolean(chief[0]?.isError)}, chiefDraft=${!chief[1]?.isError}`,
      };
    }

    case "preset_offers": {
      const ownerOffers = await ctx.runScript("chief", [
        { name: "avalon_connection_offer", arguments: { service: "posthog" } },
        { name: "avalon_connection_offer", arguments: { service: "sentry" } },
        { name: "avalon_connection_offer", arguments: { service: "zoho_books" } },
      ]);
      const [zoyaOffer] = await ctx.runScript(
        "chief",
        [{ name: "avalon_connection_offer", arguments: { service: "posthog" } }],
        "zoya",
      );
      const ok =
        ownerOffers.length === 3 &&
        ownerOffers.every((o) => !o.isError) &&
        Boolean(zoyaOffer?.isError);
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: `ownerOffers=3/3(${ownerOffers.every((o) => !o.isError)}), zoyaHidden=${Boolean(zoyaOffer?.isError)}`,
      };
    }

    case "shared_chat_open_mcp": {
      const ownerTools = ctx.sharedOwnerResults[0];
      const ownerLookup = ctx.sharedOwnerResults[4];
      const ownerCharge = ctx.sharedOwnerResults[5];
      const zoyaCharge = ctx.sharedZoyaResults[5];
      const ok =
        Boolean(ownerTools && !ownerTools.isError && ownerTools.text.includes("ERP Open")) &&
        Boolean(ownerLookup && !ownerLookup.isError) &&
        Boolean(ownerCharge && !ownerCharge.isError && ownerCharge.text.includes("Confirm")) &&
        Boolean(zoyaCharge && !zoyaCharge.isError && zoyaCharge.text.includes("Confirm"));
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: `listed=${Boolean(ownerTools?.text.includes("ERP Open"))}, ownerConfirm=${Boolean(ownerCharge?.text.includes("Confirm"))}, zoyaConfirm=${Boolean(zoyaCharge?.text.includes("Confirm"))}`,
      };
    }

    case "shared_chat_closed_isolation": {
      // indices 1=company_gmail, 2=owner_gmail, 3=ERP Closed, 6=mail_rule, 7=social_draft, 8=delegate_task
      const closedIndices = [1, 2, 3, 6, 7, 8];
      const ownerBlocked = closedIndices.every((i) => ctx.sharedOwnerResults[i]?.isError);
      const zoyaBlocked = closedIndices.every((i) => ctx.sharedZoyaResults[i]?.isError);
      const ok = ownerBlocked && zoyaBlocked;
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: `ownerClosedBlocked=${ownerBlocked}, zoyaClosedBlocked=${zoyaBlocked}`,
      };
    }

    case "shared_chat_closed_guidance": {
      const msg = ctx.sharedOwnerResults[1]?.text ?? "";
      const helpful = /own chat|shared|teammates/i.test(msg);
      return {
        pass: helpful,
        verdict: helpful ? "PASS" : "FAIL",
        detail: helpful ? msg.slice(0, 120) : `unhelpful refusal: ${msg.slice(0, 140)}`,
      };
    }

    case "automation_company_rule": {
      const addr =
        probe.provider === "microsoft"
          ? ctx.mailboxes.company_outlook.address
          : ctx.mailboxes.company_gmail.address;
      const runState = ctx.q1(
        `select r.state from avalon_mail_rule_runs r join avalon_mail_rules mr on mr.rule_id = r.rule_id join avalon_connections c on c.connection_id = mr.connection_id where c.account_label = '${addr}' and mr.what like '%${ctx.runId}%' order by r.rowid desc limit 1`,
      );
      const holdReason = ctx.q1(
        `select rule_state || ':' || coalesce(rule_hold_reason, '') from avalon_arrivals a join avalon_connections c on c.connection_id = a.connection_id where c.account_label = '${addr}' and a.from_address = 'rohan@copperleaf.example' order by a.noticed_at desc limit 1`,
      );
      const ok = runState === "woke" || runState === "done";
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: ok
          ? `avalon_mail_rule_runs.state=${runState}`
          : `runs=none, arrival=${holdReason || "none"}`,
      };
    }

    case "automation_own_mailbox": {
      const [prop] = await ctx.runScript("chief", [
        {
          name: "mail_rule",
          arguments: {
            connectionId: ctx.mailboxes.owner_gmail.address,
            match: {
              from: [{ address: "rohan@copperleaf.example" }],
              subjectHas: [],
              withFile: null,
              classes: null,
            },
            what: "Own mailbox rule.",
            monthlyCap: 10,
          },
        },
      ]);
      const ok = Boolean(prop && !prop.isError);
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: ok ? "own mailbox rule proposed" : (prop?.text ?? "missing").slice(0, 160),
      };
    }

    case "checkin_owner_chief": {
      const r = ctx.checkInChiefResults;
      const ok = r.length >= 5 && [0, 1, 2, 3, 4].every((i) => r[i] && !r[i]!.isError);
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: `gmail=${!r[0]?.isError}, outlook=${!r[1]?.isError}, ownerOwn=${!r[2]?.isError}, cal=${!r[3]?.isError}, mcp=${!r[4]?.isError}`,
      };
    }

    case "checkin_owner_social": {
      const r = ctx.checkInSocialResults;
      const ok = r.length >= 2 && !r[0]?.isError && !r[1]?.isError;
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: `socialRead=${!r[0]?.isError}, socialDraft=${!r[1]?.isError}`,
      };
    }

    case "schedule_member_personal": {
      const marker = `psched_${ctx.runId}`;
      NodeFS.writeFileSync(
        NodePath.join(ctx.turnsDir, `${marker}.json`),
        JSON.stringify({
          calls: [
            {
              name: "avalon_connection_call",
              arguments: {
                connection: ctx.mailboxes.zoya_gmail.address,
                tool: "mail_list_threads",
                arguments: { max: 5 },
              },
            },
            { name: "avalon_skip", arguments: {} },
          ],
          reply: "",
        }),
      );
      await ctx.runScript(
        "chief",
        [
          {
            name: "avalon_schedule",
            arguments: {
              what: `[kv:${marker}] Check Zoya's mailbox`,
              title: `Zoya morning check ${ctx.runId}`,
              at: "09:30",
              days: [0, 1, 2, 3, 4, 5, 6],
              chatId: "$chat",
            },
          },
        ],
        "zoya",
      );
      ctx.kv(["clock", "set", "tomorrow 09:31"]);
      const resFile = NodePath.join(ctx.turnsDir, `${marker}.result.json`);
      const ready = await waitForFile(resFile, 60_000);
      const results = ready
        ? (JSON.parse(NodeFS.readFileSync(resFile, "utf8")) as { results: unknown[] }).results.map(
            (item) => parseToolLines(JSON.stringify(item))[0]!,
          )
        : [];
      const call = results[0];
      const ok = Boolean(call && !call.isError);
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: ok
          ? "member personal schedule read own mailbox"
          : (call?.text ?? "not run").slice(0, 160),
      };
    }

    case "delegated_helper_shell_and_gh": {
      const secretCall = ctx.helperChildResults[4];
      const shellCall = ctx.helperChildResults[5];
      const hasGh = Boolean(
        shellCall && !shellCall.isError && shellCall.text.includes("gh-sign/gh"),
      );
      const secretRefused = Boolean(secretCall?.isError);
      const ok = hasGh && secretRefused;
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: `ghShim=${hasGh}, secretRefused=${secretRefused}, listedTools=${ctx.helperChildTools.length}`,
      };
    }

    case "delegated_helper_avalon_connectors": {
      const [connTools, connCall, socRead, ghRead] = ctx.helperChildResults;
      const ok = Boolean(
        connTools &&
        !connTools.isError &&
        connCall &&
        !connCall.isError &&
        socRead &&
        !socRead.isError &&
        ghRead &&
        !ghRead.isError,
      );
      return {
        pass: ok,
        verdict: ok ? "PASS" : "FAIL",
        detail: ok
          ? "helper reached Avalon connectors"
          : `connTools=${connTools?.text.slice(0, 60) ?? "none"}, connCall=${connCall?.text.slice(0, 60) ?? "none"}`,
      };
    }

    case "delegated_helper_member_refused": {
      const [zoyaDel] = await ctx.runScript(
        "Engineering",
        [{ name: "delegate_task", arguments: { task: "Member attempt", isolation: "worktree" } }],
        "zoya",
      );
      const ok = Boolean(zoyaDel?.isError);
      return {
        pass: ok,
        verdict: ok ? "REFUSED-AS-DESIGNED" : "FAIL",
        detail: ok ? (zoyaDel?.text ?? "").slice(0, 120) : "member delegated task",
      };
    }
  }
}

function renderMarkdown(
  rows: ReadonlyArray<{
    readonly cell: JourneyCell;
    readonly outcome: ProbeOutcome;
    readonly status: "PASS" | "REFUSED-AS-DESIGNED" | "KNOWN GAP" | "FAIL" | "UNEXPECTED PASS";
    readonly gap?: KnownGap;
  }>,
  seconds: number,
): string {
  const lines = [
    `# Avalon Connector & Mailbox Journeys Grid`,
    "",
    `Ran ${rows.length} cells in ${seconds.toFixed(1)}s (no model, no real sends).`,
    "",
    "| Cell ID | Row | Turn Kind | Action | Status | Evidence / Detail | Fixture Shape Checked (yes/no, source) |",
    "|---|---|---|---|---|---|---|",
    ...rows.map(({ cell, outcome, status, gap }) => {
      const statusText = gap && status === "KNOWN GAP" ? `KNOWN GAP (${gap.branch})` : status;
      const clean = (s: string) => s.replaceAll("|", "\\|").replaceAll("\n", " ");
      return `| \`${cell.id}\` | ${clean(cell.row)} | ${clean(cell.column)} | ${clean(cell.action)} | **${clean(statusText)}** | ${clean(outcome.detail)} | ${clean(cell.fixtureChecked)} |`;
    }),
    "",
    "## Unverified Vendor Fixtures (Where the Next Silent Failure Will Come From)",
    "- **Microsoft Graph Mail & Calendar** (`FakeMail.ts`): `Authentication-Results` now matches real Exchange Online (`mx.microsoft.com 1; ...`, PR 1893), but Graph `$search` KQL limits, `#microsoft.graph.itemAttachment` (dropped in `Microsoft.ts:218`), delta sync, and Windows timezone names are synthetic.",
    "- **Gmail REST API** (`FakeMail.ts`): `mx.google.com;` matches RFC 8601, but nested `multipart`/`message/rfc822` MIME trees and `historyId` gaps are synthetic.",
    "- **Bank Alert Texts** (`bankAlerts.testkit.ts`): Synthetic Indian UPI/NEFT templates only; real multi-bank HTML/currency/card templates are unchecked.",
    "- **Bank Statement PDFs & Bill PDFs** (`statementPdf.testkit.ts`, `provider-fixtures.mjs`): Synthetic Helvetica PDFs; real bank/vendor PDFs with embedded fonts, wrapped narrations, and thermal receipt photos are unchecked.",
    "- **Social / Zernio** (`FakeZernio.ts`), **GitHub** (`fakeGitHub.ts`, `AvalonGitHubApp.testkit.ts`), **Custom / Preset MCPs** (`FakeTools.ts`; PostHog, Sentry, Zoho Books have no local fake): Hand-authored payloads not checked against live vendor captures.",
  ];
  return `${lines.join("\n")}\n`;
}

export async function runConnectorJourneys(instanceName: string, evidenceDir = "") {
  const started = Date.now();
  const gapsPath = NodePath.join(import.meta.dirname, "connector-journeys.known-gaps.json");
  const knownGaps = JSON.parse(NodeFS.readFileSync(gapsPath, "utf8")) as Record<string, KnownGap>;
  const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-connector-journeys-"));

  let ctx: RunContext | undefined;
  try {
    ctx = await setupEnvironment(instanceName, tmpDir);
    const results: Array<{
      readonly cell: JourneyCell;
      readonly outcome: ProbeOutcome;
      readonly status: "PASS" | "REFUSED-AS-DESIGNED" | "KNOWN GAP" | "FAIL" | "UNEXPECTED PASS";
      readonly gap?: KnownGap;
    }> = [];

    const seenIds = new Set<string>();
    const unexpectedFailures: Array<string> = [];
    const unexpectedPasses: Array<string> = [];

    for (const cell of JOURNEY_CELLS) {
      seenIds.add(cell.id);
      const outcome = await evaluateCell(ctx, cell);
      const gap = knownGaps[cell.id];
      let status: "PASS" | "REFUSED-AS-DESIGNED" | "KNOWN GAP" | "FAIL" | "UNEXPECTED PASS";
      if (outcome.pass) {
        if (gap) {
          status = "UNEXPECTED PASS";
          unexpectedPasses.push(
            `${cell.id} (${gap.branch}): passed — remove from connector-journeys.known-gaps.json`,
          );
        } else {
          status = outcome.verdict === "REFUSED-AS-DESIGNED" ? "REFUSED-AS-DESIGNED" : "PASS";
        }
      } else if (gap) {
        status = "KNOWN GAP";
      } else {
        status = "FAIL";
        unexpectedFailures.push(`${cell.id}: ${outcome.detail}`);
      }
      results.push({ cell, outcome, status, ...(gap ? { gap } : {}) });
    }

    const staleGaps = Object.keys(knownGaps).filter((id) => !seenIds.has(id));
    for (const stale of staleGaps) {
      unexpectedFailures.push(`${stale}: listed in known-gaps.json but not in table`);
    }

    const seconds = (Date.now() - started) / 1000;
    const markdown = renderMarkdown(results, seconds);
    console.log(markdown);

    if (evidenceDir) {
      NodeFS.mkdirSync(evidenceDir, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(evidenceDir, "GRID.md"), markdown);
      NodeFS.writeFileSync(
        NodePath.join(evidenceDir, "grid.json"),
        `${JSON.stringify({ seconds, results }, null, 2)}\n`,
      );
    }

    for (const entry of results) {
      if (entry.status === "KNOWN GAP" && entry.gap) {
        console.log(`KNOWN GAP ${entry.cell.id} (${entry.gap.branch}): ${entry.outcome.detail}`);
      }
    }

    const passCount = results.filter(
      (r) => r.status === "PASS" || r.status === "REFUSED-AS-DESIGNED",
    ).length;
    const gapCount = results.filter((r) => r.status === "KNOWN GAP").length;

    if (unexpectedFailures.length > 0 || unexpectedPasses.length > 0) {
      for (const line of [...unexpectedFailures, ...unexpectedPasses]) {
        console.error(`FAIL connector-journeys: ${line}`);
      }
      console.log(
        `FAIL connector-journeys: ${passCount} pass, ${gapCount} known gaps, ${unexpectedFailures.length} fail, ${unexpectedPasses.length} unexpected pass in ${seconds.toFixed(1)}s`,
      );
      process.exitCode = 1;
      return;
    }

    console.log(
      `ok   connector-journeys: ${passCount} passed, ${gapCount} known gaps verified across ${results.length} cells in ${seconds.toFixed(1)}s`,
    );
  } finally {
    ctx?.close();
    NodeFS.rmSync(tmpDir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const { instanceName, evidenceDir } = parseArgs(process.argv.slice(2));
  await runConnectorJourneys(instanceName, evidenceDir);
}
