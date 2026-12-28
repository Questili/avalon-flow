import { AVALON_MESSAGE_MAX_LENGTH } from "@t3tools/client-runtime/avalon/avalonOutbox";
import { buildAvalonFeedRows } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { AVALON_CARD_REREAD_COPY } from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import { makeAvalonFixtureMessages } from "@t3tools/client-runtime/avalon/avalonChatFixtures";
import {
  EnvironmentId,
  AvalonAgentId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonPersonId,
  avalonCodeSpan,
  ThreadId,
  type AvalonMessage,
  type AvalonWidget,
  type AvalonWidgetsActInput,
  STORED_ID,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonFilePreviewHost } from "./AvalonFilePreview";
import { AvalonMarkdown } from "./AvalonMarkdown";
import { avalonOutbox } from "./avalonOutbox";
import {
  AvalonDraftRow,
  AvalonMessageRow,
  AvalonPendingRow,
  AvalonRelayRow,
  AvalonSystemRow,
} from "./AvalonMessageRows";
import { outsideRequests } from "./outsideRequests.testkit";

const state = vi.hoisted(() => ({
  /** What `avalon.asks.get` gives this reader, by ask id; any other id is a line. */
  asks: new Map<string, unknown>(),
  reads: [] as Array<string>,
  acted: [] as Array<AvalonWidgetsActInput>,
  /** How each tap is answered, in order: a refusal in the host's words, or none for done. */
  refusals: [] as Array<string>,
  /** Asks the host doesn't answer for, by id. */
  unread: new Set<string>(),
}));

vi.mock(import("~/state/use-atom-command"), async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand: (() => async (value: { readonly input: AvalonWidgetsActInput }) => {
      state.acted.push(value.input);
      const refused = state.refusals.shift();
      if (refused === undefined) return AsyncResult.success({});
      const { Cause } = await import("effect");
      const { AvalonChatError } = await import("@t3tools/contracts");
      return AsyncResult.failure(
        Cause.fail(new AvalonChatError({ reason: "widget_changed", message: refused })),
      );
    }) as never,
  };
});
vi.mock(import("./avalonClient"), async (importOriginal) => {
  const actual = await importOriginal();
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  const people = Atom.make(
    AsyncResult.success({ people: [{ personId: "zoya", displayName: "Zoya Sheikh" }] }),
  );
  const cards = new Map<string, Atom.Atom<unknown>>();
  const { Cause } = await import("effect");
  const { AvalonChatError } = await import("@t3tools/contracts");
  const refusedMedia = Atom.make(
    AsyncResult.failure(Cause.fail(new AvalonChatError({ reason: "not_found", message: "gone" }))),
  );
  return {
    ...actual,
    avalonClient: {
      ...actual.avalonClient,
      widgetAction: { label: "avalon:widget:act", permissionAtom: () => allowed },
      people: () => people,
      // Our server signs nothing here: what isn't served shows as its link.
      outsideMediaUrl: () => refusedMedia,
      askCard: (target: { readonly input: { readonly askId: string } }) => {
        const id = target.input.askId;
        const key = JSON.stringify(target.input);
        const card =
          cards.get(key) ??
          Atom.make(() => {
            state.reads.push(id);
            if (state.unread.has(id)) return AsyncResult.failure(Cause.fail(new Error("offline")));
            const ask = state.asks.get(id);
            return AsyncResult.success(
              ask === undefined ? { kind: "line" } : { kind: "card", ask },
            );
          });
        cards.set(key, card);
        return card;
      },
    },
  } as never;
});
// An Avalon file serves from the app's own origin; a blob URL stands in for the host's asset address.
const ownFileUrl = vi.hoisted(() =>
  URL.createObjectURL(
    new Blob(
      [
        Uint8Array.from(
          atob(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
          ),
          (char) => char.charCodeAt(0),
        ),
      ],
      { type: "image/png" },
    ),
  ),
);
vi.mock(import("~/assets/assetUrls"), async (original) => ({
  ...(await original()),
  useAssetUrlState: (_environmentId, resource) =>
    resource?._tag === "attachment"
      ? { _tag: "Success", url: ownFileUrl, expiresAt: 0 }
      : { _tag: "Loading" },
}));
vi.mock(import("../connection/catalog"), async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentCatalog: { catalogValueAtom: Atom.make({ isReady: false, entries: new Map() }) },
  } as never;
});
vi.mock(import("./useAvalonOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonOwnerLevelKnown: () => false,
}));

const zoya = AvalonPersonId.make("ambermill-zoya");

describe("a check-in in a chat", () => {
  const drawn = (message: AvalonMessage) => {
    const [row] = buildAvalonFeedRows([message], { personId: zoya, agentNames: new Map() }).filter(
      (one) => one.type === "message",
    );
    if (row?.type !== "message") throw new Error("no message row");
    return render(
      <AvalonMessageRow
        row={row}
        head={null}
        direct
        widget={undefined}
        environmentId={EnvironmentId.make("env-1")}
        orgId="ambermill"
        viewerPersonId={zoya}
        heldFor={null}
        reactions={[]}
        onReact={null}
        previewKey="check-in"
        connected
      />,
    );
  };
  const body = [
    "## Today",
    "- Corran rollout for Corran Tiles has no next step.",
    "",
    "## Money",
    "- Nothing is overdue.",
    "",
    "## Next",
    "- Juniper launch is expected by Mon 23 Nov.",
  ].join("\n");

  it("is an ordinary message: all of it in view, no greeting over it and no part that folds", async () => {
    // A row an older version stored still carries its `form`, which nothing reads.
    const stored = {
      ...makeAvalonFixtureMessages(1)[0]!,
      messageId: AvalonMessageId.make(`${STORED_ID.holderDash}morning-1`),
      author: { _tag: "system" },
      kind: "system",
      form: "brief",
      widgetId: null,
      body,
    } as const;
    await using _screen = await drawn(stored);
    const article = page.getByRole("article");
    await expect.element(article.getByText("Corran rollout", { exact: false })).toBeVisible();
    await expect.element(article.getByText("Juniper launch", { exact: false })).toBeVisible();
    expect(article.getByRole("button").elements()).toEqual([]);
    expect(document.body.textContent).not.toMatch(/Good (morning|afternoon|evening)/);
  });

  it("draws a figure where the words put it, between them", async () => {
    await using _screen = await drawn({
      ...makeAvalonFixtureMessages(1)[0]!,
      author: {
        _tag: "agent",
        agentId: AvalonAgentId.make("lead"),
        memberId: AvalonMemberId.make("member-lead"),
        ownerPersonId: zoya,
        threadId: ThreadId.make("thread-lead"),
      },
      kind: "text",
      status: "posted",
      widgetId: null,
      body: "Two tasks are late.\n\n```avalon_chart\nf_test000001\n```\n\nBoth are Arjun's.",
      embeds: [{ _tag: "broken", message: "Couldn't draw this chart." }],
    });
    const article = page.getByRole("article");
    await expect.element(article.getByText("Both are Arjun's.")).toBeVisible();
    const text = article.element().textContent ?? "";
    const order = ["Two tasks are late.", "Couldn't draw this chart.", "Both are Arjun's."];
    expect(order.map((words) => text.indexOf(words))).toEqual(
      order.map((words) => text.indexOf(words)).toSorted((a, b) => a - b),
    );
    expect(text).toContain(order[1]);
    expect(text).not.toContain("avalon_chart");
  });
});

// Ambermill, invented: the lead names a task and a client in words the renderer may not link.
describe("an agent's reply opens what it names from its words, never from buttons under it", () => {
  const reply = (seq: number, body: string): AvalonMessage => ({
    ...makeAvalonFixtureMessages(1)[0]!,
    messageId: AvalonMessageId.make(`avalon-lead-names-${seq}`),
    seq,
    author: {
      _tag: "agent",
      agentId: AvalonAgentId.make("lead"),
      memberId: AvalonMemberId.make("member-lead"),
      ownerPersonId: zoya,
      threadId: ThreadId.make("thread-lead"),
    },
    kind: "text",
    status: "posted",
    body,
    links: [
      { text: "W-3", to: { _tag: "record", key: "W-3", kind: "task" }, note: null },
      { text: "Harbourline", to: { _tag: "record", key: "C-2", kind: "client" }, note: null },
    ],
  });
  const drawn = async (message: AvalonMessage) => {
    const [row] = buildAvalonFeedRows([message], { personId: zoya, agentNames: new Map() }).filter(
      (one) => one.type === "message",
    );
    if (row?.type !== "message") throw new Error("no message row");
    return render(
      <AvalonMessageRow
        row={row}
        head={null}
        direct
        widget={undefined}
        environmentId={EnvironmentId.make("env-1")}
        orgId="ambermill"
        viewerPersonId={zoya}
        heldFor={null}
        reactions={[]}
        onReact={null}
        previewKey="names"
        connected
      />,
    );
  };
  const opens = (text: string) => ({
    inWords: page.getByRole("article").getByRole("link", { name: text, exact: true }),
    button: page.getByRole("link", { name: `Open ${text}`, exact: true }),
  });

  it("links each name its plain words write, with no button under the reply", async () => {
    await using _screen = await drawn(reply(1, "W-3 is late; Harbourline asked twice."));
    await expect.element(opens("W-3").inWords).toBeVisible();
    await expect.element(opens("Harbourline").inWords).toBeVisible();
    await expect.element(opens("W-3").button).not.toBeInTheDocument();
    await expect.element(opens("Harbourline").button).not.toBeInTheDocument();
  });

  it("opens each thing a message points at on that thing's own page", async () => {
    const record = (key: string, kind: "client" | "project" | "entry" | "doc" | "task") =>
      ({ _tag: "record", key, kind, title: `Invented ${key}` }) as const;
    await using screen = await drawn({
      ...reply(1, "About these."),
      refs: [
        { _tag: "space", space: "files", title: "Files" },
        { _tag: "space", space: "sales", page: "pipeline", title: "Sales" },
        record("C-2", "client"),
        record("P-3", "project"),
        record("INV-4", "entry"),
        record("DL-5", "entry"),
        record("D-6", "doc"),
        record("W-7", "task"),
        { _tag: "record", key: "INV-8", kind: "entry", title: "a private document" },
      ],
    });
    const links = [...screen.container.querySelectorAll('a[aria-label^="Open "]')].map((link) => [
      link.getAttribute("aria-label"),
      link.getAttribute("href")?.replace("/avalon/env-1/ambermill/", ""),
    ]);
    expect(links).toEqual([
      ["Open Files", "files"],
      ["Open Sales", "engine/sales"],
      ["Open Invented C-2", "record/C-2"],
      ["Open Invented P-3", "record/P-3"],
      ["Open Invented INV-4", "record/INV-4"],
      ["Open Invented DL-5", "record/DL-5"],
      ["Open Invented D-6", "files?doc=D-6"],
      ["Open Invented W-7", "record/W-7"],
      ["Open a private record", "record/INV-8"],
    ]);
  });

  it("shows a person's long message by its start, the whole of it a Show more away", async () => {
    const lines = Array.from({ length: 60 }, (_, at) => `Invented site note ${at + 1}.`);
    await using _screen = await drawn({
      ...makeAvalonFixtureMessages(1)[0]!,
      messageId: AvalonMessageId.make("avalon-long-note"),
      seq: 1,
      author: { _tag: "human", personId: zoya, memberId: AvalonMemberId.make("member-zoya") },
      kind: "text",
      status: "posted",
      body: lines.join("\n\n"),
      links: [],
    });
    await expect.element(page.getByText("Invented site note 1.", { exact: true })).toBeVisible();
    await expect
      .element(page.getByText("Invented site note 60.", { exact: true }))
      .not.toBeInTheDocument();
    await page.getByRole("button", { name: "Show more" }).click();
    await expect.element(page.getByText("Invented site note 60.", { exact: true })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Show less" })).toBeVisible();
  });

  it("loads no picture from outside the app; one our server doesn't send shows as its link", async () => {
    await using _screen = await drawn(
      reply(
        3,
        [
          "![a[b]](https://attacker.example/nested.png?d=1)",
          "![a\\]b](https://attacker.example/escaped.png?d=2)",
          "![shortcut]",
          "![collapsed][]",
          "![full][ref]",
          "![plain](https://attacker.example/plain.png?d=6)",
          '<picture><source srcset="https://attacker.example/s.png?d=7"><img src="https://attacker.example/i.png?d=8" alt="pic"></picture>',
          '<video poster="https://attacker.example/v.png?d=9" src="https://attacker.example/v.mp4"></video>',
          // A public-looking host: reserved ones like `.example` never get a favicon.
          "See [the status page](https://status.ambermill-invented.com/page?d=10).",
          "",
          "[shortcut]: https://attacker.example/shortcut.png?d=3",
          "[collapsed]: https://attacker.example/collapsed.png?d=4",
          "[ref]: https://attacker.example/full.png?d=5",
        ].join("\n\n"),
      ),
    );
    const article = page.getByRole("article");
    // The server listed no decision for its site, so the link names where it goes.
    await expect
      .element(
        article.getByRole("link", { name: "the status page · status.ambermill-invented.com" }),
      )
      .toBeVisible();
    expect(outsideRequests()).toEqual([]);
    for (const [alt, file] of [
      ["a[b]", "nested.png?d=1"],
      ["a]b", "escaped.png?d=2"],
      ["shortcut", "shortcut.png?d=3"],
    ]) {
      await expect
        .element(article.getByRole("link", { name: `Image: ${alt}`, exact: true }))
        .toHaveAttribute("href", `https://attacker.example/${file}`);
    }
    for (const alt of ["collapsed", "full", "plain"]) {
      await expect.element(article.getByText(`Image: ${alt}`, { exact: true })).toBeVisible();
    }
  });

  it("still shows an image from one of the team's own files beside an outside one", async () => {
    await using _screen = await render(
      <AvalonMarkdown
        text={`![Plan](#${STORED_ID.file}plan-1)\n\n![a[b]](https://attacker.example/p.png?d=1)`}
        cwd={undefined}
        environmentId={EnvironmentId.make("env-1")}
        imageAttachment={(src) => (src.startsWith(`#${STORED_ID.file}`) ? src.slice(10) : null)}
      />,
    );
    await expect.element(page.getByRole("button", { name: "Preview Plan" })).toBeVisible();
    expect(document.querySelector('img[alt="Plan"]')?.getAttribute("src")).toBe(ownFileUrl);
    expect(outsideRequests()).toEqual([]);
    await expect.element(page.getByRole("link", { name: "Image: a[b]" })).toBeVisible();
  });

  it.each([
    ["indented code", "See below:\n\n    W-3 for Harbourline\n\nDone.", []],
    ["a fenced code block", "See below:\n\n```\nW-3 for Harbourline\n```\n\nDone.", []],
    ["inline code", "See `W-3` and `Harbourline`.", []],
    ["a table", "| Task | Client |\n| --- | --- |\n| W-3 | Harbourline |", ["W-3", "Harbourline"]],
    ["a quote", "> W-3 is late for Harbourline.", ["W-3", "Harbourline"]],
    [
      "its headings",
      "**W-3**\n\nThe launch moved.\n\n## Harbourline\n\nThey agreed.",
      ["W-3", "Harbourline"],
    ],
  ] as const)("shows no Open button for names written in %s", async (_shape, body, linked) => {
    await using _screen = await drawn(reply(2, body));
    await expect.element(page.getByRole("article")).toBeVisible();
    await expect
      .element(page.getByRole("group", { name: "Open what this reply names" }))
      .not.toBeInTheDocument();
    for (const text of ["W-3", "Harbourline"]) {
      expect(opens(text).button.elements(), text).toHaveLength(0);
      expect(opens(text).inWords.elements().length, text).toBe(
        (linked as ReadonlyArray<string>).includes(text) ? 1 : 0,
      );
    }
  });
});

// Juniper Cold Chain's dispatch group: Dispatch asked Zoya privately; the group sees one line.
describe("a private ask's line in a group chat", () => {
  const zoyaId = AvalonPersonId.make("zoya");
  const arjunId = AvalonPersonId.make("arjun");
  const LINE = "Dispatch asked Zoya a question. The card is in Zoya's chat with Dispatch.";
  const line: AvalonMessage = {
    ...makeAvalonFixtureMessages(1)[0]!,
    messageId: AvalonMessageId.make("dispatch-line-9"),
    kind: "text",
    widgetId: null,
    body: LINE,
    askRef: { askId: "ask-9", personId: zoyaId },
  } as AvalonMessage;
  const card = {
    orgId: "juniper",
    chatId: "dispatch-zoya",
    widgetId: "choice:ask-9",
    messageId: "zoya-9",
    widgetClass: "native",
    type: "choice",
    revision: 4,
    state: {
      question: "Can you take the Pune cold run tomorrow?",
      detail: null,
      options: [
        { optionId: "take", label: "I'll take it" },
        { optionId: "cant", label: "I can't" },
      ],
      askId: "ask-9",
      untilAnswered: true,
      addressedTo: { kind: "person", personId: "zoya" },
      blocks: {
        v: 1,
        show: [{ type: "text", text: "Leaves 06:00 from Bhiwandi.", fallback: "Leaves 06:00." }],
        ask: [],
        buttons: [
          { id: "take", label: "I'll take it", does: "answer", main: true },
          { id: "cant", label: "I can't", does: "answer" },
        ],
      },
      answer: null,
    },
    source: null,
    feed: null,
    awaiting: [zoyaId],
    pinnedAt: null,
    closedAt: null,
    updatedAt: "2026-11-30T08:00:00.000Z",
  } as unknown as AvalonWidget;
  const rowFor = (personId: AvalonPersonId, message: AvalonMessage = line) => {
    const [row] = buildAvalonFeedRows([message], { personId, agentNames: new Map() }).filter(
      (one) => one.type === "message",
    );
    if (row?.type !== "message") throw new Error("no message row");
    return (
      <AppAtomRegistryProvider>
        <AvalonMessageRow
          row={row}
          head={null}
          direct={false}
          widget={undefined}
          environmentId={EnvironmentId.make("env-1")}
          orgId="juniper"
          viewerPersonId={personId}
          heldFor={null}
          reactions={[]}
          onReact={null}
          previewKey="line"
          connected
        />
      </AppAtomRegistryProvider>
    );
  };

  it("in the dispatch group, Zoya sees the private ask inline where its line is and can tap it; Arjun sees only the line", async () => {
    state.asks.clear();
    state.reads.length = 0;
    state.acted.length = 0;
    state.asks.set("ask-9", { askId: "ask-9", chatId: "dispatch-zoya", widget: card });
    {
      await using screen = await render(rowFor(arjunId));
      await expect.element(screen.getByText(LINE)).toBeVisible();
      await expect
        .element(page.getByRole("button", { name: "I'll take it" }))
        .not.toBeInTheDocument();
      expect(state.reads).toEqual([]);
    }
    await using screen = await render(rowFor(zoyaId));
    await expect.element(screen.getByText(LINE)).toBeVisible();
    await expect.element(screen.getByText("For Zoya Sheikh")).toBeVisible();
    await expect.element(screen.getByText("Leaves 06:00 from Bhiwandi.")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "I'll take it" }));
    expect(state.acted).toMatchObject([
      { widgetId: "choice:ask-9", revision: 4, actionId: "choose", value: "take" },
    ]);
    expect(state.reads[0]).toBe("ask-9");
  });

  it("a private ask that couldn't be read says so, and Retry brings its card", async () => {
    state.asks.clear();
    state.unread.add("ask-9");
    await using screen = await render(rowFor(zoyaId));
    await expect.element(screen.getByText(/Couldn't load this card/)).toBeVisible();
    state.unread.clear();
    state.asks.set("ask-9", { askId: "ask-9", chatId: "dispatch-zoya", widget: card });
    await screen.getByRole("button", { name: "Try again" }).click();
    await expect.element(screen.getByRole("button", { name: "I'll take it" })).toBeVisible();
  });

  const withdrawn = {
    ...card,
    revision: 5,
    closedAt: "2026-11-30T09:00:00.000Z",
    awaiting: [],
    state: {
      ...(card.state as object),
      outcome: { title: "Withdrawn", text: "Withdrawn by Dispatch." },
    },
  } as unknown as AvalonWidget;
  const ended = (ending: string) =>
    ({
      ...line,
      askRef: {
        askId: "ask-9",
        personId: zoyaId,
        ended: { ending, at: "2026-11-30T09:00:00.000Z" },
      },
    }) as AvalonMessage;

  it("when Dispatch withdraws it, Zoya's inline card drops its buttons as the line updates", async () => {
    state.asks.clear();
    state.reads.length = 0;
    state.asks.set("ask-9", { askId: "ask-9", chatId: "dispatch-zoya", widget: card });
    await using screen = await render(rowFor(zoyaId));
    await expect.element(page.getByRole("button", { name: "I'll take it" })).toBeVisible();
    state.asks.set("ask-9", { askId: "ask-9", chatId: "dispatch-zoya", widget: withdrawn });
    await screen.rerender(rowFor(zoyaId, ended("withdrawn")));
    await expect.element(screen.getByText("Withdrawn by Dispatch.")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "I'll take it" }))
      .not.toBeInTheDocument();
    await expect.element(screen.getByText("Withdrawn", { exact: true })).toBeVisible();
  });

  it("a stale tap that still reaches Avalon shows its refusal on the card", async () => {
    state.asks.clear();
    state.reads.length = 0;
    state.acted.length = 0;
    state.refusals.length = 0;
    state.asks.set("ask-9", { askId: "ask-9", chatId: "dispatch-zoya", widget: card });
    await using screen = await render(rowFor(zoyaId));
    await expect.element(page.getByRole("button", { name: "I'll take it" })).toBeVisible();
    // Withdrawn before this screen heard of it.
    state.asks.set("ask-9", { askId: "ask-9", chatId: "dispatch-zoya", widget: withdrawn });
    state.refusals.push("This card changed or was answered. Look at it again.");
    await userEvent.click(page.getByRole("button", { name: "I'll take it" }));
    // The host refused it as behind; the card says it is settled, then shows how.
    await expect.element(screen.getByText(AVALON_CARD_REREAD_COPY.settled)).toBeVisible();
    await expect.element(screen.getByText("Withdrawn by Dispatch.")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "I'll take it" }))
      .not.toBeInTheDocument();
  });

  it("once answered, Arjun's line says so and nothing of the answer", async () => {
    state.asks.clear();
    state.reads.length = 0;
    const answered = {
      ...line,
      askRef: {
        askId: "ask-9",
        personId: zoyaId,
        ended: { ending: "answered", at: "2026-11-30T09:00:00.000Z" },
      },
    } as AvalonMessage;
    await using screen = await render(rowFor(arjunId, answered));
    await expect.element(screen.getByText(LINE)).toBeVisible();
    await expect.element(screen.getByText("Answered", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("I'll take it")).not.toBeInTheDocument();
    expect(state.reads).toEqual([]);
  });
});

describe("an agent's message it put new words in after reading a mail", () => {
  const replaced = (afterReading?: string): AvalonMessage => ({
    ...makeAvalonFixtureMessages(1)[0]!,
    messageId: AvalonMessageId.make("avalon-lead-replaced"),
    seq: 1,
    author: {
      _tag: "agent",
      agentId: AvalonAgentId.make("lead"),
      memberId: AvalonMemberId.make("member-lead"),
      ownerPersonId: zoya,
      threadId: ThreadId.make("thread-lead"),
    },
    kind: "text",
    status: "posted",
    body: "Harbourline's terms are now 45 days.",
    editedAt: "2026-11-16T04:30:00.000Z",
    ...(afterReading === undefined ? {} : { afterReading }),
  });
  const drawn = async (message: AvalonMessage) => {
    const [row] = buildAvalonFeedRows([message], { personId: zoya, agentNames: new Map() }).filter(
      (one) => one.type === "message",
    );
    if (row?.type !== "message") throw new Error("no message row");
    return render(
      <AvalonMessageRow
        row={row}
        head={null}
        direct
        widget={undefined}
        environmentId={EnvironmentId.make("env-1")}
        orgId="ambermill"
        viewerPersonId={zoya}
        heldFor={null}
        reactions={[]}
        onReact={null}
        previewKey="replaced"
        connected
      />,
    );
  };
  const read = "mail from Lena Rao <lena@brightwell.example>: New terms";

  it("says what it read under the new words, and nothing when it read nothing", async () => {
    {
      await using _screen = await drawn(replaced(read));
      await expect.element(page.getByText(`Changed after reading: ${read}`)).toBeVisible();
    }
    await using _plain = await drawn(replaced());
    await expect.element(page.getByText(/after reading/)).not.toBeInTheDocument();
  });
});

describe("a line Avalon wrote that quotes someone's words beside its own address", () => {
  it("shows the quoted words as written, and only Avalon's own address opens", async () => {
    const quoted =
      "https://example.invalid www.example.invalid $x$ \\(x\\) [a](https://example.invalid) <img src=x>";
    await using screen = await render(
      <AvalonSystemRow
        title={null}
        body={`Reminder: “${avalonCodeSpan(quoted)}” See https://t3.codes.`}
        onRetry={null}
        retryDisabled={false}
      />,
    );
    await expect.element(screen.getByText(quoted, { exact: false })).toBeVisible();
    const links = screen.getByRole("link").elements();
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["https://t3.codes/"]);
    expect(screen.container.querySelector("img, svg, math, .katex")).toBeNull();
  });
});

describe("a file an agent passed on with someone's words", () => {
  it("shows in Zoya's chat under the Sent by line and opens", async () => {
    const relayed: AvalonMessage = {
      ...makeAvalonFixtureMessages(1)[0]!,
      messageId: AvalonMessageId.make("avalon-relay-notes"),
      author: {
        _tag: "agent",
        agentId: AvalonAgentId.make("chief"),
        memberId: AvalonMemberId.make("member-chief"),
        ownerPersonId: AvalonPersonId.make("ambermill-rhea"),
        threadId: ThreadId.make("thread-chief"),
      },
      kind: "text",
      status: "posted",
      body: "Here are the Lumen call notes for tomorrow.",
      relay: {
        kind: "sent_by",
        agentId: AvalonAgentId.make("chief"),
        personId: AvalonPersonId.make("ambermill-rhea"),
        personName: "Rhea Kapoor",
      },
      attachments: [
        {
          type: "file",
          id: `${STORED_ID.attachmentDash}notes-md`,
          name: "Call notes.md",
          mimeType: "text/markdown",
          sizeBytes: 1024,
        },
      ],
    };
    const row = buildAvalonFeedRows([relayed], {
      personId: zoya,
      agentNames: new Map([[AvalonAgentId.make("chief"), "Chief of staff"]]),
    }).find((one) => one.type === "relay");
    if (row?.type !== "relay") throw new Error("no relay row");
    await using screen = await render(
      <>
        <AvalonRelayRow
          row={row}
          environmentId={EnvironmentId.make("env-1")}
          orgId="ambermill"
          previewKey="relay"
        />
        <AvalonFilePreviewHost />
      </>,
    );
    await expect
      .element(screen.getByRole("article", { name: /^Sent by Rhea Kapoor, via Chief of staff/ }))
      .toBeVisible();
    await screen.getByRole("button", { name: "Preview Call notes.md" }).click();
    await expect.element(page.getByRole("dialog", { name: "Call notes.md" })).toBeVisible();
  });
});

// The owner wants agents' replies in bubbles; a redesign has dropped them before.
describe("an agent's reply is a bubble, short or with headings", () => {
  const agent = {
    _tag: "agent",
    agentId: AvalonAgentId.make("lead"),
    memberId: AvalonMemberId.make("member-lead"),
    ownerPersonId: zoya,
    threadId: ThreadId.make("thread-lead"),
  } as const;
  const names = new Map([[agent.agentId, "Tech lead"]]);
  const drawn = (direct: boolean, body: string, streaming = false) => {
    const message: AvalonMessage = {
      ...makeAvalonFixtureMessages(1)[0]!,
      messageId: AvalonMessageId.make("avalon-lead-look"),
      author: agent,
      kind: "text",
      status: "posted",
      body,
    };
    const [row] = buildAvalonFeedRows([message], { personId: zoya, agentNames: names }).filter(
      (one) => one.type === "message",
    );
    if (row?.type !== "message") throw new Error("no message row");
    const where = { direct, environmentId: EnvironmentId.make("env-1"), orgId: "ambermill" };
    return render(
      streaming ? (
        <AvalonDraftRow
          {...where}
          row={{
            type: "draft",
            key: "draft-look",
            draft: {
              draftId: "draft-look",
              agentId: agent.agentId,
              text: body,
            } as never,
            continues: false,
            showAuthor: true,
            authorLabel: "Tech lead",
          }}
        />
      ) : (
        <AvalonMessageRow
          {...where}
          row={row}
          head={null}
          widget={undefined}
          viewerPersonId={zoya}
          heldFor={null}
          reactions={[]}
          onReact={null}
          previewKey="look"
          connected
        />
      ),
    );
  };
  const look = () => {
    const article = page.getByRole("article").element();
    const { backgroundColor, borderTopLeftRadius } = getComputedStyle(article);
    const parent = article.parentElement!;
    const { paddingLeft, paddingRight } = getComputedStyle(parent);
    const column =
      parent.clientWidth - Number.parseFloat(paddingLeft) - Number.parseFloat(paddingRight);
    return {
      filled: backgroundColor !== "rgba(0, 0, 0, 0)",
      rounded: Number.parseFloat(borderTopLeftRadius) > 0,
      share: article.getBoundingClientRect().width / column,
    };
  };
  const SHORT = "The proofs are ready.";
  const WRAPS = "The proofs are ready and Harbourline has them. ".repeat(6).trim();
  const HEADED = "# Launch plan\n\nTwo things moved.\n\n## Proofs\n\nReady.\n\n## Print\n\nFriday.";

  it.each([
    ["a direct chat", true, false],
    ["a group", false, false],
    ["a direct chat, still streaming", true, true],
    ["a group, still streaming", false, true],
  ] as const)("in %s", async (_where, direct, streaming) => {
    {
      await using _short = await drawn(direct, SHORT, streaming);
      await expect.element(page.getByText(SHORT)).toBeVisible();
      expect(look()).toMatchObject({ filled: true, rounded: true });
      expect(look().share).toBeLessThan(0.7);
      // A direct chat still names nobody over a reply.
      if (streaming)
        expect(page.getByText("Tech lead", { exact: true }).elements()).toHaveLength(
          direct ? 0 : 1,
        );
    }
    {
      await using _wraps = await drawn(direct, WRAPS, streaming);
      await expect.element(page.getByRole("article")).toBeVisible();
      expect(look().share).toBeLessThanOrEqual(0.86);
    }
    await using _headed = await drawn(direct, HEADED, streaming);
    await expect.element(page.getByRole("heading", { name: "Proofs" })).toBeVisible();
    expect(look()).toMatchObject({ filled: true, rounded: true });
    expect(look().share).toBeLessThanOrEqual(0.86);
    expect(page.getByRole("article").getByRole("button").elements()).toEqual([]);
  });
});

describe("the viewer's message that is not sent yet", () => {
  const entry = {
    clientMessageId: "waits-1",
    chatId: "dispatch-zoya",
    body: "Truck 4 is late",
    createdAt: "2020-01-01T00:00:00.000Z",
    state: "waiting",
    error: null,
    sent: null,
  } as unknown as React.ComponentProps<typeof AvalonPendingRow>["entry"];
  const rowFor = (over: object, acts: { onEdit: () => void; onDiscard: () => void }) => (
    <AppAtomRegistryProvider>
      <AvalonPendingRow
        entry={{ ...entry, ...over }}
        connected={false}
        environmentId={EnvironmentId.make("env-1")}
        orgId="juniper"
        previewKey="waits"
        continues={false}
        {...acts}
      />
    </AppAtomRegistryProvider>
  );

  it("offers only Copy where the browser's tabs share no lock", async () => {
    // Plain HTTP: the browser gives its tabs no lock.
    const { exclusive } = avalonOutbox;
    using undo = new DisposableStack();
    undo.defer(() => void Object.assign(avalonOutbox, { exclusive }));
    Object.assign(avalonOutbox, { exclusive: false });
    const acts = { onEdit: vi.fn(), onDiscard: vi.fn() };
    await using screen = await render(rowFor({}, acts));
    await expect.element(screen.getByRole("button", { name: "Copy" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Edit" }).elements()).toEqual([]);
    expect(screen.getByRole("button", { name: "Delete" }).elements()).toEqual([]);
  });

  it("can be edited or deleted offline, until a try that may have posted it", async () => {
    const acts = { onEdit: vi.fn(), onDiscard: vi.fn() };
    await using screen = await render(rowFor({}, acts));
    await screen.getByRole("button", { name: "Edit" }).click();
    await screen.getByRole("button", { name: "Delete" }).click();
    expect(acts.onEdit).toHaveBeenCalledOnce();
    expect(acts.onDiscard).toHaveBeenCalledWith(true);
    await screen.rerender(rowFor({ attempted: true }, acts));
    await expect.element(screen.getByRole("button", { name: "Copy" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    await expect.element(screen.getByRole("button", { name: "Delete" })).not.toBeInTheDocument();
  });
});

describe("own posted message edit and delete UI", () => {
  const ownerId = AvalonPersonId.make("owner");
  const makeOwnRow = (overrides: Partial<AvalonMessage> = {}) => {
    const message: AvalonMessage = {
      orgId: "juniper" as AvalonMessage["orgId"],
      chatId: "chat-1" as AvalonMessage["chatId"],
      messageId: AvalonMessageId.make("m-own-1"),
      seq: 1,
      author: {
        _tag: "human",
        personId: ownerId,
        memberId: AvalonMemberId.make("mem-owner"),
      },
      authorRole: "owner",
      kind: "text",
      body: "Original note",
      intent: null,
      mentions: [],
      replyTo: null,
      widgetId: null,
      floorRunId: null,
      status: "posted",
      sentBy: null,
      createdAt: "2026-11-08T09:00:00.000Z",
      editedAt: null,
      ...overrides,
    };
    const rows = buildAvalonFeedRows([message], {
      personId: ownerId,
      agentNames: new Map(),
    });
    return rows.find((row) => row.type === "message")!;
  };

  it("offers Edit and Delete actions and submits inline edit", async () => {
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    const onSave = vi.fn();
    const onCancel = vi.fn();

    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonMessageRow
          row={makeOwnRow()}
          head={null}
          direct
          widget={undefined}
          environmentId={EnvironmentId.make("env-1")}
          orgId="juniper"
          viewerPersonId={ownerId}
          heldFor={null}
          reactions={[]}
          onReact={null}
          onEdit={onEdit}
          onDelete={onDelete}
          previewKey="p-1"
          connected
        />
      </AppAtomRegistryProvider>,
    );

    await screen.getByRole("button", { name: "Edit message" }).click();
    await screen.getByRole("button", { name: "Delete message" }).click();
    expect(onEdit).toHaveBeenCalledOnce();
    expect(onDelete).toHaveBeenCalledOnce();

    // Inline editor renders with Save/Cancel and submits edited text.
    await screen.rerender(
      <AppAtomRegistryProvider>
        <AvalonMessageRow
          row={makeOwnRow()}
          head={null}
          direct
          widget={undefined}
          environmentId={EnvironmentId.make("env-1")}
          orgId="juniper"
          viewerPersonId={ownerId}
          heldFor={null}
          reactions={[]}
          onReact={null}
          onEdit={onEdit}
          onDelete={onDelete}
          editing={{ saving: false, onSave, onCancel }}
          previewKey="p-1"
          connected
        />
      </AppAtomRegistryProvider>,
    );

    const textarea = screen.getByRole("textbox", { name: "Edit message" });
    await expect.element(textarea).toHaveValue("Original note");
    await userEvent.clear(textarea);
    await userEvent.type(textarea, "Updated note");
    await screen.getByRole("button", { name: "Save" }).click();
    expect(onSave).toHaveBeenCalledWith("Updated note");
  });

  it("preserves controlled inline edit drafts and enforces max message length", async () => {
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    const onSave = vi.fn();
    const onCancel = vi.fn();
    const onDraftChange = vi.fn();

    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonMessageRow
          row={makeOwnRow()}
          head={null}
          direct
          widget={undefined}
          environmentId={EnvironmentId.make("env-1")}
          orgId="juniper"
          viewerPersonId={ownerId}
          heldFor={null}
          reactions={[]}
          onReact={null}
          onEdit={onEdit}
          onDelete={onDelete}
          editing={{
            draft: "Preserved unsaved draft",
            onDraftChange,
            saving: false,
            onSave,
            onCancel,
          }}
          previewKey="p-1"
          connected
        />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(screen.getByRole("textbox", { name: "Edit message" }))
      .toHaveValue("Preserved unsaved draft");

    await screen.rerender(
      <AppAtomRegistryProvider>
        <AvalonMessageRow
          row={makeOwnRow()}
          head={null}
          direct
          widget={undefined}
          environmentId={EnvironmentId.make("env-1")}
          orgId="juniper"
          viewerPersonId={ownerId}
          heldFor={null}
          reactions={[]}
          onReact={null}
          onEdit={onEdit}
          onDelete={onDelete}
          editing={{
            draft: `${"a".repeat(79)}\n`.repeat(Math.ceil((AVALON_MESSAGE_MAX_LENGTH + 1) / 80)),
            onDraftChange,
            saving: false,
            onSave,
            onCancel,
          }}
          previewKey="p-1"
          connected
        />
      </AppAtomRegistryProvider>,
    );
    await expect.element(screen.getByText(/Too long to send/)).toBeVisible();
    const saveBtn = [...screen.container.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Save",
    );
    expect(saveBtn?.disabled).toBe(true);
  });

  it("renders Edited mark and Message deleted tombstone without Edit/Delete actions", async () => {
    const onEdit = vi.fn();
    const onDelete = vi.fn();

    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonMessageRow
          row={makeOwnRow({ body: "Updated note", editedAt: "2026-11-08T09:05:00.000Z" })}
          head={null}
          direct
          widget={undefined}
          environmentId={EnvironmentId.make("env-1")}
          orgId="juniper"
          viewerPersonId={ownerId}
          heldFor={null}
          reactions={[]}
          onReact={null}
          onEdit={onEdit}
          onDelete={onDelete}
          previewKey="p-1"
          connected
        />
      </AppAtomRegistryProvider>,
    );
    await expect.element(screen.getByText("Edited")).toBeVisible();

    await screen.rerender(
      <AppAtomRegistryProvider>
        <AvalonMessageRow
          row={makeOwnRow({
            body: "",
            status: "deleted",
            deletedAt: "2026-11-08T09:10:00.000Z",
          })}
          head={null}
          direct
          widget={undefined}
          environmentId={EnvironmentId.make("env-1")}
          orgId="juniper"
          viewerPersonId={ownerId}
          heldFor={null}
          reactions={[]}
          onReact={null}
          onEdit={onEdit}
          onDelete={onDelete}
          previewKey="p-1"
          connected
        />
      </AppAtomRegistryProvider>,
    );
    await expect.element(screen.getByText("Message deleted")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Edit message" }))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Delete message" }))
      .not.toBeInTheDocument();
  });
});
