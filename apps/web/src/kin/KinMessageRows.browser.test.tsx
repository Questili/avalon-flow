import { buildKinFeedRows } from "@t3tools/client-runtime/kin/kinChatFeed";
import { KIN_CARD_REREAD_COPY } from "@t3tools/client-runtime/kin/kinChoicePresentation";
import { makeKinFixtureMessages } from "@t3tools/client-runtime/kin/kinChatFixtures";
import {
  EnvironmentId,
  KinAgentId,
  KinMemberId,
  KinMessageId,
  KinPersonId,
  kinCodeSpan,
  ThreadId,
  type KinMessage,
  type KinWidget,
  type KinWidgetsActInput,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinMarkdown } from "./KinMarkdown";
import { KinMessageRow, KinSystemRow } from "./KinMessageRows";
import { outsideRequests } from "./outsideRequests.testkit";

const state = vi.hoisted(() => ({
  /** What `kin.asks.get` gives this reader, by ask id; any other id is a line. */
  asks: new Map<string, unknown>(),
  reads: [] as Array<string>,
  acted: [] as Array<KinWidgetsActInput>,
  /** How each tap is answered, in order: a refusal in the host's words, or none for done. */
  refusals: [] as Array<string>,
}));

vi.mock(import("~/state/use-atom-command"), async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand: (() => async (value: { readonly input: KinWidgetsActInput }) => {
      state.acted.push(value.input);
      const refused = state.refusals.shift();
      if (refused === undefined) return AsyncResult.success({});
      const { Cause } = await import("effect");
      const { KinChatError } = await import("@t3tools/contracts");
      return AsyncResult.failure(
        Cause.fail(new KinChatError({ reason: "widget_changed", message: refused })),
      );
    }) as never,
  };
});
vi.mock(import("./kinClient"), async (importOriginal) => {
  const actual = await importOriginal();
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  const people = Atom.make(
    AsyncResult.success({ people: [{ personId: "zoya", displayName: "Zoya Sheikh" }] }),
  );
  const cards = new Map<string, Atom.Atom<unknown>>();
  const { Cause } = await import("effect");
  const { KinChatError } = await import("@t3tools/contracts");
  const refusedMedia = Atom.make(
    AsyncResult.failure(Cause.fail(new KinChatError({ reason: "not_found", message: "gone" }))),
  );
  return {
    ...actual,
    kinClient: {
      ...actual.kinClient,
      widgetAction: { label: "kin:widget:act", permissionAtom: () => allowed },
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
// A Kin file serves from the app's own origin; a blob URL stands in for the host's asset address.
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
vi.mock(import("./useKinOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinOwnerLevelKnown: () => false,
}));

// Ambermill, invented: Zoya's morning page, as Kin writes it at 08:00 her time.
const zoya = KinPersonId.make("ambermill-zoya");
const page8 = {
  ...makeKinFixtureMessages(1)[0]!,
  messageId: KinMessageId.make("kin-holder-morning-1"),
  author: { _tag: "system" },
  kind: "system",
  form: "brief",
  widgetId: null,
  createdAt: new Date(2026, 10, 23, 8).toISOString(),
  body: [
    "Clients:",
    "- Follow-ups today: 1.",
    "- Corran rollout for Corran Tiles has no next step.",
    "",
    "Coming up:",
    "- Juniper launch for Juniper Loom is expected by Mon 23 Nov.",
  ].join("\n"),
} as const;

describe("Kin's morning page in a chat", () => {
  it("reads Good morning, Zoya over real headings and lists, never ## or hyphens", async () => {
    const [row] = buildKinFeedRows(
      [page8],
      { personId: zoya, agentNames: new Map() },
      new Set(),
    ).filter((one) => one.type === "message");
    expect(row?.type).toBe("message");
    if (row?.type !== "message") return;
    await using _screen = await render(
      <KinMessageRow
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
        previewKey="page"
        firstName="Zoya"
        connected
      />,
    );
    await expect
      .element(page.getByRole("heading", { level: 2, name: "Good morning, Zoya" }))
      .toBeVisible();
    expect(
      page
        .getByRole("heading", { level: 3 })
        .elements()
        .map((heading) => heading.textContent),
    ).toEqual(["Clients", "Coming up"]);
    await expect
      .element(
        page
          .getByRole("listitem")
          .filter({ hasText: "Corran rollout for Corran Tiles has no next step." }),
      )
      .toBeVisible();
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("##");
    expect(text).not.toContain("- Corran");
    expect(text).not.toContain("Clients:");
  });
});

// Ambermill, invented: the lead names a task and a client in words the renderer may not link.
describe("an agent's reply opens what it names from its words, never from buttons under it", () => {
  const reply = (seq: number, body: string): KinMessage => ({
    ...makeKinFixtureMessages(1)[0]!,
    messageId: KinMessageId.make(`kin-lead-names-${seq}`),
    seq,
    author: {
      _tag: "agent",
      agentId: KinAgentId.make("lead"),
      memberId: KinMemberId.make("member-lead"),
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
  const drawn = async (message: KinMessage) => {
    const [row] = buildKinFeedRows(
      [message],
      { personId: zoya, agentNames: new Map() },
      new Set(),
    ).filter((one) => one.type === "message");
    if (row?.type !== "message") throw new Error("no message row");
    return render(
      <KinMessageRow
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
        firstName="Zoya"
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

  it("shows a person's long message by its start, the whole of it a Show more away", async () => {
    const lines = Array.from({ length: 60 }, (_, at) => `Invented site note ${at + 1}.`);
    await using _screen = await drawn({
      ...makeKinFixtureMessages(1)[0]!,
      messageId: KinMessageId.make("kin-long-note"),
      seq: 1,
      author: { _tag: "human", personId: zoya, memberId: KinMemberId.make("member-zoya") },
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

  it("folds a long message to about the same drawn height at a phone's width and a computer's", async () => {
    const lines = Array.from(
      { length: 60 },
      (_, at) => `Invented site note ${at + 1}: dock ${(at % 6) + 1} checked, ramp clear.`,
    );
    await using _screen = await drawn({
      ...makeKinFixtureMessages(1)[0]!,
      messageId: KinMessageId.make("kin-long-wrapped"),
      seq: 1,
      author: { _tag: "human", personId: zoya, memberId: KinMemberId.make("member-zoya") },
      kind: "text",
      status: "posted",
      body: lines.join("\n"),
      links: [],
    });
    const height = () => page.getByRole("article").element().getBoundingClientRect().height;
    await page.viewport(390, 900);
    await expect.element(page.getByRole("button", { name: "Show more" })).toBeVisible();
    // Twenty drawn lines either way: the phone's wrap no longer doubles the folded height.
    await vi.waitFor(() => expect(height()).toBeLessThan(700));
    const phone = height();
    await page.viewport(1100, 900);
    await vi.waitFor(() => expect(Math.abs(height() - phone)).toBeLessThan(80));
    await page.viewport(1100, 900);
  });

  it("draws every chart of one reply between the same left and right edges", async () => {
    const chart = (n: number) => ({
      chart: "bar" as const,
      title: `Invented signups, week ${n}`,
      caption: null,
      unit: { kind: "count" as const },
      labelType: "category" as const,
      labels: ["Mon", "Tue", "Wed"],
      series: [{ name: "Signups", values: [n, n + 2, n + 1] }],
      comparison: null,
    });
    const ids = [1, 2, 3, 4].map((n) => `f_week${n}`);
    const body = [
      "Signups doubled over the month.",
      ...ids.map(
        (id, at) => "```kin_chart Invented signups, week " + (at + 1) + "\n" + id + "\n```",
      ),
    ].join("\n\n");
    const replyRow = (message: KinMessage) => {
      const [row] = buildKinFeedRows(
        [message],
        { personId: zoya, agentNames: new Map() },
        new Set(),
      ).filter((one) => one.type === "message");
      if (row?.type !== "message") throw new Error("no message row");
      return row;
    };
    const reply1 = {
      ...reply(1, body),
      links: [],
      embeds: [1, 2, 3, 4].map((n) => ({ _tag: "chart", chart: chart(n) })),
    } as unknown as KinMessage;
    const follow = {
      ...reply(2, ""),
      links: [],
      widgetId: "chart:follow-5",
    } as unknown as KinMessage;
    const card = {
      orgId: "ambermill",
      chatId: reply1.chatId,
      widgetId: "chart:follow-5",
      messageId: follow.messageId,
      widgetClass: "native",
      type: "chart",
      revision: 1,
      state: chart(5),
      source: null,
      feed: null,
      awaiting: [],
      pinnedAt: null,
      closedAt: null,
      updatedAt: "2026-11-30T08:00:00.000Z",
    } as never;
    const row = (message: KinMessage, widget: unknown) => (
      <KinMessageRow
        row={replyRow(message)}
        head={null}
        direct
        widget={widget as never}
        environmentId={EnvironmentId.make("env-1")}
        orgId="ambermill"
        viewerPersonId={zoya}
        heldFor={null}
        reactions={[]}
        onReact={null}
        previewKey="names"
        firstName="Zoya"
        connected
      />
    );
    await using _screen = await render(
      <AppAtomRegistryProvider>
        {row(reply1, undefined)}
        {row(follow, card)}
      </AppAtomRegistryProvider>,
    );
    const frameOf = (title: string) =>
      page.getByText(title, { exact: true }).element().closest("section")!.getBoundingClientRect();
    await expect.element(page.getByText("Invented signups, week 5", { exact: true })).toBeVisible();
    for (const width of [390, 1100]) {
      await page.viewport(width, 900);
      await vi.waitFor(() => {
        const first = frameOf("Invented signups, week 1");
        const last = frameOf("Invented signups, week 5");
        expect(first.width).toBeLessThan(width);
        expect(Math.round(last.left)).toBe(Math.round(first.left));
        expect(Math.round(last.right)).toBe(Math.round(first.right));
      });
    }
    await page.viewport(1100, 900);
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
    await expect.element(article.getByRole("link", { name: "the status page" })).toBeVisible();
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
      <KinMarkdown
        text={"![Plan](#kin-file:plan-1)\n\n![a[b]](https://attacker.example/p.png?d=1)"}
        cwd={undefined}
        environmentId={EnvironmentId.make("env-1")}
        imageAttachment={(src) => (src.startsWith("#kin-file:") ? src.slice(10) : null)}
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
    ["a page's titles only", "**W-3**\n\nThe launch moved.\n\n## Harbourline\n\nThey agreed.", []],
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
  const zoyaId = KinPersonId.make("zoya");
  const arjunId = KinPersonId.make("arjun");
  const LINE = "Dispatch asked Zoya a question. The card is in Zoya's chat with Dispatch.";
  const line: KinMessage = {
    ...makeKinFixtureMessages(1)[0]!,
    messageId: KinMessageId.make("dispatch-line-9"),
    kind: "text",
    widgetId: null,
    body: LINE,
    askRef: { askId: "ask-9", personId: zoyaId },
  } as KinMessage;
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
  } as unknown as KinWidget;
  const rowFor = (personId: KinPersonId, message: KinMessage = line) => {
    const [row] = buildKinFeedRows(
      [message],
      { personId, agentNames: new Map() },
      new Set(),
    ).filter((one) => one.type === "message");
    if (row?.type !== "message") throw new Error("no message row");
    return (
      <AppAtomRegistryProvider>
        <KinMessageRow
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

  const withdrawn = {
    ...card,
    revision: 5,
    closedAt: "2026-11-30T09:00:00.000Z",
    awaiting: [],
    state: {
      ...(card.state as object),
      outcome: { title: "Withdrawn", text: "Withdrawn by Dispatch." },
    },
  } as unknown as KinWidget;
  const ended = (ending: string) =>
    ({
      ...line,
      askRef: {
        askId: "ask-9",
        personId: zoyaId,
        ended: { ending, at: "2026-11-30T09:00:00.000Z" },
      },
    }) as KinMessage;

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

  it("a stale tap that still reaches Kin shows its refusal on the card", async () => {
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
    await expect.element(screen.getByText(KIN_CARD_REREAD_COPY.settled)).toBeVisible();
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
    } as KinMessage;
    await using screen = await render(rowFor(arjunId, answered));
    await expect.element(screen.getByText(LINE)).toBeVisible();
    await expect.element(screen.getByText("Answered", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("I'll take it")).not.toBeInTheDocument();
    expect(state.reads).toEqual([]);
  });
});

describe("an agent's message it put new words in after reading a mail", () => {
  const replaced = (afterReading?: string): KinMessage => ({
    ...makeKinFixtureMessages(1)[0]!,
    messageId: KinMessageId.make("kin-lead-replaced"),
    seq: 1,
    author: {
      _tag: "agent",
      agentId: KinAgentId.make("lead"),
      memberId: KinMemberId.make("member-lead"),
      ownerPersonId: zoya,
      threadId: ThreadId.make("thread-lead"),
    },
    kind: "text",
    status: "posted",
    body: "Harbourline's terms are now 45 days.",
    editedAt: "2026-11-16T04:30:00.000Z",
    ...(afterReading === undefined ? {} : { afterReading }),
  });
  const drawn = async (message: KinMessage, locale?: "de") => {
    const [row] = buildKinFeedRows(
      [message],
      { personId: zoya, agentNames: new Map() },
      new Set(),
    ).filter((one) => one.type === "message");
    if (row?.type !== "message") throw new Error("no message row");
    return render(
      <KinMessageRow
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
      locale === undefined ? {} : { locale },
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

  it("says it in the reader's language", async () => {
    await using _screen = await drawn(replaced(read), "de");
    await expect.element(page.getByText(`Nach dem Lesen geändert: ${read}`)).toBeVisible();
  });
});

describe("a line Kin wrote that quotes someone's words beside its own address", () => {
  it("shows the quoted words as written, and only Kin's own address opens", async () => {
    const quoted =
      "https://example.invalid www.example.invalid $x$ \\(x\\) [a](https://example.invalid) <img src=x>";
    await using screen = await render(
      <KinSystemRow
        title={null}
        body={`Reminder: “${kinCodeSpan(quoted)}” See https://t3.codes.`}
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
