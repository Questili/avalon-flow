import {
  KIN_ENGINE_SAMPLES,
  type KinEngineSampleName,
} from "@t3tools/client-runtime/kin/engine/samples";
import {
  KinOrgId,
  type EnvironmentId,
  type KinEngineCommand,
  type KinEngineDraftView,
  type KinEnginePageView,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { EngineDraftFrame } from "./EngineDraft";
import type { EngineAnswer, EngineHost } from "./engineHost";
import { EnginePage, type EnginePageState } from "./EnginePage";

const makeHost = (view: KinEnginePageView, over: Partial<EngineHost> = {}): EngineHost => ({
  target: { environmentId: "env" as EnvironmentId, orgId: KinOrgId.make("org") },
  me: "person_rhea",
  people: [
    { id: "person_rhea", name: "Rhea Kapoor" },
    { id: "person_zoya", name: "Zoya Khan" },
    { id: "person_arjun", name: "Arjun Patel" },
  ],
  zone: "Asia/Kolkata",
  now: Date.parse("2026-12-22T10:05:00+05:30"),
  currency: "INR",
  online: true,
  list: async (id, ask) => {
    const block = view.blocks.find((one) => one._tag === "list" && one.id === id);
    if (block?._tag !== "list") return null;
    const words = (ask.search ?? "").toLowerCase();
    const rows = block.rows.filter((row) => row.title.toLowerCase().includes(words));
    return { ...block, rows, count: rows.length };
  },
  act: async () => ({ _tag: "done", seq: 419, wrote: [] }),
  open: () => undefined,
  ...over,
});

const ready = (view: KinEnginePageView): EnginePageState => ({
  _tag: "ready",
  page: view,
  readAt: null,
});

function Screen(props: {
  readonly view: KinEnginePageView;
  readonly record?: KinEnginePageView;
  readonly host?: Partial<EngineHost>;
  readonly state?: EnginePageState;
  readonly notice?: React.ReactNode;
}) {
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <EnginePage
        state={props.state ?? ready(props.view)}
        record={props.record === undefined ? null : ready(props.record)}
        host={makeHost(props.view, props.host)}
        main={false}
        onRetry={() => undefined}
        notice={props.notice}
      />
    </div>
  );
}

describe("EnginePage", () => {
  it("says which field is missing, keeps the keyboard there, and sends once it is filled", async () => {
    const sent: KinEngineCommand[] = [];
    await using screen = await render(
      <Screen
        view={KIN_ENGINE_SAMPLES.emptySpace}
        host={{
          act: async (commands) => {
            sent.push(...commands);
            return { _tag: "done", seq: 419, wrote: [] };
          },
        }}
      />,
    );
    await screen.getByRole("button", { name: "Add item" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Add item" });
    await dialog.getByRole("button", { name: "Add item" }).click();
    await expect.element(dialog.getByText("Name is needed.")).toBeVisible();
    const name = dialog.getByRole("textbox", { name: "Name" });
    await expect.element(name).toHaveFocus();
    expect(sent).toEqual([]);
    await userEvent.keyboard("Blue thread{Enter}");
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toEqual({ do: "add", kind: "items", with: { name: "Blue thread" } });
  });

  it("shows why a move is refused, and opens the record that would let it through", async () => {
    const opened: string[] = [];
    const refused: EngineAnswer = {
      _tag: "refused",
      say: "Finish every step before this task is done.",
      step: 0,
      fix: [{ id: "steps:4", kind: "steps", rev: 1, title: "Check the size", cells: {}, can: [] }],
    };
    await using screen = await render(
      <Screen
        view={KIN_ENGINE_SAMPLES.projectPage}
        host={{ act: async () => refused, open: (row) => opened.push(row?.id ?? "") }}
      />,
    );
    await screen.getByRole("button", { name: /Mark done: Photograph the new menu/ }).click();
    const dialog = page.getByRole("dialog");
    await expect
      .element(dialog.getByRole("alert"))
      .toHaveTextContent("Finish every step before this task is done.");
    await dialog.getByRole("button", { name: "Check the size" }).click();
    expect(opened).toEqual(["steps:4"]);
  });

  it("moves a board's card with the keyboard, by the move that ends in that lane", async () => {
    const sent: KinEngineCommand[] = [];
    await page.viewport(1440, 900);
    await using screen = await render(
      <Screen
        view={KIN_ENGINE_SAMPLES.taskBoard}
        host={{
          act: async (commands) => {
            sent.push(...commands);
            return { _tag: "done", seq: 419, wrote: [] };
          },
        }}
      />,
    );
    const card = screen.container.querySelector<HTMLElement>('[data-kin-row="tasks:2"]')!;
    card.focus();
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    await expect.poll(() => sent).toEqual([{ do: "move", id: "tasks:2", rev: 1, by: "start" }]);
    await expect.element(card).toHaveFocus();
  });
});

const DRAFT: KinEngineDraftView = {
  draftId: "d1",
  space: "invoices",
  body: "",
  rev: 2,
  over: 3,
  problems: [],
  card: {
    draftId: "d1",
    checkId: "c1",
    name: "Invoices",
    lines: [
      "Everyone in Finance can see every invoice.",
      "A payment can't be more than what is owed.",
      "Nothing is sent.",
      "Received stays ₹2,10,000.",
    ],
    question: {
      ask: "Nila Foods owes ₹24,000 and pays ₹10,000. What is still owed?",
      answers: ["₹14,000", "₹24,000", "₹10,000"],
    },
  },
};

/** VITE_KIN_ENGINE_PICTURES names a folder: every sample, wide and narrow, light and dark. */
const folder: string | undefined = import.meta.env.VITE_KIN_ENGINE_PICTURES;
describe.runIf(folder)("pictures", () => {
  const shoot = async (name: string, rtl = false) => {
    document.documentElement.dir = rtl ? "rtl" : "ltr";
    for (const theme of ["light", "dark"] as const) {
      document.documentElement.classList.toggle("dark", theme === "dark");
      for (const [width, height] of [
        [1440, 1000],
        [390, 844],
      ] as const) {
        await page.viewport(width, height);
        await new Promise((done) => setTimeout(done, 120));
        await page.screenshot({ path: `${folder}/${name}-${width}-${theme}.png` });
        const wide = document.documentElement.scrollWidth;
        if (wide > width) console.warn(`${name} at ${width} scrolls sideways: ${wide}`);
      }
    }
    document.documentElement.classList.remove("dark");
    document.documentElement.dir = "ltr";
  };
  const only: string | undefined = import.meta.env.VITE_KIN_ENGINE_ONLY;
  const picture = (name: string, run: () => Promise<void>) =>
    it.runIf(only === undefined || only.split(",").includes(name))(name, run, 60_000);
  const HOMES: ReadonlyArray<KinEngineSampleName> = [
    "clinicDay",
    "invoiceList",
    "taskBoard",
    "emptySpace",
    "longNames",
    "seesLittle",
  ];
  for (const name of HOMES)
    picture(name, async () => {
      await using _screen = await render(<Screen view={KIN_ENGINE_SAMPLES[name]} />);
      await shoot(name);
    });
  const RECORDS = [
    ["clinicPatient", "clinicDay"],
    ["invoiceRecord", "invoiceList"],
    ["projectPage", "taskBoard"],
  ] as const;
  for (const [name, home] of RECORDS)
    picture(name, async () => {
      await using _screen = await render(
        <Screen view={KIN_ENGINE_SAMPLES[home]} record={KIN_ENGINE_SAMPLES[name]} />,
      );
      await shoot(name);
    });
  picture("form", async () => {
    await using screen = await render(<Screen view={KIN_ENGINE_SAMPLES.invoiceList} />);
    await page.viewport(1440, 1000);
    await screen.getByRole("button", { name: "Add", exact: true }).first().click().catch(() => {});
    await screen.getByRole("button", { name: "New invoice" }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "New invoice" }).click();
    await shoot("form");
  });
  picture("refusal", async () => {
    await using screen = await render(
      <Screen
        view={KIN_ENGINE_SAMPLES.invoiceList}
        record={KIN_ENGINE_SAMPLES.invoiceRecord}
        host={{
          act: async () => ({
            _tag: "refused",
            say: "Payments can't be more than the invoice's total. ₹24,000 is still owed.",
            step: 0,
            field: "amount",
            fix: [],
          }),
        }}
      />,
    );
    await page.viewport(1440, 1000);
    await screen.getByRole("complementary").getByRole("button", { name: "Record payment" }).first().click();
    const amount = page.getByRole("dialog").getByRole("textbox", { name: "Amount" });
    await amount.fill("30000");
    await page.getByRole("dialog").getByRole("button", { name: "Record payment" }).click();
    await shoot("refusal");
  });
  picture("same", async () => {
    await using screen = await render(
      <Screen
        view={KIN_ENGINE_SAMPLES.invoiceList}
        record={KIN_ENGINE_SAMPLES.invoiceRecord}
        host={{
          act: async () => ({
            _tag: "same",
            step: 0,
            like: [
              {
                id: "payments:8",
                kind: "payments",
                rev: 1,
                title: "₹24,000 on 22 Dec",
                cells: {},
                can: [],
              },
            ],
          }),
        }}
      />,
    );
    await page.viewport(1440, 1000);
    await screen.getByRole("complementary").getByRole("button", { name: "Record payment" }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Record payment" }).click();
    await shoot("same");
  });
  picture("draft", async () => {
    await using _screen = await render(
      <Screen
        view={KIN_ENGINE_SAMPLES.invoiceList}
        notice={
          <EngineDraftFrame
            draft={DRAFT}
            progress={null}
            busy={false}
            online
            problem={null}
            onCheck={() => undefined}
            onPublish={() => undefined}
          />
        }
      />,
    );
    await shoot("draft");
  });
  picture("offline", async () => {
    await using _screen = await render(
      <Screen
        view={KIN_ENGINE_SAMPLES.taskBoard}
        host={{ online: false }}
        state={{
          _tag: "ready",
          page: KIN_ENGINE_SAMPLES.taskBoard,
          readAt: Date.parse("2026-12-22T09:12:00+05:30"),
        }}
      />,
    );
    await shoot("offline");
  });
  picture("states", async () => {
    await using screen = await render(
      <Screen view={KIN_ENGINE_SAMPLES.taskBoard} state={{ _tag: "loading" }} />,
    );
    await shoot("loading");
    await screen.rerender(
      <Screen
        view={KIN_ENGINE_SAMPLES.taskBoard}
        state={{ _tag: "failed", cause: null, retry: () => undefined }}
      />,
    );
    await shoot("failed");
  });
  picture("rtl", async () => {
    await using _screen = await render(
      <Screen view={KIN_ENGINE_SAMPLES.invoiceList} record={KIN_ENGINE_SAMPLES.clinicPatient} />,
    );
    await shoot("rtl", true);
  });
  picture("large", async () => {
    document.documentElement.style.fontSize = "200%";
    await using _screen = await render(<Screen view={KIN_ENGINE_SAMPLES.invoiceList} />);
    await shoot("large-text");
    document.documentElement.style.fontSize = "";
  });
});
