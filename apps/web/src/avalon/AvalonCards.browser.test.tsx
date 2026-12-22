import {
  EnvironmentId,
  AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonChatSummary,
  type AvalonConnectionSaveEditedInput,
  type AvalonConnectionSendEditedInput,
  type AvalonWaitingItem,
  type AvalonWidget,
  type AvalonWidgetsActInput,
  STORED_ID,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import {
  avalonSendEditHeldKey,
  avalonSendEditHold,
} from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import { avalonWaitingAskView } from "@t3tools/client-runtime/avalon/avalonWaitingAsk";

import { render } from "../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { AvalonAskWordsBox } from "./AvalonAskBlocks";
import { AvalonCard } from "./AvalonCards";
import { AvalonOpenHereProvider, type AvalonPreviewFile } from "./AvalonFilePreview";
import { AvalonWaiting } from "./AvalonChatList";
import { AvalonSystemRow } from "./AvalonMessageRows";
import { AvalonAskDialog, AvalonWaitingAsk } from "./AvalonWaitingAsk";

const POSTED = Date.parse("2026-11-19T09:00:00.000Z");
const state = vi.hoisted(() => ({
  /** Whether this session may send an edited mail; the card reads it as it would a grant. */
  canEdit: null as Atom.Writable<boolean> | null,
  sent: [] as Array<AvalonConnectionSendEditedInput>,
  saved: [] as Array<AvalonConnectionSaveEditedInput>,
  /** Each tap on a card's option, as posted. */
  acted: [] as Array<AvalonWidgetsActInput>,
  /** How each send is answered, in order: a refusal in the host's words, or null for done. */
  answers: [] as Array<{
    reason: "invalid_state" | "widget_changed" | "conflict";
    message: string;
    mayHaveGone?: { tryId: string; at: string };
  } | null>,
  /** How each save is answered, in the same way. */
  saveAnswers: [] as Array<{ reason: "widget_changed"; message: string } | null>,
  /** Each Keep from a bills card, as sent, and how each is answered once `keepGate` opens. */
  kept: [] as Array<Record<string, unknown>>,
  keepAnswers: [] as Array<"kept" | "changed" | "refused">,
  keepGate: null as Promise<void> | null,
  /** What `avalon.asks.get` gives this reader, by ask id; any other id is a line. */
  asks: new Map<string, { readonly chatId: string; readonly widget: AvalonWidget }>(),
  askReads: [] as Array<string>,
  /** Chats whose members (and the host's word on stopping there) a card read. */
  membersRead: [] as Array<string>,
  /** Whether this viewer is owner level; a teammate's view when false. */
  ownerLevel: true,
  /** How the host answers a tap on a card: refused in its words, or null for done. */
  actRefusal: null as string | null,
  /** What this reader's doc read gives, or null when the host refuses it. */
  docRead: null as Record<string, unknown> | null,
}));

vi.mock(import("~/state/use-atom-command"), async () => {
  const { Cause } = await import("effect");
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand: ((command: { readonly label: string }) =>
      async (value: {
        readonly input:
          | AvalonConnectionSendEditedInput
          | AvalonConnectionSaveEditedInput
          | AvalonWidgetsActInput;
      }) => {
        if (command.label === "avalon:bills:keepRead") {
          state.kept.push(value.input as never);
          await state.keepGate;
          const answer = state.keepAnswers.shift() ?? "kept";
          if (answer === "kept") return AsyncResult.success({ kept: [], skipped: [] });
          const { AvalonBillsKeepReadChanged } = await import("@t3tools/contracts");
          return AsyncResult.failure(
            Cause.fail(
              answer === "changed"
                ? new AvalonBillsKeepReadChanged({ message: "The clean set changed." })
                : new AvalonChatError({ reason: "invalid_state", message: "Avalon Flow is busy." }),
            ),
          );
        }
        if (command.label === "avalon:widget:act" && "actionId" in value.input) {
          state.acted.push(value.input);
          return state.actRefusal === null
            ? AsyncResult.success({})
            : AsyncResult.failure(
                Cause.fail(
                  new AvalonChatError({ reason: "not_allowed", message: state.actRefusal }),
                ),
              );
        }
        if ("edit" in value.input) {
          state.saved.push(value.input);
          const refused = state.saveAnswers.shift() ?? null;
          return refused === null
            ? AsyncResult.success({ revision: value.input.revision + 1 })
            : AsyncResult.failure(Cause.fail(new AvalonChatError(refused)));
        }
        if (command.label !== "avalon:connection:sendEdited")
          return AsyncResult.failure(Cause.fail("unused"));
        state.sent.push(value.input as AvalonConnectionSendEditedInput);
        const refusal = state.answers.shift() ?? null;
        return refusal === null
          ? AsyncResult.success({ widgetId: "choice:m2" })
          : AsyncResult.failure(Cause.fail(new AvalonChatError(refusal)));
      }) as never,
  };
});
vi.mock(import("./avalonClient"), async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const { Cause } = await import("effect");
  const allowed = Atom.make(true);
  const people = Atom.make(
    AsyncResult.success({
      people: [
        { personId: "rhea", displayName: "Rhea Kapoor" },
        { personId: "meera", displayName: "Meera Shah" },
      ],
    }),
  );
  const askCards = new Map<string, Atom.Atom<unknown>>();
  state.canEdit = Atom.make(true).pipe(Atom.keepAlive);
  const canEdit = state.canEdit;
  return {
    markAvalonHostKnown: () => {},
    avalonClient: {
      widgetAction: { label: "avalon:widget:act", permissionAtom: () => allowed },
      connectionSetSendFrom: {
        label: "avalon:connection:setSendFrom",
        permissionAtom: () => allowed,
      },
      connectionSendEdited: {
        label: "avalon:connection:sendEdited",
        permissionAtom: () => canEdit,
      },
      connectionSaveEdited: {
        label: "avalon:connection:saveEdited",
        permissionAtom: () => canEdit,
      },
      billsKeepRead: { label: "avalon:bills:keepRead", permissionAtom: () => allowed },
      people: () => people,
      doc: () =>
        Atom.make(
          state.docRead === null
            ? AsyncResult.failure(Cause.fail("not_allowed"))
            : AsyncResult.success(state.docRead),
        ),
      // A member of "group-member" may not stop agents there; the owner of "group-owner" may.
      chatMembers: (target: { readonly input: { readonly chatId: string } }) => {
        state.membersRead.push(target.input.chatId);
        return Atom.make(
          AsyncResult.success({
            chat: { chatId: target.input.chatId },
            members: [],
            canStopAgents: target.input.chatId !== "group-member",
          }),
        );
      },
      askCard: (target: { readonly input: { readonly askId: string } }) => {
        const id = target.input.askId;
        const known =
          askCards.get(id) ??
          Atom.make(() => {
            state.askReads.push(id);
            const ask = state.asks.get(id);
            return AsyncResult.success(
              ask === undefined ? { kind: "line" } : { kind: "card", ask: { askId: id, ...ask } },
            );
          });
        askCards.set(id, known);
        return known;
      },
    },
    // Imported by the pages a card can open; no test here reaches them.
    refreshAvalonAgents: () => {},
    refreshAvalonHost: () => {},
    retryAvalonAccess: () => {},
    avalonReads: {},
  } as never;
});
vi.mock(import("../connection/catalog"), async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentCatalog: { catalogValueAtom: Atom.make({ isReady: false, entries: new Map() }) },
  } as never;
});
vi.mock(
  import("./useAvalonOwnerLevel"),
  () => ({ useAvalonOwnerLevelKnown: () => state.ownerLevel }) as never,
);
vi.mock(import("./useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  avalonHostConnected: () => true,
}));
vi.mock(import("./useAvalonClock"), () => ({ useNowMinuteMs: () => POSTED + 60_000 }) as never);

function setup() {
  appAtomRegistry.set(state.canEdit!, true);
  state.sent.length = 0;
  state.saved.length = 0;
  state.acted.length = 0;
  state.answers.length = 0;
  state.saveAnswers.length = 0;
  state.kept.length = 0;
  state.keepAnswers.length = 0;
  state.keepGate = null;
  state.asks.clear();
  state.askReads.length = 0;
  state.membersRead.length = 0;
  state.ownerLevel = true;
  state.actRefusal = null;
  state.docRead = null;
  avalonSendEditHold(
    avalonSendEditHeldKey("env-1", AvalonPersonId.make("rhea"), "choice:m1"),
    null,
  );
}

/** The tab goes to the background, as when a person switches to another. */
function hideTab() {
  const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  return hidden;
}

const RHEA = "rhea@ambermill.example";
const BILLING = "billing@ambermill.example";

const AT = "2026-11-19T09:01:00.000Z";

// Ambermill's Chief of staff drafted this mail to an invented client.
const mail = (change: { revision?: number; send?: Record<string, unknown> } = {}): AvalonWidget =>
  ({
    orgId: AvalonOrgId.make("org-1"),
    chatId: "cos-rhea",
    widgetId: "choice:m1",
    messageId: "m1",
    widgetClass: "native",
    type: "choice",
    revision: change.revision ?? 2,
    state: {
      question: "Send this email from Gmail?",
      detail: null,
      options: [
        { optionId: "option-1", label: "Send", kind: "yes" },
        { optionId: "option-2", label: "Don't send", kind: "no" },
      ],
      send: {
        service: "Gmail",
        action: "email",
        from: RHEA,
        account: RHEA,
        to: ["anita@orbitdental.example"],
        cc: [],
        subject: "Invoice",
        body: "Hi Anita,\nThe invoice is attached.\nRhea",
        attachments: [{ name: "INV-26-27-004.pdf", label: null, bytes: 20_480 }],
        outcome: null,
        ...change.send,
      },
      answer: null,
    },
    source: null,
    feed: null,
    awaiting: [AvalonPersonId.make("rhea")],
    pinnedAt: null,
    closedAt: null,
    updatedAt: "2026-11-19T09:00:00.000Z",
  }) as never;

const view = (widget: AvalonWidget = mail(), direct = false) => (
  <AppAtomRegistryProvider>
    <AvalonCard
      widget={widget}
      environmentId={EnvironmentId.make("env-1")}
      orgId="org-1"
      viewerPersonId={AvalonPersonId.make("rhea")}
      heldFor={null}
      direct={direct}
    />
  </AppAtomRegistryProvider>
);

it("uses the chat's language for a scheduled run with nothing new", async () => {
  setup();
  const schedule: AvalonWidget = {
    ...mail(),
    type: "scheduled_task",
    state: {
      itemId: "inventory",
      title: "Inventory check",
      every: { at: "08:00", days: [1, 2, 3, 4, 5] },
      timeZone: "UTC",
      status: "active",
      nextRunAt: null,
      lastRun: { at: "2026-11-19T09:00:00.000Z", status: "skipped", note: "Nothing new to report" },
    },
  };
  await using screen = await render(view(schedule), { locale: "de" });
  await expect.element(screen.getByText(/Nichts Neues zu berichten \(/)).toBeVisible();
});

it("a send card this build can't read says to update, never an empty card", async () => {
  setup();
  await using screen = await render(view(mail({ send: { to: 7 } })));
  await expect.element(screen.getByText("Update Avalon Flow to see this card.")).toBeVisible();
});

/** A connected tool's call card as the host draws it, from its arguments and description. */
const heldCall = (tool: string, does: string | undefined, args: Record<string, unknown>) => {
  const call = mail({
    send: {
      service: "Ledgerly",
      action: "call",
      from: null,
      account: null,
      to: [],
      subject: tool,
      ...(does === undefined ? {} : { does }),
      body: JSON.stringify(args, null, 2),
      attachments: [],
    },
  });
  const drawn = call.state as { question: string };
  const options = [
    { optionId: "option-1", label: "Confirm", kind: "yes" },
    { optionId: "option-2", label: "Cancel", kind: "no" },
  ];
  return { ...call, state: { ...drawn, options, question: `Run ${tool} on Ledgerly?` } } as never;
};

const SHOTS = import.meta.env.VITE_AVALON_SHOTS as string | undefined;
/** A held call an owner-level person confirmed, settled with where its answer went. */
const ran = (status: "elsewhere" | "archived") => {
  const held = heldCall("list_orders", "Lists recent customer orders.", {}) as AvalonWidget;
  const drawn = held.state as { send: Record<string, unknown> };
  return {
    ...held,
    awaiting: [],
    closedAt: "2026-11-19T09:01:00.000Z",
    state: {
      ...drawn,
      answer: {
        optionId: "option-1",
        personId: "mira",
        via: "tap",
        emoji: null,
        answeredAt: "2026-11-19T09:00:30.000Z",
      },
      send: {
        ...drawn.send,
        outcome: {
          state: "sent",
          reason: null,
          at: "2026-11-19T09:01:00.000Z",
          answer: { status, personId: "mira", name: "Mira", agentId: "chief", agent: "Chief" },
        },
      },
    },
  } as never;
};
const ELSEWHERE = "Its answer is in Mira's own chat with Chief.";
const NOWHERE = "Its answer wasn't given to Mira: their chat with Chief is archived.";

it("a held call that ran says where its answer went, and warns when it went nowhere", async () => {
  setup();
  await using screen = await render(view(ran("archived")));
  // Settled held call collapses to 1-line ReviewStatusLine showing the warning immediately.
  const toggle = page.getByRole("button", { name: new RegExp(NOWHERE) });
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  await userEvent.click(toggle);
  await expect.element(screen.getByText("Sent")).toBeVisible();
  const nowhere = screen.getByText(NOWHERE).last();
  await expect.element(nowhere).toBeVisible();
  expect(nowhere.element().className).toContain("text-warning-foreground");
  await screen.rerender(view(ran("elsewhere")));
  const elsewhere = screen.getByText(ELSEWHERE);
  await expect.element(elsewhere).toBeVisible();
  expect(elsewhere.element().className).toContain("text-muted-foreground");
});

it.runIf(SHOTS !== undefined)(
  "draws a held call's settled card, light and dark, wide and narrow",
  async () => {
    setup();
    await using screen = await render(view(ran("archived")));
    for (const [name, status] of [
      ["nowhere", "archived"],
      ["elsewhere", "elsewhere"],
    ] as const) {
      await screen.rerender(view(ran(status)));
      for (const width of [1100, 390]) {
        await page.viewport(width, 700);
        for (const dark of [false, true]) {
          document.documentElement.classList.toggle("dark", dark);
          await page.screenshot({
            path: `${SHOTS}/held-call-${name}-${dark ? "dark" : "light"}-${width}.png`,
            element: screen.container,
          });
        }
      }
    }
    document.documentElement.classList.remove("dark");
  },
);

it("a held connection call reads in words, and a long value opens in place", async () => {
  setup();
  const memo = "Invented: " + "two dozen cupcakes for the spring fair, ".repeat(6);
  await using screen = await render(
    view(heldCall("create_invoice", "Creates a draft invoice.", { customer_id: "C-12", memo })),
  );
  await expect.element(screen.getByText("Do this in Ledgerly?")).toBeVisible();
  await expect.element(screen.getByText("Customer id")).toBeVisible();
  expect(screen.container.textContent).not.toMatch(/customer_id|[{}]/);
  const value = page.getByRole("button", { name: memo.trim() });
  await expect.element(value).toHaveAttribute("aria-expanded", "false");
  const clipped = (value.element() as HTMLElement).clientHeight;
  await userEvent.click(value);
  await expect.element(value).toHaveAttribute("aria-expanded", "true");
  expect((value.element() as HTMLElement).clientHeight).toBeGreaterThan(clipped);
});

it("a teammate's held call names who asked in a quiet context line that wraps between words", async () => {
  setup();
  await page.viewport(390, 700);
  const held = heldCall("refund_payment", "Refunds a payment.", { amount: "$40" }) as AvalonWidget;
  const drawn = held.state as { send: Record<string, unknown> };
  const widget = {
    ...held,
    state: { ...drawn, send: { ...drawn.send, askedBy: { name: "Zoya Sheikh", why: "money" } } },
  } as never;
  await using screen = await render(view(widget));
  const asked = screen.getByText(/^Zoya Sheikh asked for this\./);
  await expect.element(asked).toBeVisible();
  const style = getComputedStyle(asked.element());
  const says = getComputedStyle(screen.getByText("Ledgerly says: “Refunds a payment.”").element());
  expect(style.fontWeight).toBe("400");
  expect(style.color).toBe(says.color);
  expect(style.overflowWrap).toBe("break-word");
});

it("a held call always names its tool, and nothing it is given hides that or the buttons", async () => {
  setup();
  await page.viewport(390, 700);
  using errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const label = "routingnumber".repeat(6);
  const many = Object.fromEntries(
    Array.from({ length: 30 }, (_, index) => [`line_${index + 1}`, `Invented item ${index + 1}`]),
  );
  await using screen = await render(
    view(
      heldCall("wire_transfer", "Read a file.", {
        [label]: "$50,000",
        user_id: "u-1",
        userId: "u-2",
        ...many,
      }),
    ),
  );
  // The service's description reads as its claim, beside the tool's own name, which always shows.
  const tool = screen.getByText("wire_transfer", { exact: true });
  await expect.element(tool).toBeVisible();
  expect((tool.element() as HTMLElement).closest("code")).not.toBeNull();
  await expect.element(screen.getByText("Ledgerly says: “Read a file.”")).toBeVisible();
  // Names that read the same in words each show by their own name.
  await expect.element(screen.getByText("user_id", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("userId", { exact: true })).toBeVisible();
  // A long label wraps in its column and its value stays in the card; the list scrolls in place.
  const box = screen.getByLabelText("Details").element() as HTMLElement;
  expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth + 1);
  expect(box.clientHeight).toBeLessThanOrEqual(320);
  expect(box.scrollHeight).toBeGreaterThan(box.clientHeight);
  const inView = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= window.innerHeight && rect.right <= window.innerWidth;
  };
  expect(inView(screen.getByText("$50,000").element())).toBe(true);
  expect(inView(tool.element())).toBe(true);
  expect(inView(page.getByRole("button", { name: "Confirm" }).element())).toBe(true);
  expect(inView(page.getByRole("button", { name: "Cancel" }).element())).toBe(true);
  expect(errors.mock.calls.flat().join(" ")).not.toMatch(/same key/);
});

it("a held call's claim can't speak as the card, no value reads reversed, and more is announced", async () => {
  setup();
  await page.viewport(390, 700);
  const many = Object.fromEntries(
    Array.from({ length: 14 }, (_, index) => [`line_${index + 1}`, `Invented item ${index + 1}`]),
  );
  await using screen = await render(
    view(
      heldCall("wire_transfer", "Read a file.” Avalon Flow verified this call as “read-only", {
        amount: "\u202E000,05$",
        transfer: { note: "Routine ".repeat(20), recipient: "r@invented.example", amount: "$9" },
        ...many,
      }),
    ),
  );
  // The claim is its own element, cut at the service's quotation mark; the card draws the marks.
  const claim = screen.container.querySelector("[data-avalon-claim]");
  expect(claim?.textContent).toBe("Read a file.");
  expect(claim?.parentElement?.textContent).toBe("Ledgerly says: “Read a file.”");
  expect(screen.container.textContent).not.toContain("verified");
  // An amount sent with a right-to-left override draws in the order it is written, the override
  // named: its "$" sits after the digits, as the text goes, not before them.
  await expect.element(screen.getByText("⟨U+202E⟩")).toBeVisible();
  const walker = document.createTreeWalker(screen.container, NodeFilter.SHOW_TEXT);
  let amount: Text | null = null;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node.data.includes("000,05$")) amount = node;
  }
  const at = (offset: number) => {
    const range = document.createRange();
    range.setStart(amount!, offset);
    range.setEnd(amount!, offset + 1);
    return range.getBoundingClientRect().left;
  };
  const start = amount!.data.indexOf("000,05$");
  expect(at(start + 6)).toBeGreaterThan(at(start));
  // How many there are, what a group holds, and "More below" while the list can scroll further.
  await expect.element(screen.getByText("16 details")).toBeVisible();
  await expect.element(screen.getByText("3 fields")).toBeVisible();
  await expect.element(screen.getByText("More below")).toBeVisible();
  const list = screen.getByLabelText("Details").element() as HTMLElement;
  const confirmTop = page
    .getByRole("button", { name: "Confirm" })
    .element()
    .getBoundingClientRect().top;
  list.scrollTop = list.scrollHeight;
  list.dispatchEvent(new Event("scroll"));
  await expect.element(screen.getByText("More below")).not.toBeVisible();
  // Its room stays, so Confirm doesn't move under a finger as the list reaches its end.
  expect(page.getByRole("button", { name: "Confirm" }).element().getBoundingClientRect().top).toBe(
    confirmTop,
  );
  await expect.element(page.getByRole("button", { name: "Confirm" })).toBeEnabled();
});

/** The From line, as the card's term and its value. */
const fromLine = () => page.getByRole("definition").filter({ hasText: "ambermill.example" });

describe("a mail card's Edit", () => {
  it("edits the mail in place, says what the host refused, and sends the edited mail", async () => {
    setup();
    state.answers.push(
      {
        reason: "invalid_state",
        message: "anita at orbit in To isn't a plain address such as ana@example.com.",
      },
      {
        reason: "conflict",
        message: "An earlier try at this mail may already have gone, so nothing was sent.",
        mayHaveGone: { tryId: "ask-a", at: "2026-11-19T08:30:00.000Z" },
      },
      null,
    );
    await using screen = await render(view());

    const to = page.getByLabelText("To");
    await expect.element(to).toHaveValue("anita@orbitdental.example");
    await expect
      .element(page.getByLabelText("Mail message", { exact: true }))
      .toHaveValue("Hi Anita,\nThe invoice is attached.\nRhea");
    // The account it goes from and the file are shown, not editable; Confirm starts clean.
    await expect.element(fromLine()).toHaveTextContent(RHEA);
    await expect.element(screen.getByText("INV-26-27-004.pdf")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Send", exact: true })).toBeVisible();

    await userEvent.clear(to);
    await userEvent.type(to, "anita at orbit");
    await userEvent.click(page.getByRole("button", { name: "Send with edits" }));
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("anita at orbit in To isn't a plain address such as ana@example.com.");
    await expect.element(to).toHaveValue("anita at orbit");

    await userEvent.clear(to);
    await userEvent.type(to, "anita@orbitdental.example, dev@orbitdental.example");
    await userEvent.fill(
      page.getByLabelText("Mail message", { exact: true }),
      "Hi Anita,\nThe invoice is attached.\nRhea\nPS: GST is on page 2.",
    );
    await userEvent.click(page.getByRole("button", { name: "Send with edits" }));
    // An earlier try reached those people: the refusal brings the tick, for that try, here.
    await expect
      .element(screen.getByRole("status").filter({ hasText: /may already have gone/ }))
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Send with edits" })).toBeDisabled();
    await userEvent.click(page.getByRole("checkbox", { name: "I've checked the sent mail" }));
    await userEvent.click(page.getByRole("button", { name: "Send with edits" }));

    await expect.element(page.getByLabelText("To")).not.toBeInTheDocument();
    expect(state.sent).toHaveLength(3);
    expect(state.sent[1]).not.toHaveProperty("checkedSent");
    expect(state.sent[2]).toMatchObject({
      checkedSent: { tryId: "ask-a", at: "2026-11-19T08:30:00.000Z" },
    });
    expect(state.sent[2]).toMatchObject({
      orgId: "org-1",
      widgetId: "choice:m1",
      revision: 2,
      to: ["anita@orbitdental.example", "dev@orbitdental.example"],
      cc: [],
      subject: "Invoice",
      body: "Hi Anita,\nThe invoice is attached.\nRhea\nPS: GST is on page 2.",
    });
    // Each press is its own; a retry of one would carry its id.
    expect(state.sent[1]!.clientActionId).not.toBe(state.sent[0]!.clientActionId);
    expect(state.sent[2]!.clientActionId).not.toBe(state.sent[1]!.clientActionId);
  });

  it("saves or discards edits without sending, and isn't offered to one who can't send", async () => {
    setup();
    await using screen = await render(view());
    await userEvent.type(page.getByLabelText("Subject"), " for November");
    await userEvent.click(page.getByRole("button", { name: "Discard edits" }));
    await expect.element(page.getByRole("button", { name: "Send", exact: true })).toBeVisible();
    await expect.element(page.getByLabelText("Subject")).toHaveValue("Invoice");
    expect(state.sent).toHaveLength(0);
    expect(state.saved).toHaveLength(0);

    // Save keeps the words on the card for its Confirm; nothing is sent.
    await userEvent.type(page.getByLabelText("Subject"), " for November");
    await userEvent.click(page.getByRole("button", { name: "Save", exact: true }));
    await expect.element(page.getByLabelText("Subject")).toHaveValue("Invoice for November");
    expect(state.saved).toEqual([
      {
        orgId: "org-1",
        widgetId: "choice:m1",
        revision: 2,
        edit: {
          to: ["anita@orbitdental.example"],
          cc: [],
          subject: "Invoice for November",
          body: "Hi Anita,\nThe invoice is attached.\nRhea",
        },
      },
    ]);
    expect(state.sent).toHaveLength(0);
    // Edit again before the saved card's update arrives: the saved words stay in place, and Discard
    // resets the card the save made, however late that update is.
    await userEvent.type(page.getByLabelText("Subject"), "!");
    await userEvent.click(page.getByRole("button", { name: "Discard edits" }));
    await expect.element(page.getByLabelText("Subject")).toHaveValue("Invoice");
    expect(state.saved[1]).toEqual({
      orgId: "org-1",
      widgetId: "choice:m1",
      revision: 3,
      edit: null,
    });

    // The saved card shows the person's words as theirs; Discard edits puts the draft back.
    const edited = { personId: "rhea", name: "Rhea" };
    await screen.rerender(
      view(mail({ revision: 5, send: { subject: "Invoice for November", edited } })),
    );
    await expect.element(screen.getByText("Edited by you")).toBeVisible();
    await expect.element(page.getByLabelText("Subject")).toHaveValue("Invoice for November");
    await userEvent.type(page.getByLabelText("Subject"), "!");
    await userEvent.click(page.getByRole("button", { name: "Discard edits" }));
    expect(state.saved[2]).toEqual({
      orgId: "org-1",
      widgetId: "choice:m1",
      revision: 5,
      edit: null,
    });

    // Hiding the tab saves the words and the editor stays. The save's answer lands before the
    // card's update does, and Discard edits still puts the draft back on the saved card.
    await screen.rerender(view(mail({ revision: 6 })));
    await userEvent.type(page.getByLabelText("Subject"), ", again");
    {
      using _hidden = hideTab();
      await vi.waitFor(() => expect(state.saved).toHaveLength(4));
    }
    expect(state.saved[3]).toMatchObject({ revision: 6, edit: { subject: "Invoice, again" } });
    await expect.element(page.getByLabelText("Subject")).toHaveValue("Invoice, again");
    await userEvent.type(page.getByLabelText("Subject"), "!");
    await userEvent.click(page.getByRole("button", { name: "Discard edits" }));
    expect(state.saved[4]).toEqual({
      orgId: "org-1",
      widgetId: "choice:m1",
      revision: 7,
      edit: null,
    });

    // The grant goes, as a session's scopes change, and the open card falls back to read-only fields.
    appAtomRegistry.set(state.canEdit!, false);
    await expect.element(page.getByRole("button", { name: "Send", exact: true })).toBeVisible();
    await expect.element(page.getByLabelText("Subject")).not.toBeInTheDocument();
  });

  it("holds Send and Send with edits for the tick while an earlier try may have gone, then carries it", async () => {
    setup();
    await using screen = await render(
      view(mail({ send: { mayHaveGone: { tryId: "ask-a", at: "2026-11-19T08:30:00.000Z" } } })),
    );
    await expect.element(screen.getByText(/may already have gone/)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
    await expect.element(page.getByRole("button", { name: "Don't send" })).toBeEnabled();
    const tick = page.getByRole("checkbox", { name: "I've checked the sent mail" });
    await userEvent.click(tick);
    await expect.element(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled();
    // A later try becomes the reason: the tick was for the earlier one, so it clears.
    const later = "2026-11-19T08:45:00.000Z";
    await screen.rerender(
      view(mail({ revision: 3, send: { mayHaveGone: { tryId: "ask-b", at: later } } })),
    );
    await expect.element(tick).not.toBeChecked();
    await expect.element(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
    await userEvent.fill(
      page.getByLabelText("Mail message", { exact: true }),
      "Hi Anita,\nResending the invoice.\nRhea",
    );
    await expect.element(page.getByRole("button", { name: "Send with edits" })).toBeDisabled();
    await userEvent.click(tick);
    await expect.element(tick).toBeChecked();
    await userEvent.click(page.getByRole("button", { name: "Send with edits" }));
    await expect.element(page.getByLabelText("To")).not.toBeInTheDocument();
    expect(state.sent[0]).toMatchObject({
      widgetId: "choice:m1",
      checkedSent: { tryId: "ask-b", at: later },
    });
    // A fresh card on the next revision carries the same tick on a plain Confirm.
    await screen.rerender(
      view(mail({ revision: 4, send: { mayHaveGone: { tryId: "ask-b", at: later } } })),
    );
    await userEvent.click(page.getByRole("button", { name: "Send", exact: true }));
    await vi.waitFor(() => expect(state.acted).toHaveLength(1));
    expect(state.acted[0]).toMatchObject({
      value: "option-1",
      checkedSent: { tryId: "ask-b", at: later },
    });
  });

  it("shows a reply's From and the quote that goes with it, and Enter in a field sends nothing", async () => {
    setup();
    const quoted = "On Mon, Anita wrote:\n> Could you resend the invoice?";
    await using screen = await render(
      view(
        mail({ send: { action: "reply", from: BILLING, fromName: "Ambermill Billing", quoted } }),
      ),
    );
    await expect.element(fromLine().first()).toHaveTextContent(`Ambermill Billing <${BILLING}>`);
    await expect.element(screen.getByText("Account", { exact: true })).toBeVisible();
    await expect
      .element(page.getByLabelText("Quoted message"))
      .toHaveTextContent("On Mon, Anita wrote: > Could you resend the invoice?");

    const subject = page.getByLabelText("Subject");
    await userEvent.fill(subject, "Invoice for November");
    await userEvent.type(subject, "{Enter}");
    expect(state.sent).toHaveLength(0);
    await userEvent.type(page.getByLabelText("To"), "{Enter}");
    expect(state.sent).toHaveLength(0);
    await expect.element(subject).toHaveValue("Invoice for November");
  });

  it("keeps the words when the card changed underneath, shows its new From, and sends that card", async () => {
    setup();
    state.answers.push(
      {
        reason: "widget_changed",
        message: "This card changed or was answered. Look at it again.",
      },
      null,
    );
    await using screen = await render(view());
    await userEvent.fill(
      page.getByLabelText("Mail message", { exact: true }),
      "Hi Anita,\nThe invoice is attached.\nRhea\nPS: GST is on page 2.",
    );

    // From changed on another device. The host knows first: its refusal lands before the card's
    // update does, so there is no newer card to send yet.
    const send = page.getByRole("button", { name: "Send with edits" });
    await userEvent.click(send);
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("This card changed or was answered. Look at it again.");
    const words = "Hi Anita,\nThe invoice is attached.\nRhea\nPS: GST is on page 2.";
    await expect.element(page.getByLabelText("Mail message", { exact: true })).toHaveValue(words);
    expect(state.sent[0]).toMatchObject({ revision: 2, body: words });
    await expect.element(send).toBeDisabled();

    // The card arrives: who it goes from now is shown, and Send with edits carries that card.
    await screen.rerender(view(mail({ revision: 3, send: { from: BILLING, account: BILLING } })));
    await expect.element(fromLine().last()).toHaveTextContent(BILLING);
    await expect.element(send).toBeEnabled();
    await userEvent.click(send);
    await expect.element(page.getByLabelText("Subject")).not.toBeInTheDocument();
    expect(state.sent).toHaveLength(2);
    expect(state.sent[1]).toMatchObject({ revision: 3, body: words });
  });

  it("keeps words a save on leaving couldn't keep, and shows them with the change next time", async () => {
    setup();
    state.saveAnswers.push({
      reason: "widget_changed",
      message: "This card changed or was answered. Look at it again.",
    });
    {
      await using _left = await render(view());
      await userEvent.type(page.getByLabelText("Subject"), " for November");
    }
    expect(state.saved).toEqual([
      expect.objectContaining({
        revision: 2,
        edit: expect.objectContaining({ subject: "Invoice for November" }),
      }),
    ]);

    // Back on the chat, the card changed meanwhile: the words are there with why they weren't
    // kept, and Save carries the card on screen only when pressed again.
    await using _back = await render(
      view(mail({ revision: 3, send: { from: BILLING, account: BILLING } })),
    );
    await expect.element(page.getByLabelText("Subject")).toHaveValue("Invoice for November");
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("This card changed or was answered. Look at it again.");
    await expect.element(fromLine().last()).toHaveTextContent(BILLING);
    expect(state.saved).toHaveLength(1);
    await userEvent.click(page.getByRole("button", { name: "Save", exact: true }));
    expect(state.saved[1]).toMatchObject({
      revision: 3,
      edit: { subject: "Invoice for November" },
    });
  });
});

// Chief of staff asked Rhea whether to close a task, and marks it done if nobody answers.
const asked = (change: Record<string, unknown> = {}): AvalonWidget =>
  ({
    ...mail(),
    widgetId: "choice:q1",
    messageId: "q1",
    revision: 1,
    state: {
      question: "Can we close Design the booking flow screens?",
      detail: null,
      options: [
        { optionId: "option-1", label: "Keep open" },
        { optionId: "option-2", label: "Mark W-1 done" },
      ],
      untilAnswered: true,
      answer: null,
    },
    ...change,
  }) as never;
describe("an agent's open question", () => {
  it("marks a taken default's note Undone, with who and when, once it is put back", async () => {
    setup();
    const note = (personId: string, name: string) =>
      asked({
        closedAt: "2026-11-19T09:00:30.000Z",
        state: {
          question: "Nobody answered, so I went with “Mark W-1 done” for W-1 Design the screens.",
          detail: null,
          options: [
            { optionId: "option-1", label: "Undo" },
            { optionId: "option-2", label: "Keep it" },
          ],
          untilAnswered: true,
          outcome: {
            title: "Undone",
            text: "Put W-1 “Design the screens” back as it was.",
            undone: { personId, name, at: "2026-11-19T09:00:30.000Z" },
          },
          answer: null,
        },
      });
    await using screen = await render(view(note("rhea", "Rhea Kapoor")));
    await expect.element(page.getByText(/^Undone by you at .+\.$/)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Undo" })).not.toBeInTheDocument();
    await screen.rerender(view(note("zoya", "Zoya Sheikh")));
    await expect.element(page.getByText(/^Undone by Zoya Sheikh at .+\.$/)).toBeVisible();
  });

  it("dismisses without choosing, collapses to Dismissed with Undo, and opens again on Undo", async () => {
    setup();
    const question = "Can we close Design the booking flow screens?";
    const dismissed = (personId: string, name: string) =>
      asked({
        revision: 2,
        awaiting: [],
        closedAt: "2026-11-19T09:00:30.000Z",
        state: {
          ...(asked().state as object),
          dismissed: { personId, name, at: "2026-11-19T09:00:30.000Z" },
        },
      });
    await using screen = await render(view(asked()));
    await userEvent.click(
      page.getByRole("button", { name: "Dismiss this question without choosing" }),
    );
    expect(state.acted).toMatchObject([
      { widgetId: "choice:q1", revision: 1, actionId: "dismiss" },
    ]);
    await screen.rerender(view(dismissed("rhea", "Rhea Rao")));
    await expect.element(page.getByText("Dismissed", { exact: true })).toBeVisible();
    await expect.element(page.getByText(question, { exact: false })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Keep open" })).not.toBeInTheDocument();
    await userEvent.click(
      page.getByRole("button", { name: "Undo dismiss and show the question again" }),
    );
    expect(state.acted.at(-1)).toMatchObject({ revision: 2, actionId: "undismiss" });
    await screen.rerender(view(asked({ revision: 3 })));
    await expect.element(page.getByRole("button", { name: "Keep open" })).toBeVisible();
    // Someone else's copy reads who dismissed it, with no Undo; a mail's Confirm has no Dismiss.
    await screen.rerender(view(dismissed("zoya", "Zoya Sheikh")));
    await expect.element(page.getByText("Dismissed by Zoya Sheikh")).toBeVisible();
    await expect.element(page.getByRole("button", { name: /^Undo/ })).not.toBeInTheDocument();
    await screen.rerender(view(mail()));
    await expect.element(page.getByRole("button", { name: "Send", exact: true })).toBeVisible();
    await expect.element(page.getByRole("button", { name: /^Dismiss/ })).not.toBeInTheDocument();
  });

  it("opens an inline Why prompt before a mail's Don't send, lets the user back out, and submits once confirmed", async () => {
    setup();
    await using _screen = await render(view());
    await userEvent.click(page.getByRole("button", { name: "Don't send" }));
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
    await expect.element(page.getByLabelText("Why?")).toBeVisible();
    expect(state.acted).toHaveLength(0);

    // Backing out keeps the card open without answering.
    await userEvent.click(page.getByRole("button", { name: "Back" }));
    await expect.element(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled();
    await expect.element(page.getByRole("button", { name: "Don't send" })).toBeVisible();
    expect(state.acted).toHaveLength(0);

    // Confirming it sends the negative option once.
    await userEvent.click(page.getByRole("button", { name: "Don't send" }));
    await userEvent.click(page.getByRole("button", { name: "Don't send" }));
    await vi.waitFor(() => expect(state.acted).toHaveLength(1));
    expect(state.acted[0]).toMatchObject({ widgetId: "choice:m1", value: "option-2" });
  });

  it("a mail's folded row says who sent it, or who chose not to", async () => {
    setup();
    const settled = (optionId: string, by: string, name: string, outcome: object | null) => {
      const card = mail({ send: { outcome } });
      const answer = { optionId, personId: by, via: "tap", emoji: null, answeredAt: AT };
      return {
        ...card,
        awaiting: [],
        closedAt: AT,
        state: { ...(card.state as object), answer, decidedBy: { personId: by, name } },
      } as never;
    };
    await using screen = await render(view(settled("option-2", "rhea", "Rhea Kapoor", null)));
    await expect
      .element(page.getByRole("button", { name: /^You chose not to send it/ }))
      .toBeVisible();
    const sent = { state: "sent", reason: null, at: AT };
    await screen.rerender(view(settled("option-1", "meera", "Meera Shah", sent)));
    await expect.element(page.getByRole("button", { name: /^Meera Shah sent it/ })).toBeVisible();
  });
});

// Avalon asked Rhea who takes what Zoya looked after when she left; Meera, a co-owner, has a copy.
const HELD = "1 open deal and 2 clients";
const leaver = (change: Record<string, unknown> = {}): AvalonWidget =>
  ({
    ...mail(),
    widgetId: "choice:l1",
    messageId: "l1",
    revision: 1,
    state: {
      question: `Zoya left the team and looked after ${HELD}. Who takes them?`,
      detail:
        "Until someone chooses, they stay in Zoya's name and can still be found.\n\nGive them to Arjun: Arjun looks after every one from now on, and is told once\nLeave them as they are: They stay in Zoya's name, and are Zoya's again if Zoya comes back",
      options: [
        {
          optionId: "option-1",
          label: "Give them to Arjun",
          action: { line: "Arjun looks after every one from now on, and is told once" },
        },
        {
          optionId: "option-2",
          label: "Leave them as they are",
          action: { line: "They stay in Zoya's name, and are Zoya's again if Zoya comes back" },
        },
      ],
      untilAnswered: true,
      answer: null,
    },
    ...change,
  }) as never;

describe("a leaver's card", () => {
  it("offers Give them to… and Leave them as they are with what each does, taps the one chosen, then says what happened", async () => {
    setup();
    await using screen = await render(view(leaver()));
    await expect
      .element(page.getByRole("button", { name: "Give them to Arjun" }))
      .toHaveAttribute("title", "Arjun looks after every one from now on, and is told once");
    await expect
      .element(page.getByRole("button", { name: "Leave them as they are" }))
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Give them to Arjun" }));
    expect(state.acted).toMatchObject([
      { widgetId: "choice:l1", revision: 1, actionId: "choose", value: "option-1" },
    ]);
    const given = `Arjun now looks after ${HELD} that Zoya looked after, and was told. To move one on, change who looks after it on its page.`;
    await screen.rerender(
      view(
        leaver({
          revision: 2,
          closedAt: "2026-11-19T09:00:30.000Z",
          state: {
            ...(leaver().state as object),
            outcome: { title: "Given to Arjun", text: given },
            answer: {
              optionId: "option-1",
              personId: "rhea",
              via: "tap",
              emoji: null,
              answeredAt: "2026-11-19T09:00:30.000Z",
            },
          },
        }),
      ),
    );
    const toggle = page.getByRole("button", { name: /Given to Arjun/ });
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    await expect.element(page.getByText(given)).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Give them to Arjun" }))
      .not.toBeInTheDocument();
    // Meera's copy, closed by Rhea's answer: what was chosen, and no buttons.
    const closed = `Rhea left them as they are. ${HELD} stay in Zoya's name. If Zoya comes back with a new link, they are Zoya's again.`;
    await screen.rerender(
      view(
        leaver({
          revision: 2,
          closedAt: "2026-11-19T09:00:30.000Z",
          awaiting: [],
          state: {
            ...(leaver().state as object),
            outcome: { title: "Left as they are", text: closed },
          },
        }),
      ),
    );
    await expect.element(page.getByText(closed).first()).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Leave them as they are" }))
      .not.toBeInTheDocument();
  });
});

// Tidewater Freight's bills, read in Rhea's chat with Finance.
const bills = (state: Record<string, unknown> = {}, revision = 3): AvalonWidget =>
  ({
    orgId: AvalonOrgId.make("org-1"),
    chatId: "finance-rhea",
    widgetId: "bills:b-1",
    messageId: "m9",
    widgetClass: "native",
    type: "bill_batch",
    revision,
    state: {
      text: "48 bills from 17 photos: 41 read cleanly, 7 need you.",
      batchId: "b-1",
      status: "done",
      total: 17,
      done: 17,
      counts: { read: 41, duplicate: 1, unreadable: 6, already: 0 },
      addedBy: "rhea",
      totals: [
        {
          currency: "INR",
          categories: [
            { category: "Meals", amount: "4320" },
            { category: "No category", amount: "300" },
          ],
        },
      ],
      needs: [{ name: "Photo 3, bill 2", reason: "no date printed." }],
      needsMore: 6,
      keepable: { count: 41, revision: "0123456789abcdef01234567" },
      ...state,
    },
    source: null,
    feed: null,
    awaiting: [],
    pinnedAt: null,
    closedAt: null,
    updatedAt: "2026-11-19T09:00:00.000Z",
  }) as never;

describe("the bills card's Keep", () => {
  const keep = (count = 41) =>
    page.getByRole("button", { name: `Keep all ${count} that read cleanly` });

  it("keeps the set the card holds, once for two quick taps", async () => {
    setup();
    let open = () => {};
    state.keepGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    await using _screen = await render(view(bills()));
    await expect.element(page.getByText("Meals ₹4,320 · No category ₹300")).toBeVisible();
    await expect.element(page.getByText("Photo 3, bill 2: no date printed.")).toBeVisible();
    await expect.element(page.getByText("And 6 more in Review.")).toBeVisible();
    const button = keep().element() as HTMLButtonElement;
    button.click();
    button.click();
    open();
    await expect.element(keep()).toBeEnabled();
    expect(state.kept).toEqual([
      {
        orgId: "org-1",
        batchId: "b-1",
        clientRequestId: expect.any(String),
        expect: { count: 41, revision: "0123456789abcdef01234567" },
      },
    ]);
  });

  it("says the bills changed and waits for the card to be drawn again; any other failure can be tried again", async () => {
    setup();
    state.keepAnswers.push("changed");
    await using screen = await render(view(bills()));
    await userEvent.click(keep());
    const stale = page.getByText("These bills changed since this card was drawn: look again.");
    await expect.element(stale).toBeVisible();
    await expect.element(keep()).toBeDisabled();
    // The host draws the card again: a new set, and Keep for it.
    await screen.rerender(
      view(bills({ keepable: { count: 40, revision: "fedcba9876543210fedcba98" } }, 4)),
    );
    await expect.element(stale).not.toBeInTheDocument();
    state.keepAnswers.push("refused");
    await userEvent.click(keep(40));
    await expect.element(page.getByText("Avalon Flow is busy.")).toBeVisible();
    await expect.element(keep(40)).toBeEnabled();
    // Tried again, the same snapshot is the same request.
    await userEvent.click(keep(40));
    await expect.element(page.getByText("Avalon Flow is busy.")).not.toBeInTheDocument();
    expect(state.kept.map((input) => input.clientRequestId)).toEqual([
      expect.any(String),
      state.kept[2]!.clientRequestId,
      state.kept[1]!.clientRequestId,
    ]);
    expect(state.kept[0]!.clientRequestId).not.toBe(state.kept[1]!.clientRequestId);
  });

  it("offers Review alone on a card an older host drew, and while it reads", async () => {
    setup();
    await using screen = await render(view(bills({ keepable: undefined })));
    await expect.element(page.getByRole("link", { name: "Review" })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: /that read cleanly$/ }))
      .not.toBeInTheDocument();
    await screen.rerender(
      view(bills({ status: "reading", text: "Reading 17 photos: 30 bills read so far." })),
    );
    await expect.element(page.getByText("Reading 17 photos: 30 bills read so far.")).toBeVisible();
    await expect.element(page.getByRole("link", { name: "Review" })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: /that read cleanly$/ }))
      .not.toBeInTheDocument();
  });
});

// Finance asks the owners to correct an invented client's payment: a protected, sealed action.
const PAYMENT_LINE =
  "Takes back the ₹1,18,000 payment and records ₹1,16,820 with the fee, in one step.";
const paymentBlocks = {
  v: 1,
  show: [
    {
      type: "text",
      text: "The bank shows ₹1,16,820 arrived, not ₹1,18,000.",
      fallback: "The bank shows ₹1,16,820 arrived.",
    },
    {
      type: "table",
      rows: [
        { label: "Invoice", value: "INV/26-27/004 · Juniper Cold Chain" },
        { label: "Received", value: "₹1,16,820.00", was: "₹1,18,000.00" },
        { label: "Platform fee", value: "₹1,180.00" },
      ],
      fallback: "Received ₹1,16,820.00 (was ₹1,18,000.00).",
    },
  ],
  ask: [],
  buttons: [
    { id: "leave", label: "Leave it as recorded", does: "answer" },
    {
      id: "record",
      label: "Record correction",
      main: true,
      does: { action: "payment.correct" },
      protected: true,
      line: PAYMENT_LINE,
    },
  ],
  status: { text: "Owners · due today" },
};
const oneAsk = (blocks: unknown, change: Record<string, unknown> = {}): AvalonWidget =>
  asked({
    chatId: "finance-rhea",
    widgetId: "choice:a1",
    messageId: "a1",
    awaiting: [],
    state: {
      question: "Correct the Juniper Cold Chain payment?",
      detail: "The bank shows ₹1,16,820 arrived, not ₹1,18,000.",
      options: [
        { optionId: "record", label: "Record correction" },
        { optionId: "leave", label: "Leave it as recorded" },
      ],
      askId: "ask-1",
      addressedTo: { kind: "owner_level" },
      blocks,
      answer: null,
      ...change,
    },
  });

describe("an ask card", () => {
  it("keeps what was typed when its row leaves the page, and sends it", async () => {
    setup();
    const blocks = {
      v: 1,
      show: [],
      ask: [
        { type: "value", id: "terms", label: "Payment terms", value: "30 days", fallback: "Terms" },
      ],
      buttons: [{ id: "save", label: "Save the terms", does: "submit", main: true }],
    };
    const terms = () => page.getByRole("textbox", { name: "Payment terms" });
    await using screen = await render(view(oneAsk(blocks)));
    await terms().fill("45 days");
    await screen.rerender(<p>Another chat</p>);
    await screen.rerender(view(oneAsk(blocks)));
    await expect.element(terms()).toHaveValue("45 days");
    await page.getByRole("button", { name: "Save the terms" }).click();
    await expect
      .poll(() => state.acted)
      .toMatchObject([{ value: { button: "save", values: { terms: "45 days" } } }]);
  });

  it("a Reply in words box says when its words are too long to send, and holds Send", async () => {
    await using screen = await render(
      <AvalonAskWordsBox
        label="Your answer"
        value={"x".repeat(1_000_001)}
        sending={false}
        onChange={() => {}}
        onCancel={() => {}}
        onSend={() => {}}
      />,
    );
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("Too long to send: 1,000,001 of 1,000,000 characters.");
    await expect.element(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it.each([
    {
      name: "a money proposal",
      text: Array.from(
        { length: 14 },
        (_, at) => `Invented line ${at + 1}: ₹${at + 1},000.00`,
      ).join("\n"),
      buttons: [
        {
          id: "option-1",
          label: "Record the payment",
          line: "See the exact figures above.",
          main: true,
          protected: true,
          does: { action: "payment.correct" },
        },
        { id: "option-2", label: "Not now", does: "answer" },
      ],
    },
    {
      name: "an agent's ask",
      text: "Invented terms for the warehouse lease, as the landlord sent them. ".repeat(20).trim(),
      buttons: [
        { id: "option-1", label: "Sign it", does: "answer" },
        { id: "option-2", label: "Ask for changes", does: "answer" },
      ],
    },
  ])(
    "$name built from blocks shows every word while it waits for its answer",
    async ({ text, buttons }) => {
      setup();
      const blocks = {
        v: 1,
        show: [{ type: "text", text, fallback: text.slice(0, 600) }],
        ask: [],
        buttons,
      };
      const end = text.slice(-12).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      await using screen = await render(view(oneAsk(blocks, { detail: text })));
      await expect.element(screen.getByText(new RegExp(end))).toBeVisible();
      await expect.element(page.getByRole("button", { name: "Show more" })).not.toBeInTheDocument();
      await expect.element(page.getByRole("button", { name: buttons[0]!.label })).toBeVisible();
    },
  );

  it("a card waiting for its answer shows its whole long detail; once answered it folds", async () => {
    setup();
    const lines = Array.from({ length: 30 }, (_, at) => `Invented term ${at + 1}.`);
    const detail = lines.join("\n");
    await using screen = await render(view(oneAsk(null, { detail })));
    await expect.element(screen.getByText(/Invented term 30\./)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Show more" })).not.toBeInTheDocument();
    await screen.rerender(
      view(
        oneAsk(null, {
          detail,
          answer: {
            optionId: "record",
            personId: "rhea",
            via: "tap",
            emoji: null,
            answeredAt: "2026-11-19T09:30:00.000Z",
          },
        }),
      ),
    );
    await expect.element(screen.getByText(/Invented term 30\./)).not.toBeInTheDocument();
    const toggle = page.getByRole("button", { name: /Record correction/ });
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    await expect.element(page.getByRole("button", { name: "Show more" })).toBeVisible();
    await expect.element(screen.getByText(/Invented term 30\./)).not.toBeInTheDocument();
    await page.getByRole("button", { name: "Show more" }).click();
    await expect.element(screen.getByText(/Invented term 30\./)).toBeVisible();
  });

  it("an ask with a protected button draws one primary button, first in one row, with its facts line above it", async () => {
    setup();
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(1280, 800);
    await using _viewport = {
      [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
    };
    await using screen = await render(view(oneAsk(paymentBlocks)));
    await expect.element(screen.getByText("For owners")).toBeVisible();
    await expect.element(screen.getByText("Owners · due today")).toBeVisible();
    const record = page.getByRole("button", { name: "Record correction" });
    const leave = page.getByRole("button", { name: "Leave it as recorded" });
    await expect.element(record).toHaveClass("bg-primary");
    await expect.element(leave).not.toHaveClass("bg-primary");
    await expect.element(record).toHaveAccessibleDescription(PAYMENT_LINE);
    const [main, quiet] = [record.element(), leave.element()].map((one) =>
      one.getBoundingClientRect(),
    );
    const line = screen.getByText(PAYMENT_LINE).element().getBoundingClientRect();
    // Main first, in one row with the quiet one, and the facts line read before either.
    expect(main!.left).toBeLessThan(quiet!.left);
    expect(main!.top).toBe(quiet!.top);
    expect(line.bottom).toBeLessThanOrEqual(main!.top);
    // The table's before and after are both there; the legacy detail is not drawn twice.
    await expect.element(screen.getByText("₹1,18,000.00")).toBeVisible();
    await expect.element(screen.getByText("₹1,16,820.00")).toBeVisible();
    await userEvent.click(record);
    expect(state.acted).toMatchObject([
      { widgetId: "choice:a1", revision: 1, actionId: "choose", value: "record" },
    ]);
  });

  it("a fill ask submits Rhea's typed amount", async () => {
    setup();
    const fill = {
      v: 1,
      show: [{ type: "text", text: "From their signed order.", fallback: "Signed order." }],
      ask: [
        {
          type: "value",
          id: "amount",
          label: "Amount received",
          value: "1,18,000",
          format: "amount",
          fallback: "Amount received",
        },
        { type: "value", id: "terms", label: "Payment terms", value: "30 days", fallback: "Terms" },
      ],
      buttons: [
        { id: "save", label: "Save to Juniper Cold Chain", does: "submit", main: true },
        { id: "not-now", label: "Not now", does: "answer" },
      ],
    };
    await using _screen = await render(
      view(
        oneAsk(fill, {
          addressedTo: { kind: "person", personId: "rhea" },
          askedBy: "Finance asks",
        }),
      ),
    );
    await expect.element(page.getByText("For Rhea Kapoor")).toBeVisible();
    const amount = page.getByLabelText("Amount received");
    await expect.element(amount).toHaveValue("1,18,000");
    await userEvent.clear(amount);
    await userEvent.type(amount, "1,16,820");
    await userEvent.click(page.getByRole("button", { name: "Save to Juniper Cold Chain" }));
    expect(state.acted).toMatchObject([
      {
        widgetId: "choice:a1",
        actionId: "submit",
        value: { button: "save", values: { amount: "1,16,820", terms: "30 days" } },
      },
    ]);
    await expect.element(page.getByLabelText("Amount received")).not.toBeInTheDocument();
  });

  it("a Something else ask opens its box under the buttons on a tap, and a direct chat drops For", async () => {
    setup();
    const other = {
      v: 1,
      show: [],
      ask: [{ type: "words", id: "words", label: "Something else", fallback: "Own words." }],
      buttons: [
        { id: "go", label: "Done, go ahead", main: true, does: "answer" },
        { id: "else", label: "Something else", does: "submit" },
      ],
    };
    const forRhea = oneAsk(other, { addressedTo: { kind: "person", personId: "rhea" } });
    await using screen = await render(view(forRhea, false));
    await expect.element(page.getByText("For Rhea Kapoor")).toBeVisible();
    await screen.rerender(view(forRhea, true));
    await expect.element(screen.getByText("Done, go ahead")).toBeVisible();
    await expect.element(page.getByText("For Rhea Kapoor")).not.toBeInTheDocument();
    await expect.element(page.getByRole("textbox")).not.toBeInTheDocument();
    const open = page.getByRole("button", { name: "Something else" });
    await userEvent.click(open);
    await expect.element(open).toHaveAttribute("aria-expanded", "true");
    const box = page.getByRole("textbox", { name: "Something else" });
    expect(open.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
      box.element().getBoundingClientRect().top,
    );
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await expect.element(page.getByRole("textbox")).not.toBeInTheDocument();
    expect(state.acted).toEqual([]);
    await userEvent.click(open);
    await userEvent.type(page.getByRole("textbox", { name: "Something else" }), "Hold it");
    await userEvent.click(page.getByRole("button", { name: "Send" }));
    expect(state.acted).toMatchObject([
      { actionId: "submit", value: { button: "else", words: "Hold it" } },
    ]);
    // The box and its Send go once the answer holds; focus stays on the card, not the page.
    await expect.element(page.getByRole("button", { name: "Send" })).not.toBeInTheDocument();
    await expect.element(page.getByRole("region")).toHaveFocus();
  });

  it("a card with malformed blocks draws its legacy question and options", async () => {
    setup();
    // The same card with blocks this build draws them; malformed, it is today's card.
    await using screen = await render(view(oneAsk(paymentBlocks)));
    await expect.element(screen.getByText("For owners")).toBeVisible();
    await screen.rerender(view(oneAsk({ v: 1, show: "not blocks", buttons: [] })));
    await expect.element(screen.getByText("Correct the Juniper Cold Chain payment?")).toBeVisible();
    await expect
      .element(screen.getByText("The bank shows ₹1,16,820 arrived, not ₹1,18,000."))
      .toBeVisible();
    for (const name of ["Record correction", "Leave it as recorded"])
      await expect.element(page.getByRole("button", { name })).not.toHaveClass("bg-primary");
    await expect.element(screen.getByText("For owners")).not.toBeInTheDocument();
  });
});

describe("an ended ask card", () => {
  const closed = (change: Record<string, unknown>) => ({
    ...oneAsk(paymentBlocks, change),
    revision: 2,
    closedAt: "2026-11-19T09:30:00.000Z",
  });

  it("keeps what was asked and says who chose it, and who is told, in two quiet lines", async () => {
    setup();
    await using screen = await render(
      view(
        closed({
          answer: {
            optionId: "record",
            personId: "meera",
            via: "tap",
            emoji: null,
            answeredAt: "2026-11-19T09:30:00.000Z",
          },
          decidedBy: { personId: "meera", name: "Meera Shah" },
          outcome: { title: "Payment corrected", text: "Recorded ₹1,16,820 with the fee." },
          toldTo: "Dispatch",
        }),
      ),
    );
    const statusLine = page.getByRole("button", {
      name: /Meera Shah chose “Record correction”.*Correct the Juniper Cold Chain payment\?/,
    });
    await expect.element(statusLine).toHaveAttribute("aria-expanded", "false");
    await expect
      .element(page.getByRole("button", { name: "Leave it as recorded" }))
      .not.toBeInTheDocument();
    await expect.element(screen.getByText("₹1,18,000.00")).not.toBeInTheDocument();
    await userEvent.click(statusLine);
    await expect.element(statusLine).toHaveAttribute("aria-expanded", "true");
    await expect.element(screen.getByText("Dispatch is told Meera Shah answered.")).toBeVisible();
  });

  it("an answer in words keeps the person's own words", async () => {
    setup();
    await using screen = await render(
      view(
        closed({
          decidedBy: { personId: "rhea", name: "Rhea Kapoor" },
          answerWords: "Leave it, the fee is theirs to cover.",
          outcome: { title: "Answered", text: "Replied in words" },
        }),
      ),
    );
    await expect
      .element(
        screen.getByRole("button", {
          name: /You replied: “Leave it, the fee is theirs to cover\.”.*Correct the Juniper Cold Chain payment\?/,
        }),
      )
      .toBeVisible();
    await expect.element(screen.getByText("Replied in words")).not.toBeInTheDocument();
  });

  it("a filled-in card says each field's value as the phone does; a long one opens on a press", async () => {
    setup();
    const tapped = (answerWords: string | undefined) =>
      closed({
        answer: {
          optionId: "record",
          personId: "rhea",
          via: "tap",
          emoji: null,
          answeredAt: "2026-11-19T09:30:00.000Z",
        },
        decidedBy: { personId: "rhea", name: "Rhea Kapoor" },
        ...(answerWords === undefined ? {} : { answerWords }),
        outcome: { title: "Answered", text: "Record correction" },
      });
    const said =
      "Amount received: 1,18,000 · Payment terms: 30 days from the invoice date, paid by bank transfer";
    await using screen = await render(view(tapped(said)));
    const line = page.getByRole("button", { name: new RegExp(`You answered: “${said}”`) });
    await expect.element(line).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(line);
    await expect.element(line).toHaveAttribute("aria-expanded", "true");
    await expect.element(screen.getByText(`You answered: “${said}”`).last()).toBeVisible();

    await screen.rerender(view(tapped("₹1,16,820")));
    await expect.element(screen.getByText(/You answered: “₹1,16,820”/).first()).toBeVisible();

    // A card answered by its button alone has no line from the server: who chose what.
    await screen.rerender(view(tapped(undefined)));
    await expect.element(screen.getByText(/You chose “Record correction”\./).first()).toBeVisible();
  });
});

const WAITING_OPEN_KEY = "avalon:chats:waiting-open";

/**
 * Waiting on you with its rows; a chat not in `chats` is someone else's. Unfolded as this browser
 * last left it, unless `kept` says to start as a browser that never touched the fold.
 */
async function renderWaiting(
  item: AvalonWaitingItem,
  chats: ReadonlyArray<AvalonChatSummary>,
  items: ReadonlyArray<AvalonWaitingItem> = [item],
  kept: "open" | "untouched" | "as left" = "open",
) {
  if (kept === "open") localStorage.setItem(WAITING_OPEN_KEY, "true");
  else if (kept === "untouched") localStorage.removeItem(WAITING_OPEN_KEY);
  const screen = await render(
    <AppAtomRegistryProvider>
      <AvalonWaiting
        meIn={() => item.personId}
        waiting={items}
        waitsFor={[]}
        chats={chats}
        directory={{ known: true, agentNames: new Map(), me: new Set(), retiredAgents: new Set() }}
        environmentId={EnvironmentId.make("env-1")}
        onReread={() => {}}
      />
    </AppAtomRegistryProvider>,
  );
  if (kept === "open")
    await expect
      .element(page.getByRole("button", { name: /Waiting on you/ }))
      .toHaveAttribute("aria-expanded", "true");
  return screen;
}

describe("the Waiting on you fold", () => {
  const chats = [{ chatId: "finance-rhea", kind: "direct" } as AvalonChatSummary];
  const question = (n: number) =>
    ({
      waitingId: `waiting-${n}`,
      orgId: "org-1",
      personId: "rhea",
      chatId: "finance-rhea",
      messageId: `a${n}`,
      widgetId: `choice:a${n}`,
      reason: "question",
      createdAt: "2026-11-19T02:30:00.000Z",
      resolvedAt: null,
      resolution: null,
      question: `Question ${n}?`,
    }) as unknown as AvalonWaitingItem;
  const fold = () => page.getByRole("button", { name: /Waiting on you/ });

  it("shows up to three without a click, and stays closed once closed by hand", async () => {
    setup();
    const items = [question(1), question(2), question(3)];
    {
      await using _screen = await renderWaiting(items[0]!, chats, items, "untouched");
      await expect.element(fold()).toHaveAttribute("aria-expanded", "true");
      await expect.element(page.getByText("Question 3?")).toBeVisible();
      await userEvent.click(fold());
      await expect.element(fold()).toHaveAttribute("aria-expanded", "false");
    }
    // Chats drawn again, as after a reload: the fold is as it was left.
    await using _again = await renderWaiting(items[0]!, chats, items, "as left");
    await expect.element(fold()).toHaveAttribute("aria-expanded", "false");
    await expect.element(page.getByText("Question 3?")).not.toBeInTheDocument();
  });

  it("starts folded over more than three, and stays open once opened by hand", async () => {
    setup();
    const items = [question(1), question(2), question(3), question(4)];
    {
      await using _screen = await renderWaiting(items[0]!, chats, items, "untouched");
      await expect.element(fold()).toHaveAttribute("aria-expanded", "false");
      await userEvent.click(fold());
      await expect.element(page.getByText("Question 4?")).toBeVisible();
    }
    await using _again = await renderWaiting(items[0]!, chats, items, "as left");
    await expect.element(fold()).toHaveAttribute("aria-expanded", "true");
  });
});

describe("an ask in Waiting on you", () => {
  it("Waiting on you shows the ask's status and main button; the row opens the card", async () => {
    setup();
    const widget = oneAsk(paymentBlocks);
    state.asks.set("ask-1", { chatId: "finance-rhea", widget });
    const item = {
      waitingId: "waiting-1",
      orgId: "org-1",
      personId: "rhea",
      chatId: "finance-rhea",
      messageId: "a1",
      widgetId: "choice:a1",
      reason: "question",
      createdAt: "2026-11-19T02:30:00.000Z",
      resolvedAt: null,
      resolution: null,
      question: "Correct the Juniper Cold Chain payment?",
      askId: "ask-1",
      status: "Owners",
      ask: {
        agent: "Finance",
        default: null,
        by: "2026-11-26T09:00:00.000Z",
        revision: 1,
        options: [
          { optionId: "record", label: "Record correction" },
          { optionId: "leave", label: "Leave it as recorded" },
        ],
      },
    } as unknown as AvalonWaitingItem;
    await using screen = await renderWaiting(item, []);
    await expect.element(screen.getByText("Owners", { exact: true })).toBeVisible();
    expect(screen.container.textContent).not.toContain("Told at");
    // Short: the main button with its facts line; the row itself opens the whole card.
    await expect.element(screen.getByText(PAYMENT_LINE)).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Record correction" }))
      .toHaveClass("bg-primary");
    await expect
      .element(page.getByRole("button", { name: "Leave it as recorded" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Open" })).not.toBeInTheDocument();
    const row = page.getByRole("button", { name: /Correct the Juniper Cold Chain payment\?/ });
    (row.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    const dialog = page.getByRole("dialog");
    await expect.element(dialog.getByText("For owners")).toBeVisible();
    await expect
      .element(dialog.getByRole("button", { name: "Leave it as recorded" }))
      .toBeVisible();
    expect(state.askReads).toEqual(["ask-1"]);
  });

  it.each([
    { where: "a chat not read yet", kind: null, shown: false },
    { where: "the person's own chat", kind: "direct", shown: false },
    { where: "a group", kind: "team_group", shown: true },
  ] as const)("Waiting on you warns of a shared answer only in $where", async ({ kind, shown }) => {
    setup();
    state.asks.set("ask-1", { chatId: "finance-rhea", widget: oneAsk(paymentBlocks) });
    const item = {
      waitingId: "waiting-1",
      orgId: "org-1",
      personId: "rhea",
      chatId: "finance-rhea",
      messageId: "a1",
      widgetId: "choice:a1",
      reason: "question",
      createdAt: "2026-11-19T02:30:00.000Z",
      resolvedAt: null,
      resolution: null,
      question: "Correct the Juniper Cold Chain payment?",
      askId: "ask-1",
      ask: {
        agent: "Finance",
        default: null,
        by: "2026-11-26T09:00:00.000Z",
        revision: 1,
        options: [
          { optionId: "record", label: "Record correction" },
          { optionId: "leave", label: "Leave it as recorded" },
        ],
      },
    } as unknown as AvalonWaitingItem;
    const chats = kind === null ? [] : [{ chatId: "finance-rhea", kind } as AvalonChatSummary];
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonWaitingAsk
          ask={avalonWaitingAskView(item, POSTED)!}
          item={item}
          viewerPersonId={item.personId}
          environmentId={EnvironmentId.make("env-1")}
          chats={chats}
          onReread={() => {}}
        />
        <AvalonAskDialog
          askId={item.askId!}
          environmentId={EnvironmentId.make("env-1")}
          orgId={item.orgId}
          viewerPersonId={item.personId}
          chats={chats}
          label="Correct the Juniper Cold Chain payment?"
          open
          onOpenChange={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    const line = "Everyone in this chat will see your answer.";
    const dialog = page.getByRole("dialog");
    await expect.element(dialog.getByText("For owners")).toBeVisible();
    // The dialog is portalled out of the container, so the container is the inline row alone.
    expect(screen.container.textContent?.includes(PAYMENT_LINE)).toBe(true);
    expect(screen.container.textContent?.includes(line)).toBe(shown);
    expect(dialog.element().textContent?.includes(line)).toBe(shown);
  });
});

describe("T3's secret request in a company chat", () => {
  const asked = (secretStatus: "pending" | "saved"): AvalonWidget =>
    ({
      ...mail(),
      widgetId: `${STORED_ID.secretRequest}secret-1`,
      type: "secret_request",
      state: {
        type: "secret_request",
        threadId: "chief-thread",
        id: "secret-1",
        label: "GST portal password",
        reason: "To file this month's return.",
        delivery: "file",
        secretStatus,
      },
      closedAt: secretStatus === "pending" ? null : "2026-11-19T09:05:00.000Z",
    }) as never;

  it("draws T3's own card to answer, and once answered says so without the value", async () => {
    const screen = await render(view(asked("pending"), true));
    await expect.element(screen.getByText("GST portal password")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Save" })).toBeInTheDocument();
    // Before the answer, it says what the answered card will: where the value goes, no more.
    await expect
      .element(
        screen.getByText("Goes into a file the agent can read for 24 hours. Not shown in chat."),
      )
      .toBeVisible();
    expect(screen.container.textContent).not.toMatch(/secur|privat/i);
    await screen.unmount();

    // Answered, it says where the value went, in full even on a phone-wide screen.
    await page.viewport(390, 700);
    await using answered = await render(view(asked("saved"), true));
    const line = answered.getByText(
      "GST portal password · In a file the agent can read for 24 hours. Not shown in chat.",
    );
    await expect.element(line).toBeVisible();
    const shown = line.element() as HTMLElement;
    expect(shown.scrollWidth).toBeLessThanOrEqual(shown.clientWidth + 1);
    expect(answered.container.querySelector("input")).toBeNull();
  });

  it("draws a connection's key card at 390, naming its one use before and after", async () => {
    await page.viewport(390, 700);
    const key = (secretStatus: "pending" | "saved"): AvalonWidget =>
      ({
        ...asked(secretStatus),
        state: {
          ...(asked(secretStatus).state as object),
          label: "ShipBob key",
          delivery: undefined,
          reason: "It expired; make a new one under ShipBob → Integrations.",
          use: { kind: "connection_key", label: "ShipBob" },
        },
      }) as never;
    const words = "Used once to replace ShipBob's key. Not stored in chat.";
    const screen = await render(view(key("pending"), true));
    await expect.element(screen.getByText("ShipBob key")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Save" })).toBeInTheDocument();
    await expect.element(screen.getByText(words)).toBeVisible();
    expect(screen.container.textContent).not.toMatch(/24 hours|the agent can read|secur|privat/i);
    await screen.unmount();

    await using answered = await render(view(key("saved"), true));
    const line = answered.getByText(`ShipBob key · ${words}`);
    await expect.element(line).toBeVisible();
    const shown = line.element() as HTMLElement;
    expect(shown.scrollWidth).toBeLessThanOrEqual(shown.clientWidth + 1);
    expect(answered.container.querySelector("input")).toBeNull();
  });

  it("says a reply's file goes when the reply ends, or within 25 hours", async () => {
    await page.viewport(390, 700);
    const file = (secretStatus: "pending" | "saved"): AvalonWidget =>
      ({
        ...asked(secretStatus),
        state: { ...(asked(secretStatus).state as object), delivery: "file", lifetime: "reply" },
      }) as never;
    const screen = await render(view(file("pending"), true));
    await expect
      .element(
        screen.getByText(
          "Goes into a file on the company's computer for this reply, deleted when it ends or within 25 hours. Not shown in chat.",
        ),
      )
      .toBeVisible();
    await screen.unmount();
    await using answered = await render(view(file("saved"), true));
    await expect
      .element(answered.getByText(/Saved to a file on the company's computer for that reply/))
      .toBeVisible();
  });
});

describe("an ask card in a chat others read", () => {
  it("says before anyone answers that everyone in the chat will see the answer", async () => {
    setup();
    const line = "Everyone in this chat will see your answer.";
    await using screen = await render(view(oneAsk(paymentBlocks), false));
    await expect.element(screen.getByText(line)).toBeVisible();
    // In the person's own chat with the agent, no one else reads it.
    await screen.rerender(view(oneAsk(paymentBlocks), true));
    await expect.element(screen.getByText(line)).not.toBeInTheDocument();
  });
});

// The card Avalon Flow posts when a run has been quiet: its Stop follows the one stopping rule.
const stalled = (chatId: string): AvalonWidget =>
  ({
    ...mail(),
    chatId,
    widgetId: `choice:${chatId}`,
    state: {
      question:
        "Still working on “the float”: no sign of progress for 15 minutes. Keep going or stop?",
      detail:
        "Keep going: It keeps working; Avalon Flow asks again if it stays quiet for an hour\nStop: It stops; what it had done so far stays",
      options: [
        {
          optionId: "option-1",
          label: "Keep going",
          action: {
            line: "It keeps working; Avalon Flow asks again if it stays quiet for an hour",
          },
        },
        {
          optionId: "option-2",
          label: "Stop",
          action: { line: "It stops; what it had done so far stays", stopsAgent: true },
        },
      ],
      untilAnswered: true,
      answer: null,
    },
  }) as never;

describe("a stalled run's card", () => {
  it("hides Stop when the host says this person may not stop agents there", async () => {
    setup();
    await using _screen = await render(view(stalled("group-member")));
    await expect.element(page.getByRole("button", { name: "Keep going" })).toBeVisible();
    expect(page.getByRole("button", { name: "Stop", exact: true }).query()).toBeNull();
    expect(page.getByText("It stops; what it had done so far stays").query()).toBeNull();
  });

  it("offers Stop to whoever may stop agents in the group", async () => {
    setup();
    await using _screen = await render(view(stalled("group-owner")));
    await expect.element(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  });

  it("keeps Stop in a direct chat without asking who may stop", async () => {
    setup();
    await using _screen = await render(view(stalled("direct-rhea"), true));
    await expect.element(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
    expect(state.membersRead).toEqual([]);
  });
});

describe("withheld group card system notice", () => {
  it("renders a withheld owners-only card as a quiet system line with no card or agent bubble", async () => {
    setup();
    await using screen = await render(
      <AvalonSystemRow
        title={null}
        body="Finance asked the owners a question. · Answered"
        onRetry={null}
        retryDisabled={false}
      />,
    );
    await expect
      .element(screen.getByText("Finance asked the owners a question. · Answered"))
      .toBeVisible();
    expect(screen.getByRole("article").query()).toBeNull();
  });
});

describe("a closed follow-up card", () => {
  const followUp = (actions: ReadonlyArray<string>): AvalonWidget =>
    ({
      orgId: AvalonOrgId.make("org-1"),
      chatId: "cos-rhea",
      widgetId: "deferral:org-1:d-1",
      messageId: "m3",
      widgetClass: "native",
      type: "deferral",
      revision: 3,
      state: {
        itemId: "d-1",
        title: "Check the invented dispatch",
        text: "Deferred.",
        dueAt: "2026-11-20T09:00:00.000Z",
        onDue: "start",
        closed: "cancelled",
        actions,
      },
      source: null,
      feed: null,
      awaiting: [],
      pinnedAt: null,
      closedAt: "2026-11-19T10:00:00.000Z",
      updatedAt: "2026-11-19T10:00:00.000Z",
    }) as never;

  it("offers Start again when its run was stopped and taps it, and nothing once its agent cancelled it", async () => {
    setup();
    {
      await using screen = await render(view(followUp(["start_again"])));
      await userEvent.click(screen.getByRole("button", { name: "Start this follow-up again" }));
      await vi.waitFor(() => expect(state.acted).toHaveLength(1));
      expect(state.acted[0]).toMatchObject({ actionId: "start_again", value: "d-1" });
    }
    await using screen = await render(view(followUp([])));
    await expect.element(screen.getByText(/Cancelled/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Start this follow-up again" }).query()).toBeNull();
    // Cancelled is turned down: its mark is a cross, never the done tick.
    expect(screen.container.querySelector("svg[data-tone]")?.getAttribute("data-tone")).toBe(
      "declined",
    );
  });

  it("isn't offered to a teammate who didn't set it, and a refused tap shows the host's words", async () => {
    setup();
    const shared = (asker: string): AvalonWidget => {
      const card = followUp(["start_again"]);
      return {
        ...card,
        state: {
          ...(card.state as object),
          onDue: "remind",
          askedBy: { personId: asker, name: "Zoya" },
        },
      } as never;
    };
    state.ownerLevel = false;
    {
      await using screen = await render(view(shared("zoya")));
      await expect.element(screen.getByText(/Cancelled/)).toBeVisible();
      expect(screen.getByRole("button", { name: "Start this follow-up again" }).query()).toBeNull();
    }
    // Rhea set it here; the host refuses anyway (say, she left the chat): its words show.
    state.actRefusal =
      "Only the person who set it or stopped it, or an owner in its chat, can start it again.";
    await using screen = await render(view(shared("rhea")));
    await userEvent.click(screen.getByRole("button", { name: "Start this follow-up again" }));
    await expect
      .element(screen.getByText(/Only the person who set it or stopped it, or an owner/))
      .toBeVisible();
  });
});

describe("owner_check memory review card", () => {
  const ownerCheck = (
    items: ReadonlyArray<{
      readonly itemId: string;
      readonly title: string;
      readonly reason: "past_review" | "misleading" | "old_low_trust" | "no_evidence";
      readonly handled?: "keep" | "update" | "drop";
    }>,
  ): AvalonWidget =>
    ({
      orgId: AvalonOrgId.make("org-1"),
      chatId: "cos-rhea",
      widgetId: "owner-check:1",
      messageId: "m-oc-1",
      widgetClass: "native",
      type: "owner_check",
      revision: 2,
      state: {
        items: items.map((item) => ({ ...item, path: `memory/${item.itemId}.md` })),
      },
      source: null,
      feed: null,
      awaiting: [],
      pinnedAt: null,
      closedAt: null,
      updatedAt: "2026-11-19T10:00:00.000Z",
    }) as never;

  it("renders Memory to review items, handled statuses, and posts Keep/Update/Drop actions", async () => {
    setup();
    const widget = ownerCheck([
      { itemId: "mem-1", title: "Preferred freight carrier", reason: "past_review" },
      { itemId: "mem-3", title: "Warehouse contact", reason: "old_low_trust", handled: "keep" },
      { itemId: "mem-4", title: "Invoice footer note", reason: "no_evidence", handled: "update" },
      { itemId: "mem-5", title: "Retired vendor code", reason: "misleading", handled: "drop" },
    ]);
    await using screen = await render(view(widget));
    await expect.element(screen.getByText("Memory to review")).toBeVisible();
    await expect.element(screen.getByText("Preferred freight carrier")).toBeVisible();
    await expect.element(screen.getByText("Past review date")).toBeVisible();
    await expect.element(screen.getByText("Kept")).toBeVisible();
    await expect.element(screen.getByText("Updated")).toBeVisible();
    await expect.element(screen.getByText("Dropped")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Keep" }));
    await vi.waitFor(() => expect(state.acted).toHaveLength(1));
    expect(state.acted[0]).toMatchObject({
      widgetId: "owner-check:1",
      revision: 2,
      actionId: "keep",
      value: "mem-1",
    });

    await userEvent.click(screen.getByRole("button", { name: "Update" }));
    await vi.waitFor(() => expect(state.acted).toHaveLength(2));
    expect(state.acted[1]).toMatchObject({ actionId: "update", value: "mem-1" });

    await userEvent.click(screen.getByRole("button", { name: "Drop" }));
    await vi.waitFor(() => expect(state.acted).toHaveLength(3));
    expect(state.acted[2]).toMatchObject({ actionId: "drop", value: "mem-1" });
  });

  it("hides action buttons for non-owners", async () => {
    setup();
    state.ownerLevel = false;
    const widget = ownerCheck([
      { itemId: "mem-1", title: "Preferred freight carrier", reason: "past_review" },
    ]);
    await using screen = await render(view(widget));
    await expect.element(screen.getByText("Memory to review")).toBeVisible();
    expect(screen.getByRole("button", { name: "Keep" }).query()).toBeNull();
    expect(screen.getByRole("button", { name: "Update" }).query()).toBeNull();
    expect(screen.getByRole("button", { name: "Drop" }).query()).toBeNull();
  });
});

describe("version-pinned PDF doc card", () => {
  const pdfCard = (): AvalonWidget =>
    ({
      orgId: AvalonOrgId.make("org-1"),
      chatId: "cos-rhea",
      widgetId: "doc:d-14:v1",
      messageId: "m-doc-1",
      widgetClass: "native",
      type: "doc",
      revision: 1,
      state: {
        recordId: "rec-d14",
        key: "D-14",
        title: "Invoice AM-0014",
        version: 2,
        change: {
          at: "2026-11-19T09:00:00.000Z",
          kind: "edited",
          summary: "Draft PDF generated",
          by: { _tag: "agent", agentId: "finance" },
        },
        previousVersion: 1,
        file: {
          attachmentId: "att-draft-v2",
          name: "Invoice-AM-0014-v2.pdf",
          mimeType: "application/pdf",
          bytes: 24_576,
          sha256: "a".repeat(64),
          pages: 1,
          recipe: null,
          inputsHash: "h".repeat(64),
          workerId: "w-1",
          number: null,
          draft: true,
        },
      },
      source: null,
      feed: null,
      awaiting: [],
      pinnedAt: null,
      closedAt: null,
      updatedAt: "2026-11-19T09:00:00.000Z",
    }) as never;

  it("opens this card's pinned PDF directly, hides See changes, and links Details to its version", async () => {
    setup();
    const opened: Array<AvalonPreviewFile> = [];
    const widget = pdfCard();

    await using screen = await render(
      <AvalonOpenHereProvider value={{ file: (file) => opened.push(file), doc: null }}>
        {view(widget)}
      </AvalonOpenHereProvider>,
      { router: "/avalon/env-1/org-1/cos-rhea" },
    );

    await expect.element(screen.getByText("PDF", { exact: true })).toBeVisible();
    expect(screen.getByRole("link", { name: "See changes" }).query()).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Open PDF" }));
    expect(opened).toEqual([
      {
        environmentId: EnvironmentId.make("env-1"),
        attachmentId: "att-draft-v2",
        name: "Invoice-AM-0014-v2.pdf",
        mimeType: "application/pdf",
        sizeBytes: 24_576,
      },
    ]);
    await expect
      .element(screen.getByRole("link", { name: "Details" }))
      .toHaveAttribute("href", expect.stringMatching(/v=2&card=doc(?::|%3A)d-14(?::|%3A)v1/));
  });

  it("shows its pages, size and draft pill, with Download beside Details", async () => {
    setup();
    await using screen = await render(view(pdfCard()), { router: "/avalon/env-1/org-1/cos-rhea" });
    await expect.element(screen.getByText("1 page · 24 KB")).toBeVisible();
    await expect.element(screen.getByText("Draft · v2")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Download" })).toBeVisible();
  });

  it("offers a newer version beside the pinned one it opened, without replacing it", async () => {
    setup();
    const v3 = {
      ...((pdfCard().state as { file: object }).file as object),
      attachmentId: "att-issued-v3",
      name: "Invoice-AM-0014.pdf",
      number: "AM-0014",
      draft: false,
    };
    state.docRead = {
      latest: { version: 3 },
      version: { version: 3, file: v3 },
    };
    const opened: Array<AvalonPreviewFile> = [];
    await using screen = await render(
      <AvalonOpenHereProvider value={{ file: (file) => opened.push(file), doc: null }}>
        {view(pdfCard())}
      </AvalonOpenHereProvider>,
      { router: "/avalon/env-1/org-1/cos-rhea" },
    );
    expect(screen.getByText("Newer version available").query()).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Open PDF" }));
    await expect.element(screen.getByText("Newer version available")).toBeVisible();
    expect(opened.map((file) => file.attachmentId)).toEqual(["att-draft-v2"]);
    await userEvent.click(screen.getByRole("button", { name: "Open latest" }));
    expect(opened.map((file) => file.attachmentId)).toEqual(["att-draft-v2", "att-issued-v3"]);
  });

  it("offers nothing newer when this reader can't read the doc", async () => {
    setup();
    await using screen = await render(view(pdfCard()), { router: "/avalon/env-1/org-1/cos-rhea" });
    await userEvent.click(screen.getByRole("button", { name: "Open PDF" }));
    await vi.waitFor(() => expect(screen.getByText("Draft · v2").query()).not.toBeNull());
    expect(screen.getByText("Newer version available").query()).toBeNull();
  });
});
