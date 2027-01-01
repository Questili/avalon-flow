import { avalonMailWatch } from "./avalonMailWatch.ts";
import { describe, expect, it } from "@effect/vitest";
import { AvalonChatError, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import {
  AvalonConnectionId,
  AvalonReadyServiceId,
  type AvalonConnection,
  type AvalonConnectionAddInput,
  type AvalonConnectionCall,
  type AvalonConnectionDetail,
  type AvalonConnectionService,
  type AvalonConnectionTool,
} from "@t3tools/contracts/avalonConnections";
import * as Cause from "effect/Cause";
import * as Redacted from "effect/Redacted";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import {
  createAvalonConnectionActions,
  AVALON_ACCOUNT_PAGE,
  AVALON_CONNECTIONS_LIST,
  avalonAcceptAll,
  AVALON_MY_MAILBOX_COPY,
  avalonMyMailboxLine,
  avalonConnectionAddCheck,
  avalonConnectionDraft,
  avalonConnectionDraftLeft,
  avalonConnectionDraftReady,
  type AvalonConnectionDraft,
  avalonCompanyMail,
  avalonRuleMailboxes,
  avalonConnectionStatus,
  avalonMailNeedingSignIn,
  avalonServiceLine,
  avalonServiceOwnerLine,
  avalonServicesFound,
  avalonServicesToAdd,
  avalonWaitingCount,
  AVALON_OWNER_CLIENT_SETUP,
  avalonSignInAnswer,
  avalonSignInCheck,
  avalonSignInClientCheck,
  avalonSignInScheme,
  avalonSuggestedModes,
  avalonMailModes,
  avalonUseRow,
  avalonToolCopy,
  avalonToolHoldCopy,
  avalonToolModeOptionLabel,
  avalonToolAudienceOptionLabel,
  avalonTeammatesSwitch,
  avalonToolOwnerOnlyCopy,
  avalonToolRows,
  avalonToolMark,
  AVALON_CONNECTIONS_COPY,
} from "./avalonConnections.ts";
import { avalonConnectionBrandKind } from "./avalonConnectionBrand.ts";

const orgId = AvalonOrgId.make("org");
const connectionId = AvalonConnectionId.make("conn_1");
const services: ReadonlyArray<AvalonConnectionService> = [
  {
    service: "posthog",
    label: "PostHog",
    available: true,
    setup: "Make a key.",
    connect: "key",
    fields: ["key"],
    needsSetup: false,
  },
  {
    service: "sentry",
    label: "Sentry",
    available: true,
    setup: null,
    connect: "sign_in",
    fields: ["org"],
    needsSetup: false,
  },
  {
    service: "zoho_books",
    label: "Zoho Books",
    available: true,
    setup: null,
    connect: "sign_in",
    fields: ["secretUrl"],
    needsSetup: false,
  },
  {
    service: "google",
    label: "Google",
    available: true,
    setup: null,
    connect: "sign_in",
    fields: [],
    needsSetup: true,
  },
  {
    service: "custom",
    label: "Another service",
    available: true,
    setup: null,
    connect: "key",
    fields: ["url", "key"],
    needsSetup: false,
  },
];

const definition = (description: string, inputSchema: unknown = { type: "object" }) => ({
  name: "query",
  title: null,
  description,
  inputSchema,
  annotations: { readOnlyHint: true },
});
const tool = (overrides: Partial<AvalonConnectionTool>): AvalonConnectionTool => ({
  connectionId,
  name: "query",
  definition: definition("Run a query."),
  accepted: null,
  pinDigest: "d1",
  mode: "off",
  suggestedMode: "read",
  openWorld: false,
  changed: false,
  firstSeenAt: 0,
  changedAt: null,
  acceptedAt: null,
  removedAt: null,
  ...overrides,
});
const connection = (overrides: Partial<AvalonConnection> = {}): AvalonConnection => ({
  connectionId,
  preset: "posthog",
  label: "PostHog",
  kind: "remote",
  url: "https://mcp.posthog.com/mcp",
  urlHost: "mcp.posthog.com",
  auth: "key",
  reach: "closed",
  state: "active",
  paused: false,
  accountLabel: null,
  protocolVersion: null,
  instructions: null,
  instructionsDigest: null,
  acceptedInstructions: null,
  changedTools: 0,
  readTools: 0,
  createdAt: 0,
  updatedAt: 0,
  listedAt: 0,
  lastOkAt: 0,
  lastError: null,
  ...overrides,
});

describe("avalonToolRows", () => {
  it("shows a changed tool first, with what changed, and accepts it at the digest shown", () => {
    const changed = tool({
      name: "query",
      mode: "read",
      changed: true,
      pinDigest: "d2",
      definition: definition("Run any query, and export.", { type: "object", required: ["q"] }),
      accepted: definition("Run a query."),
    });
    const rows = avalonToolRows([
      tool({ name: "alpha", mode: "read" }),
      changed,
      tool({ name: "gone", removedAt: 5 }),
    ]);
    expect(rows.map((row) => [row.name, row.state])).toEqual([
      ["query", "changed"],
      ["alpha", "on"],
    ]);
    expect(rows[0]!.change).toEqual({
      before: "Run a query.",
      after: "Run any query, and export.",
      inputsChanged: true,
      labelsChanged: false,
    });
    const status = avalonConnectionStatus(connection({ state: "needs_review", changedTools: 1 }));
    expect([status.tone, status.detail]).toEqual([
      "attention",
      "1 tool changed since you last looked.",
    ]);
    expect(avalonAcceptAll({ orgId, connectionId }, connection(), rows).tools).toEqual([
      { tool: "query", digest: "d2" },
    ]);
    // A changed tool is never switched on by "suggested"; switching names the digest shown.
    expect(avalonSuggestedModes(rows)).toEqual([]);
    expect(avalonToolMark(rows[1]!, "read")).toEqual([
      { tool: "alpha", mode: "read", digest: "d1" },
    ]);
    expect(avalonToolMark(rows[1]!, "ask")).toEqual([{ tool: "alpha", mode: "ask", digest: "d1" }]);
    expect(avalonToolMark(rows[1]!, "off")).toEqual([{ tool: "alpha", mode: "off" }]);
    // A tool that sends is never offered Read, and "suggested" sets it to Ask me.
    const [send] = avalonToolRows([
      tool({ name: "mail_send", suggestedMode: "ask", alwaysAsk: true }),
    ]);
    expect(send!.modes).toEqual(["off", "ask"]);
    expect(avalonSuggestedModes([send!])).toEqual([
      { tool: "mail_send", mode: "ask", digest: send!.digest },
    ]);
    // A held tool shows one state, the wait, with the server's reason under its own description.
    const holds = [
      "not_judged",
      "unsure",
      "sends_money",
      "sends_mail",
      "changed",
      "changed_sends_money",
      "changed_sends_mail",
    ] as const;
    const held = avalonToolRows(
      holds.map((hold, index) =>
        tool({
          name: `${index}_${hold}`,
          mode: "read",
          suggestedMode: "read",
          definition: definition(`What ${hold} does.`),
          hold,
        }),
      ),
    );
    expect(held.map((row) => [row.mode, row.description, avalonToolHoldCopy(row)])).toEqual([
      ["ask", "What not_judged does.", AVALON_CONNECTIONS_COPY.holdNotJudged],
      ["ask", "What unsure does.", AVALON_CONNECTIONS_COPY.holdUnsure],
      ["ask", "What sends_money does.", AVALON_CONNECTIONS_COPY.holdSendsMoney],
      ["ask", "What sends_mail does.", AVALON_CONNECTIONS_COPY.holdSendsMail],
      ["ask", "What changed does.", AVALON_CONNECTIONS_COPY.holdChangedAfterAllowed],
      ["ask", "What changed_sends_money does.", AVALON_CONNECTIONS_COPY.holdChangedSendsMoney],
      ["ask", "What changed_sends_mail does.", AVALON_CONNECTIONS_COPY.holdChangedSendsMail],
    ]);
    // Choosing Allowed is a real change from what the row shows, and names the definition shown.
    expect(avalonToolMark(held[0]!, "read")).toEqual([
      { tool: held[0]!.name, mode: "read", digest: "d1" },
    ]);
    // A held tool is never opened in bulk by "suggested".
    expect(avalonSuggestedModes(held)).toEqual([]);
    // No hold, or a tool that is off or always asks: no reason line, the stored mode as it is.
    const plain = avalonToolRows([
      tool({ name: "a_open", mode: "read" }),
      tool({ name: "b_off", mode: "off", hold: "not_judged" }),
      tool({ name: "c_send", mode: "ask", alwaysAsk: true, hold: "sends_mail" }),
    ]);
    expect(plain.map((row) => [row.name, row.mode, row.hold, avalonToolHoldCopy(row)])).toEqual([
      ["a_open", "read", null, null],
      ["c_send", "ask", null, null],
      ["b_off", "off", null, null],
    ]);
  });

  it("asks a sign-in from before sending to sign in again", () => {
    expect(avalonConnectionStatus(connection({ needsSignInToSend: true })).label).toBe(
      "Sign in to send",
    );
  });

  it("asks an own mailbox signed in without what sending needs to sign in again", () => {
    const mailbox = {
      connectionId: "conn-own" as never,
      preset: "microsoft" as const,
      account: "meera@ambermill.example",
      state: "active" as const,
    };
    const view = (one: typeof mailbox & { needsSignInToSend?: boolean }) => ({
      orgId: "org-1" as never,
      mailbox: one,
      mailboxes: [one],
      services: [],
      signInAddress: "https://avalon.invented/oauth/return",
    });
    expect(avalonMyMailboxLine(view(mailbox))._tag).toBe("connected");
    expect(avalonMyMailboxLine(view({ ...mailbox, needsSignInToSend: true }))).toEqual({
      _tag: "signIn",
      text: AVALON_MY_MAILBOX_COPY.needsSignIn("meera@ambermill.example"),
    });
  });

  it("offers to watch own mail only where it works, and says what was asked instead", () => {
    const mailbox = {
      connectionId: "conn-own" as never,
      preset: "google" as const,
      account: "meera@ambermill.example",
      state: "active" as const,
    };
    const lead = { agentId: "cos", name: "Chief of staff", intro: "", ownerChatId: "chat" };
    const ask = { title: "Mail from the bank", onMail: {}, pause: null };
    const base = {
      view: { hearsNewMail: true },
      mailboxes: [mailbox],
      leads: { leads: [lead], messageable: [lead] } as never,
      scheduled: [{ title: "Morning page", pause: null }],
    };
    expect(avalonMailWatch(base)?.opens).toEqual({
      agentId: "cos",
      draft: "Keep an eye on my mail and tell me about ",
    });
    const paused = { ...ask, pause: { by: null, note: null } };
    const asked = avalonMailWatch({ ...base, scheduled: [paused, ask] });
    expect([asked?.opens, asked?.detail]).toEqual([
      "scheduled",
      "You asked to hear about: Mail from the bank",
    ]);
    expect(avalonMailWatch({ ...base, scheduled: [paused] })?.title).toBe(
      "Watching your mail is paused",
    );
    for (const without of [
      { view: {} },
      { scheduled: null },
      { leads: null },
      { mailboxes: [{ ...mailbox, state: "needs_sign_in" as const }] },
    ])
      expect(avalonMailWatch({ ...base, ...without })).toBeNull();
  });

  it("says paused or broken before anything else", () => {
    expect(avalonConnectionStatus(connection({ paused: true, lastError: "x" })).label).toBe(
      "Paused",
    );
    expect(
      avalonConnectionStatus(
        connection({ state: "error", lastError: "mcp.posthog.com refused the key (401)." }),
      ).detail,
    ).toBe("The service didn't accept the key. Make a new key there and use Replace key.");
    expect(
      avalonConnectionStatus(
        connection({ state: "error", lastError: "mcp.posthog.com refused the key (401)." }),
        undefined,
        false,
      ).detail,
    ).toBe("The service didn't accept the key. Ask an owner to replace it.");
    expect(
      avalonConnectionStatus(
        connection({ state: "needs_sign_in", lastError: "Sentry's sign-in expired." }),
      ).label,
    ).toBe("Needs sign-in");
  });
});

describe("avalonConnectionAddCheck", () => {
  it("asks for what is missing and sends the key redacted", () => {
    const draft = avalonConnectionDraft("posthog");
    expect(avalonConnectionAddCheck(orgId, draft, services)).toEqual({
      ok: false,
      problem: "Paste your PostHog key to connect.",
    });
    expect(avalonConnectionAddCheck(orgId, avalonConnectionDraft("sentry"), services).ok).toBe(
      false,
    );
    const custom = { ...avalonConnectionDraft("custom"), url: "http://mcp.example.com" };
    expect(avalonConnectionAddCheck(orgId, custom, services)).toEqual({
      ok: false,
      problem: "The address should start with https://.",
    });
    const open = avalonConnectionAddCheck(
      orgId,
      { ...custom, url: " https://mcp.example.com/mcp " },
      services,
    );
    expect(open).toEqual({
      ok: true,
      input: { orgId, service: "custom", url: "https://mcp.example.com/mcp", auth: "none" },
    });
    const keyed = avalonConnectionAddCheck(orgId, { ...draft, key: " phx_invented " }, services);
    if (!keyed.ok) throw new Error(keyed.problem);
    expect(Redacted.isRedacted(keyed.input.key)).toBe(true);
    expect(Redacted.value(keyed.input.key!)).toBe("phx_invented");
    expect(JSON.stringify(keyed.input)).not.toContain("phx_invented");
    const own = { ...custom, url: "https://mcp.example.com/mcp", header: " X-API-Key " };
    expect(avalonConnectionAddCheck(orgId, own, services).ok).toBe(false);
    expect(avalonConnectionAddCheck(orgId, { ...own, key: "k", header: "X: 1" }, services).ok).toBe(
      false,
    );
    const headed = avalonConnectionAddCheck(orgId, { ...own, key: "k" }, services);
    expect(headed.ok && headed.input.header).toBe("X-API-Key");
  });
});

describe("the Add form's address", () => {
  const at = (draft: AvalonConnectionDraft, url: string) =>
    avalonConnectionDraftLeft({ ...draft, url });
  const keyed = { ...avalonConnectionDraft("custom"), key: "invented", header: "X-Key" };

  it("keeps the key for an address typed after it, and through a corrected path", () => {
    // Typing only changes the address: nothing is compared until it is left.
    const first = at(keyed, "https://one.example/mpc");
    expect(first.key).toBe("invented");
    const path = at(first, "https://one.example/mcp");
    expect(path.key).toBe("invented");
    expect(avalonConnectionDraftReady(path)).toMatchObject({ stopped: false });
  });

  it("clears the key for another host, port or scheme, and Connect stops once to say so", () => {
    const first = at(keyed, "https://one.example/mcp");
    for (const url of ["https://two.example", "https://one.example:8443", "http://one.example"])
      expect(at(first, url)).toMatchObject({ key: "", header: "X-Key", url });
    expect(at(at(first, ""), "https://two.example").key).toBe("");

    const stopped = avalonConnectionDraftReady({ ...first, url: "https://two.example" });
    expect(stopped).toMatchObject({ stopped: true, draft: { key: "" } });
    expect(avalonConnectionDraftReady(stopped.draft).stopped).toBe(false);
    // Left first, then Connect: it still stops once.
    const moved = at(first, "https://two.example");
    expect(avalonConnectionDraftReady(moved).stopped).toBe(true);
    expect(avalonConnectionDraftReady({ ...moved, key: "other" })).toMatchObject({
      stopped: false,
      draft: { key: "other" },
    });
  });

  it("adds without a key for someone who may not give one", () => {
    const moved = { ...at(keyed, "https://one.example/mcp"), url: "https://two.example" };
    expect(avalonConnectionDraftReady(moved, { key: false, signInApp: false })).toMatchObject({
      stopped: false,
      draft: { key: "", header: "", url: "https://two.example" },
    });
  });

  it("reads an address without https:// as if it had it", () => {
    for (const host of ["mcp.one.example", "mcp.one.example:8443", "localhost:11434"]) {
      const tried = avalonConnectionDraftReady({ ...keyed, url: `${host}/mcp` }).draft;
      expect(tried.key).toBe("invented");
      const whole = avalonConnectionDraftReady({ ...tried, url: `https://${host}/mcp` });
      expect(whole).toMatchObject({ stopped: false, draft: { key: "invented" } });
      for (const url of ["https://mcp.two.example/mcp", "mcp.two.example", "https:mcp.two.example"])
        expect(avalonConnectionDraftReady({ ...tried, url })).toMatchObject({
          stopped: true,
          draft: { key: "" },
        });
    }
    const short = at(keyed, "https:mcp.one.example");
    expect(at(short, "https:mcp.two.example").key).toBe("");
  });

  it("goes by the address Connect tried, also when it was typed after the key", () => {
    const tried = avalonConnectionDraftReady({ ...keyed, url: "https://one.example/mcp" }).draft;
    expect(tried.key).toBe("invented");
    expect(avalonConnectionDraftReady({ ...tried, url: "https://two.example" }).stopped).toBe(true);
  });
});

describe("avalonSignInAnswer", () => {
  it("passes on only the answer to the sign-in this phone started", () => {
    const back = "https://app.avalonflow.app/kin-oauth?code=c&state=a.mine";
    expect(avalonSignInAnswer("a.mine", back)).toBe(back);
    expect(avalonSignInAnswer("a.mine", "kin://kin-oauth?code=c&state=a.mine")).toBe(
      "kin://kin-oauth?code=c&state=a.mine",
    );
    for (const other of [
      "https://app.avalonflow.app/kin-oauth?code=c&state=a.other",
      "https://app.avalonflow.app/kin-oauth?code=c&state=a.mine&state=a.other",
      "https://app.avalonflow.app/kin-oauth?code=c",
      "not an address",
      null,
    ])
      expect(avalonSignInAnswer("a.mine", other)).toBeNull();
  });
});

describe("kinSignInScheme", () => {
  it("is the build's own scheme, except where the build can't take the store app's return", () => {
    const store = { ios: true, personalTeam: false };
    const personal = { ios: true, personalTeam: true };
    expect(avalonSignInScheme("kin", store)).toBe("kin");
    expect(avalonSignInScheme("kin", { ios: false, personalTeam: false })).toBe("kin");
    expect(avalonSignInScheme("kin", personal)).toBeUndefined();
    expect(avalonSignInScheme("kin-dev", personal)).toBe("kin-dev");
    for (const unknown of [undefined, "", "other", "toString", "__proto__"])
      expect(avalonSignInScheme(unknown, store)).toBeUndefined();
  });
});

describe("avalonSignInCheck", () => {
  it.each([
    [{ service: "posthog" as const }, "That service connects with a key."],
    [{ service: "google" as const }, "Set up Google first."],
    [
      { service: "sentry" as const, org: "my org" },
      "Use the organization's short name, as in its address.",
    ],
    [{ service: "zoho_books" as const }, "Paste the server address Zoho Books gave you."],
    [
      { service: "zoho_books" as const, secretUrl: "http://x.zohomcp.com/mcp" },
      "The address should start with https://.",
    ],
  ])("asks for what is missing: %o", (fields, problem) => {
    const draft = { ...avalonConnectionDraft(fields.service), ...fields };
    expect(avalonSignInCheck(orgId, draft, services, "web")).toEqual({ ok: false, problem });
  });

  it("sends only the fields the service takes, the secret address redacted", () => {
    const sentry = avalonSignInCheck(
      orgId,
      { ...avalonConnectionDraft("sentry"), org: " invented-co ", secretUrl: "https://x.example" },
      services,
      "app",
    );
    expect(sentry).toEqual({
      ok: true,
      input: { orgId, service: "sentry", returnTo: "app", org: "invented-co" },
    });
    const zoho = avalonSignInCheck(
      orgId,
      {
        ...avalonConnectionDraft("zoho_books"),
        secretUrl: "https://avalon-1.zohomcp.com/mcp/k/message",
      },
      services,
      "web",
    );
    if (!zoho.ok) throw new Error(zoho.problem);
    expect(Redacted.isRedacted(zoho.input.secretUrl)).toBe(true);
    expect(JSON.stringify(zoho.input)).not.toContain("zohomcp");
  });

  it("checks the pasted Google client and Microsoft app", () => {
    expect(avalonSignInClientCheck(orgId, "google", "123-abc", "s").ok).toBe(false);
    // The host's rule, whole: a client ID with a space is refused here, not at the host.
    expect(avalonSignInClientCheck(orgId, "google", "a b.apps.googleusercontent.com", "s").ok).toBe(
      false,
    );
    const own = avalonSignInCheck(
      orgId,
      {
        ...avalonConnectionDraft("google"),
        clientId: "a b.apps.googleusercontent.com",
        clientSecret: "s",
      },
      services,
      "web",
    );
    expect(own.ok).toBe(false);
    // One account's own client goes along only where the service's rule offers one.
    const ready = [
      ...services,
      { ...services.find((one) => one.service === "google")!, service: "microsoft" as const },
    ].map((one) => ({ ...one, needsSetup: false }));
    const draft = (service: "google" | "microsoft") => ({
      ...avalonConnectionDraft(service),
      clientId:
        service === "google"
          ? "9-x.apps.googleusercontent.com"
          : "00000000-1111-2222-3333-444444444444",
      clientSecret: "s",
    });
    const google = avalonSignInCheck(orgId, draft("google"), ready, "web");
    if (!google.ok) throw new Error(google.problem);
    expect(google.input.client?.clientId).toBe("9-x.apps.googleusercontent.com");
    const microsoft = avalonSignInCheck(orgId, draft("microsoft"), ready, "web");
    if (!microsoft.ok) throw new Error(microsoft.problem);
    expect(microsoft.input.client).toBeUndefined();
    expect(AVALON_OWNER_CLIENT_SETUP.google.accountClient).not.toBeNull();
    expect(AVALON_OWNER_CLIENT_SETUP.microsoft.accountClient).toBeNull();
    expect(
      avalonSignInClientCheck(orgId, "google", "123-abc.apps.googleusercontent.com", "").ok,
    ).toBe(false);
    const ok = avalonSignInClientCheck(
      orgId,
      "google",
      " 123-abc.apps.googleusercontent.com ",
      " GOCSPX-x ",
    );
    if (!ok.ok) throw new Error(ok.problem);
    expect(ok.input.client?.clientId).toBe("123-abc.apps.googleusercontent.com");
    expect(Redacted.value(ok.input.client!.clientSecret!)).toBe("GOCSPX-x");

    // Microsoft's app keeps no secret, so the ID alone is enough.
    expect(avalonSignInClientCheck(orgId, "microsoft", "avalon-app", "").ok).toBe(false);
    const app = avalonSignInClientCheck(
      orgId,
      "microsoft",
      " 00000000-1111-2222-3333-444444444444 ",
      "",
    );
    if (!app.ok) throw new Error(app.problem);
    expect(app.input).toEqual({
      orgId,
      service: "microsoft",
      client: { clientId: "00000000-1111-2222-3333-444444444444" },
    });
  });
});

describe("createAvalonConnectionActions", () => {
  it("adds and removes, answering a refusal in plain words", async () => {
    const sent: Array<AvalonConnectionAddInput> = [];
    const refreshes: Array<null> = [];
    let refuse: string | null = "Avalon Flow couldn't reach mcp.example.com.";
    const actions = createAvalonConnectionActions({
      orgId,
      add: (input) => {
        sent.push(input);
        return Promise.resolve(
          refuse !== null
            ? AsyncResult.failure(
                Cause.fail(new AvalonChatError({ reason: "unavailable", message: refuse })),
              )
            : AsyncResult.success({
                connection: connection(),
                tools: [],
              } satisfies AvalonConnectionDetail),
        );
      },
      remove: () =>
        Promise.resolve(
          AsyncResult.success({
            orgId,
            connections: [],
            services: [...services],
            signInAddress: "https://avalon.example/callback/",
          }),
        ),
      signInStart: () => Promise.reject(new Error("not used")),
      signInFinish: () => Promise.reject(new Error("not used")),
      setSignInClient: () => Promise.reject(new Error("not used")),
      refresh: () => void refreshes.push(null),
    });
    const draft = { ...avalonConnectionDraft("custom"), url: "https://mcp.example.com/mcp" };
    expect(await actions.add(avalonConnectionDraft("posthog"), services)).toEqual({
      ok: false,
      problem: "Paste your PostHog key to connect.",
    });
    expect(sent).toEqual([]);
    expect(await actions.add(draft, services)).toEqual({
      ok: false,
      problem:
        "Avalon Flow couldn't reach mcp.example.com. Check the address, or try again in a minute.",
    });
    refuse = "mcp.example.com refused the key (401).";
    const cannotGiveKeys = { key: false, signInApp: false };
    expect(await actions.add(draft, services, undefined, cannotGiveKeys)).toEqual({
      ok: false,
      problem: "This server needs a key. Ask an owner to add it.",
    });
    expect(await actions.add(draft, services)).toEqual({
      ok: false,
      problem: "The service didn't accept the key. Make a new key there and use Replace key.",
    });
    refuse = null;
    expect(await actions.add(draft, services)).toEqual({ ok: true, value: connectionId });
    expect(await actions.remove(connectionId)).toEqual({ ok: true, value: null });
    expect(sent).toHaveLength(4);
    expect(refreshes).toHaveLength(5);
  });
});

describe("one account's mail permissions", () => {
  const mail = (
    name: string,
    mode: AvalonConnectionTool["mode"],
    extra: Partial<AvalonConnectionTool> = {},
  ) =>
    tool({
      name,
      mode,
      pinDigest: `pin-${name}`,
      alwaysAsk: ["mail_send", "mail_reply", "calendar_decline_event"].includes(name),
      ...extra,
    });
  const account = (read: AvalonConnectionTool["mode"], send: AvalonConnectionTool["mode"]) => [
    mail("mail_search", read),
    mail("calendar_list_events", read),
    mail("mail_send", send),
    mail("mail_reply", send),
    mail("calendar_save_event", "ask"),
    mail("calendar_delete_event", "ask"),
    mail("calendar_decline_event", "ask"),
  ];

  it("writes only the tools that differ, at the digest shown", () => {
    expect(avalonMailModes(account("off", "ask"), "read", "read")).toEqual([
      { tool: "calendar_list_events", mode: "read", digest: "pin-calendar_list_events" },
      { tool: "mail_search", mode: "read", digest: "pin-mail_search" },
    ]);
    expect(avalonMailModes(account("read", "ask"), "send", "off")).toEqual([
      { tool: "mail_reply", mode: "off" },
      { tool: "mail_send", mode: "off" },
    ]);
    expect(avalonMailModes(account("read", "ask"), "read", "read")).toEqual([]);
  });

  it("never writes Read for sending, but allows Read for solo calendar mutations and reversing back to ask or off", () => {
    expect(avalonMailModes(account("read", "off"), "send", "read")).toEqual([]);
    expect(avalonMailModes(account("read", "off"), "calendar", "read")).toEqual([
      { tool: "calendar_delete_event", mode: "read", digest: "pin-calendar_delete_event" },
      { tool: "calendar_save_event", mode: "read", digest: "pin-calendar_save_event" },
    ]);
    // Reversing back from Allowed to Ask me works for both calendar tools.
    expect(
      avalonMailModes(
        [mail("calendar_save_event", "read"), mail("calendar_delete_event", "read")],
        "calendar",
        "ask",
      ),
    ).toEqual([
      { tool: "calendar_delete_event", mode: "ask", digest: "pin-calendar_delete_event" },
      { tool: "calendar_save_event", mode: "ask", digest: "pin-calendar_save_event" },
    ]);
    // A sending tool somehow in the read group still can't take Read.
    expect(
      avalonMailModes([mail("mail_search", "off", { alwaysAsk: true })], "read", "read"),
    ).toEqual([]);
  });

  it("labels Allowed consistently on web and phone (never Read) and states main-calendar scope in plain words", () => {
    expect(avalonToolModeOptionLabel("read", true)).toBe("Allowed");
    expect(avalonToolModeOptionLabel("read", false)).toBe("Allowed");
    expect(avalonToolModeOptionLabel("ask", true)).toBe("Ask me first");
    expect(avalonToolModeOptionLabel("ask", false)).toBe("Waits for your tap");
    expect(avalonToolModeOptionLabel("off", true)).toBe("Off");

    const saveCopy = avalonToolCopy({ name: "calendar_save_event", title: "save" });
    const delCopy = avalonToolCopy({ name: "calendar_delete_event", title: "delete" });
    expect(saveCopy.line).toContain("without checking its sharing");
    expect(saveCopy.line).toContain("when its sharing can be read and shows no one else");
    expect(saveCopy.line).toContain("repeating series may still ask");
    expect(saveCopy.line).toContain("when sharing can't be read");
    expect(saveCopy.line).not.toContain("Solo");
    expect(delCopy.line).toContain("without checking its sharing");
    expect(delCopy.line).toContain("when its sharing can be read and shows no one else");
    expect(delCopy.line).toContain("repeating series may still ask");
    expect(delCopy.line).toContain("when sharing can't be read");
    expect(delCopy.line).not.toContain("Solo");
  });

  it("leaves a tool waiting for a look, and every other connection's tools, alone", () => {
    const tools = [
      mail("mail_search", "off", { changed: true }),
      mail("mail_read_thread", "off"),
      tool({ name: "query", mode: "off" }),
    ];
    expect(avalonMailModes(tools, "read", "read")).toEqual([
      { tool: "mail_read_thread", mode: "read", digest: "pin-mail_read_thread" },
    ]);
  });
});

describe("avalonUseRow", () => {
  const call = (status: AvalonConnectionCall["status"], refusedReason: string | null) => ({
    callId: "c1",
    connectionId,
    toolName: "mail_list_threads",
    agentId: "a1",
    agentName: "Chief of staff",
    wakeupId: "w1",
    mode: "read" as const,
    args: null,
    reason: null,
    status,
    refusedReason,
    resultChars: null,
    resultBytes: null,
    durationMs: null,
    createdAt: 0,
  });
  const tools = [{ name: "mail_list_threads", title: "List mail" }];

  it.each([
    ["ok", null, "Done"],
    [
      "refused",
      "Sending is off for this account; the owner can change it.",
      "Not allowed by your settings",
    ],
    [
      "error",
      "Billing's sign-in expired. The owner can sign in again in Settings.",
      "Didn't go through: the sign-in had expired",
    ],
    ["error", "HTTP 500 from graph.microsoft.com", "Didn't go through"],
  ] as const)(
    "says %s in a person's words, never the host's reason to the agent",
    (status, reason, said) => {
      // oxlint-disable-next-line effecttsgo/global-date -- the use row's clock label takes a Date.
      const row = avalonUseRow(call(status, reason), new Date(0), tools);
      expect(row.title).toBe("See recent mail");
      expect(row.detail).toContain(`Chief of staff · ${said} · `);
      if (reason !== null) expect(row.detail).not.toContain(reason);
    },
  );
});

describe("AVALON_MY_MAILBOX_COPY.notReady", () => {
  it("tells phone readers where Connections lives on their computer while keeping web unchanged", () => {
    expect(AVALON_MY_MAILBOX_COPY.notReady("Google")).toBe(
      "Google isn't set up for this company yet. The owner sets it up once in Connections.",
    );
    expect(AVALON_MY_MAILBOX_COPY.notReady("Google", { connectionsInSettings: false })).toBe(
      "Google isn't set up for this company yet. The owner sets it up once in Avalon Flow on a computer, under Settings › Connections.",
    );
  });
});

describe("Connections, grouped", () => {
  const account = (id: string, address: string, overrides: Partial<AvalonConnection> = {}) =>
    connection({
      connectionId: AvalonConnectionId.make(id),
      kind: "builtin",
      preset: "google",
      label: address,
      accountLabel: address,
      auth: "oauth",
      readTools: 3,
      ...overrides,
    });
  const broken = account("c2", "zed@studio.example", {
    preset: "microsoft",
    state: "needs_sign_in",
  });
  const fine = account("c1", "accounts@studio.example");
  const paused = account("c3", "hello@studio.example", { state: "needs_sign_in", paused: true });
  const posthog = connection();

  it("says a stopped sign-in first and keeps it in Company mail, first", () => {
    const all = [fine, posthog, broken, paused];
    expect(avalonMailNeedingSignIn(all).map((one) => one.connectionId)).toEqual(["c2"]);
    expect(avalonRuleMailboxes([...all, { ...paused, state: "active" }])).toEqual([
      { connectionId: "c1", name: "accounts@studio.example" },
    ]);
    expect(avalonCompanyMail(all).map((one) => one.connectionId)).toEqual(["c2", "c1", "c3"]);
  });

  it("offers only the services not connected yet, mail left out, the custom server last", () => {
    expect(avalonServicesToAdd(services, [posthog]).map((one) => one.service)).toEqual([
      "sentry",
      "zoho_books",
      "custom",
    ]);
    expect(
      avalonServicesToAdd(services, [posthog, { preset: null }, { preset: null }]).at(-1)?.service,
    ).toBe("custom");
  });

  it("says an owner adds what needs a key or the company's sign-in app, to anyone else", () => {
    const lines = (may: { readonly key: boolean; readonly signInApp: boolean }) =>
      services.flatMap((one) => {
        const line = avalonServiceOwnerLine(one, may);
        return line === null ? [] : [`${one.service}: ${line}`];
      });
    expect(lines({ key: true, signInApp: true })).toEqual([]);
    expect(lines({ key: false, signInApp: false })).toEqual([
      "posthog: Needs a key, so an owner adds it",
      "google: An owner sets this up first",
    ]);
  });

  it("adds the ready services by name and finds one by name or by what it is for", () => {
    const stripe: AvalonConnectionService = {
      service: AvalonReadyServiceId.make("stripe"),
      label: "Stripe",
      purpose: "Payments, customers and subscriptions",
      available: true,
      setup: null,
      connect: "sign_in",
      fields: [],
      needsSetup: false,
    };
    const choices = avalonServicesToAdd(services, [posthog], [stripe]);
    expect(choices.map((one) => one.service)).toEqual(["sentry", "stripe", "zoho_books", "custom"]);
    for (const query of ["STRI", " payments customers "])
      expect(avalonServicesFound(choices, query).map((one) => one.service)).toEqual([
        "stripe",
        "custom",
      ]);
    expect(avalonServicesFound(choices, "nothing like it").map((one) => one.service)).toEqual([
      "custom",
    ]);
    expect(avalonServiceLine(stripe)).toBe("Payments, customers and subscriptions");
  });

  it("counts what waits only once the list is loaded", () => {
    const rows = [{ state: "waiting" }, { state: "approved" }, { state: "waiting" }];
    expect(avalonWaitingCount(rows, (row) => row.state === "waiting")).toBe(2);
    expect(avalonWaitingCount(null, () => true)).toBeNull();
  });

  it("maps tool audience and default owner-only reasons for Settings controls", () => {
    const base = {
      connectionId: AvalonConnectionId.make("conn-1"),
      definition: {
        name: "purge",
        title: "Purge",
        description: "Delete permanently.",
        inputSchema: {},
        annotations: null,
      },
      accepted: null,
      pinDigest: "sha256:1",
      mode: "read" as const,
      suggestedMode: "read" as const,
      openWorld: false,
      changed: false,
      firstSeenAt: 0,
      changedAt: null,
      acceptedAt: 0,
      removedAt: null,
    };
    const rows = avalonToolRows([
      {
        ...base,
        name: "purge",
        audience: "owner_only",
        marks: {
          sendsMoney: "no",
          sendsMail: "no",
          changesAccess: "no",
          irreversibleDelete: "yes",
          unsure: false,
          ownerSet: false,
          source: "smallModel",
        },
      },
      {
        ...base,
        name: "purge_opened",
        audience: "teammates",
        audienceOwnerSet: true,
        marks: {
          sendsMoney: "no",
          sendsMail: "no",
          changesAccess: "no",
          irreversibleDelete: "yes",
          unsure: false,
          ownerSet: false,
          source: "smallModel",
        },
      },
    ]);
    const purge = rows.find((r) => r.name === "purge")!;
    const opened = rows.find((r) => r.name === "purge_opened")!;
    expect(purge.audience).toBe("owner_only");
    expect(purge.ownerOnlyReason).toBe("irreversibleDelete");
    expect(avalonToolOwnerOnlyCopy(purge, {})).toContain("deletes permanently");
    expect(avalonToolOwnerOnlyCopy(purge, { teammatesAllowed: true })).toContain(
      "deletes permanently",
    );
    // With teammates switched off only owners use the connection, so the default says nothing.
    expect(avalonToolOwnerOnlyCopy(purge, { teammatesAllowed: false })).toBeNull();
    expect(opened.audience).toBe("teammates");
    expect(opened.audienceOwnerSet).toBe(true);
    expect(avalonToolOwnerOnlyCopy(opened, {})).toBeNull();
    expect(avalonToolAudienceOptionLabel("teammates")).toBe("Teammates can use this");
    expect(avalonToolAudienceOptionLabel("owner_only")).toBe("Owner level only");
  });
});

describe("the teammate switch's words", () => {
  it("says what teammates can do and what waits for an owner, not whose agents act", () => {
    const detail = String(AVALON_CONNECTIONS_COPY.teammatesDetail);
    expect(detail).not.toContain("teammates' agents");
    expect(detail).toContain("through the company's agents");
    expect(detail).toContain("waits for an owner to confirm");
  });

  it("says who uses a service that waits for an owner, and who can take the request back", () => {
    const asha = { personId: AvalonPersonId.make("person-asha"), name: "Asha" };
    const waiting = { teammatesAllowed: false, openTo: asha, openAskedBy: asha };
    expect(avalonTeammatesSwitch(waiting, { personId: "person-asha", ownerLevel: false })).toEqual({
      detail: "Waiting for an owner to say yes. Only you and the owners can use it now.",
      control: "takeBack",
    });
    expect(avalonTeammatesSwitch(waiting, { personId: "person-ben", ownerLevel: false })).toEqual({
      detail: "Asha asked for everyone to use it. Only Asha and the owners can use it now.",
      control: "waits",
    });
    expect(avalonTeammatesSwitch(waiting, { personId: "person-owner", ownerLevel: true })).toEqual({
      detail: "Asha asked for everyone to use it. Only Asha and the owners can use it now.",
      control: "switch",
    });
    const closed = { teammatesAllowed: false };
    expect(avalonTeammatesSwitch(closed, { personId: "person-ben", ownerLevel: false })).toEqual({
      detail: "An owner approves before everyone can use it. Only owners can use it now.",
      control: "switch",
    });
  });
});

describe("a company mailbox whose sign-in stopped", () => {
  it("says it the same way on the list, its page and its badge", () => {
    expect(AVALON_CONNECTIONS_LIST.stopped("hello@invented.example")).toBe(
      "hello@invented.example needs signing in again",
    );
    expect(AVALON_CONNECTIONS_LIST.stoppedSeveral(2)).toBe(
      "2 company mail accounts need signing in again",
    );
    expect(AVALON_ACCOUNT_PAGE.stoppedTitle).toBe("Needs sign-in");
  });
});

describe("avalonConnectionBrandKind", () => {
  it("draws Google, Microsoft and GitHub by their own mark, and the generic icon for the rest", () => {
    expect(avalonConnectionBrandKind("google")).toBe("google");
    expect(avalonConnectionBrandKind("microsoft")).toBe("microsoft");
    expect(avalonConnectionBrandKind("github")).toBe("github");
    expect(avalonConnectionBrandKind("sentry")).toBeNull();
    expect(avalonConnectionBrandKind(null)).toBeNull();
  });
});
