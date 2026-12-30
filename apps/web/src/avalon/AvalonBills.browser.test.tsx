import { avalonBillRowView } from "@t3tools/client-runtime/avalon/avalonBills";
import { makeAvalonBillsHooks } from "@t3tools/client-runtime/avalon/react/avalonBillsHooks";
import type { AvalonBillBatchSummary, AvalonBillRow } from "@t3tools/contracts/avalonBills";
import { AvalonChatError, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppAtomRegistryProvider } from "../rpc/atomRegistry";

const state = vi.hoisted(() => ({
  rows: [] as Array<unknown>,
  batch: null as unknown,
  /** No batch at all yet, and whether this reader may scan. */
  none: false,
  canScan: false,
  act: null as unknown as (...args: Array<unknown>) => unknown,
  keepAll: null as unknown as (...args: Array<unknown>) => unknown,
  readUnreadAgain: null as unknown as (...args: Array<unknown>) => unknown,
  fix: null as unknown as (...args: Array<unknown>) => Promise<boolean>,
}));

vi.mock(import("../assets/assetUrls"), async (original) => ({
  ...(await original()),
  useAssetUrls: (_environmentId, resources) =>
    resources.map(
      () => "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
    ),
}));

vi.mock(import("./useAvalonBills"), () => ({
  useAvalonBillBatches: (() => ({
    allowed: true,
    state: {
      _tag: "ready",
      value: { batches: state.none ? [] : [state.batch], bills: [] },
      stale: false,
    },
    refresh: () => {},
  })) as never,
  useAvalonBillBatchesList: (() => ({
    allowed: true,
    state: { records: [state.batch], more: false, loading: false, failed: null },
    list: { loadMore: async () => {}, refresh: () => {} },
  })) as never,
  useAvalonBillBatch: (() => ({
    state: { _tag: "ready", value: { batches: [], bills: state.rows }, stale: false },
    rows: state.rows,
    batch: state.batch,
    refresh: () => {},
  })) as never,
  useAvalonBillActions: (() => ({
    allowed: true,
    busy: null,
    problem: null,
    kept: null,
    act: state.act,
    keepAll: state.keepAll,
    readUnreadAgain: state.readUnreadAgain,
  })) as never,
  useAvalonBillFix: (() => ({ busy: false, problem: null, save: state.fix })) as never,
  useAvalonBillReader: (() => ({ state: { _tag: "none" }, refresh: () => {} })) as never,
  useAvalonCanScanBills: (() => state.canScan) as never,
}));

vi.mock(import("./useAvalonCompany"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonHomeCurrency: (() => "INR") as never,
}));

import "~/index.css";
import { render } from "../../test/render";
import { AvalonBillsPage } from "./AvalonBills";

// Invented company, people and payees only.
const target = { environmentId: EnvironmentId.make("env-1"), orgId: AvalonOrgId.make("ambermill") };
const SHA = (n: number) => String(n).padStart(64, "0");
const file = (n: number) => ({
  attachmentId: `${STORED_ID.attachmentDash}${n}`,
  name: `bill-${n}.jpg`,
  mimeType: "image/jpeg",
  chatId: "chat-1",
  messageId: "m-1",
});
const bill = (n: number, overrides: Partial<AvalonBillRow>) =>
  ({
    sha256: SHA(n),
    batchId: "b-1",
    file: file(n),
    read: {},
    addedAt: "2026-11-24T09:00:00.000Z",
    ...overrides,
  }) as AvalonBillRow;

function setup() {
  state.rows = [
    bill(1, {
      state: "read",
      read: { vendor: "Sample Cloud", amount: "49", currency: "USD" },
    }),
    bill(2, {
      state: "duplicate",
      read: { vendor: "Tidewater Freight", amount: "2350", currency: "INR", currencyAssumed: true },
      duplicateOf: { key: AvalonRecordKey.make("EXP-2"), title: "Tidewater Freight, Nov 2026" },
    }),
    bill(3, { state: "unreadable", problem: "Couldn't read: amount, currency" }),
    bill(4, {
      state: "unreadable",
      read: { vendor: "Tidewater Freight", date: "2026-11-03", amount: "1180000", currency: "CAD" },
      problem: "The amount is far above your other bills: check it.",
      readClean: true,
    }),
  ];
  state.batch = {
    batchId: "b-1",
    addedBy: "rhea",
    addedAt: "2026-11-24T09:00:00.000Z",
    chatId: "chat-1",
    widgetId: "bills:b-1",
    bills: 3,
    states: { reading: 0, read: 1, kept: 0, dropped: 0, duplicate: 1, unreadable: 1 },
  } as unknown as AvalonBillBatchSummary;
  state.act = vi.fn();
  state.keepAll = vi.fn();
  state.readUnreadAgain = vi.fn();
  state.fix = vi.fn(async () => true);
  state.none = false;
  state.canScan = false;
  return {
    act: state.act,
    keepAll: state.keepAll,
    readUnreadAgain: state.readUnreadAgain,
    fix: state.fix,
  };
}

describe("bills added in bulk", () => {
  it("offers each bill what its state allows, and sends the tap that was made", async () => {
    const host = setup();
    const onOpenRecord = vi.fn();
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonBillsPage
          {...target}
          batchId="b-1"
          onOpenRecord={onOpenRecord}
          onOpenBatch={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(
        screen.getByText("3 bills: 1 to keep, 1 looks like a duplicate, 1 couldn't be read."),
      )
      .toBeVisible();
    await expect
      .element(screen.getByText("Looks like EXP-2 Tidewater Freight, Nov 2026"))
      .toBeVisible();
    await expect.element(screen.getByText("Couldn't read: amount, currency")).toBeVisible();
    // In the currency printed on it, never converted.
    await expect.element(screen.getByText("$49.00")).toBeVisible();
    // No currency printed on it: the row says which one Avalon took.
    await expect.element(screen.getByText("No currency printed: read as INR")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Open bill-1.jpg" }));
    await userEvent.click(page.getByRole("button", { name: "Close image preview" }));

    // Read cleanly, not kept: looked over in its form, or dismissed. It has no record to open yet.
    await expect
      .element(screen.getByRole("button", { name: "Fix and keep: Sample Cloud, $49.00" }))
      .toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss: Sample Cloud, $49.00" }));
    expect(host.act).toHaveBeenLastCalledWith(expect.objectContaining({ key: SHA(1) }), "dismiss");

    await userEvent.click(
      screen.getByRole("button", { name: /^Add anyway: Tidewater Freight, \S+2,350\.00$/ }),
    );
    expect(host.act).toHaveBeenLastCalledWith(
      expect.objectContaining({ key: SHA(2) }),
      "addAnyway",
    );
    await userEvent.click(
      screen.getByRole("button", { name: /^Open original: Tidewater Freight, \S+2,350\.00$/ }),
    );
    expect(onOpenRecord).toHaveBeenLastCalledWith("EXP-2");

    await userEvent.click(screen.getByRole("button", { name: "Read again: Bill 3" }));
    expect(host.act).toHaveBeenLastCalledWith(
      expect.objectContaining({ key: SHA(3) }),
      "readAgain",
    );
    await userEvent.click(screen.getByRole("button", { name: "Dismiss: Bill 3" }));
    expect(host.act).toHaveBeenLastCalledWith(expect.objectContaining({ key: SHA(3) }), "dismiss");
    // Read cleanly with a figure to check: fixed in place, since reading again reads the same.
    await expect.element(screen.getByText("CA$1,180,000.00")).toBeVisible();
    await expect
      .element(
        screen.getByRole("button", { name: "Fix and keep: Tidewater Freight, CA$1,180,000.00" }),
      )
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Fix and keep: Bill 3" }))
      .toBeVisible();
    await expect
      .element(
        screen.getByRole("button", { name: "Read again: Tidewater Freight, CA$1,180,000.00" }),
      )
      .not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Keep all that read cleanly" }));
    expect(host.keepAll).toHaveBeenCalledOnce();
    // The one row reading again can change is asked for, and the button says how many.
    await userEvent.click(screen.getByRole("button", { name: "Read the unread one again" }));
    expect(host.readUnreadAgain).toHaveBeenLastCalledWith([
      expect.objectContaining({ key: SHA(3) }),
    ]);
  });

  it("keeps a clean bill in one tap, and sets a duplicate beside the expense it looks like", async () => {
    const host = setup();
    state.rows = [
      bill(1, {
        state: "read",
        keepRevision: "a".repeat(24),
        read: {
          vendor: "Harbor Cafe",
          date: "2026-11-20",
          amount: "12",
          currency: "EUR",
          tax: "1.25",
          category: "meals",
          paymentStatus: "paid",
        },
      }),
      bill(2, {
        state: "duplicate",
        read: { vendor: "Tidewater Freight", date: "2026-11-03", amount: "2350", currency: "INR" },
        duplicateOf: {
          key: AvalonRecordKey.make("EXP-2"),
          title: "Tidewater Freight, Nov 2026",
          vendor: "Tidewater Freight",
          date: "2026-11-04",
          amount: { minor: 235_000, currency: "INR" },
        },
      }),
    ];
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonBillsPage {...target} batchId="b-1" onOpenRecord={() => {}} onOpenBatch={() => {}} />
      </AppAtomRegistryProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Keep: Harbor Cafe, €12.00" }));
    expect(host.act).toHaveBeenLastCalledWith(
      expect.objectContaining({
        key: SHA(1),
        keep: { entered: expect.objectContaining({ amount: "12.00" }), expect: "a".repeat(24) },
      }),
      "keep",
    );
    await expect.element(screen.getByText("Possible duplicate")).toBeVisible();
    await expect.element(screen.getByRole("columnheader", { name: "EXP-2" })).toBeVisible();
    await expect.element(screen.getByRole("row", { name: /^Amount .*Same$/ })).toBeVisible();
    await expect.element(screen.getByRole("row", { name: /^Date .*Different$/ })).toBeVisible();
  });

  it("a keep the host refuses as changed says so, reads the bills again and is asked anew", async () => {
    const sent: Array<{ readonly clientRequestId: string; readonly expect?: string }> = [];
    const refresh = vi.fn();
    const none = Atom.make(true);
    const { useAvalonBillActions } = makeAvalonBillsHooks(
      {
        avalonClient: {
          billsKeepRead: { permissionAtom: () => none },
          billsKeepEntered: "keepEntered",
        },
        useAtomCommand:
          (command: unknown) =>
          async ({ input }: { readonly input: (typeof sent)[number] }) => {
            if (command !== "keepEntered") throw new Error("Only the keep is asked for.");
            sent.push(input);
            return sent.length < 3
              ? AsyncResult.fail(
                  new AvalonChatError({
                    reason: "invalid_state",
                    message: "This bill changed since you saw it: look at it again.",
                  }),
                )
              : AsyncResult.success({ expense: "EXP-9" });
          },
        avalonHostConnected: () => true,
        newId: () => `request-${sent.length}`,
      } as unknown as Parameters<typeof makeAvalonBillsHooks>[0],
      {} as never,
    );
    const seen = (keepRevision: string, amount: string) =>
      avalonBillRowView(
        bill(1, {
          state: "read",
          keepRevision,
          read: {
            vendor: "Harbor Cafe",
            date: "2026-11-20",
            amount,
            currency: "EUR",
            paymentStatus: "paid",
          },
        }),
      );
    function Taps(props: { readonly view: ReturnType<typeof seen> }) {
      const actions = useAvalonBillActions(target, "b-1", refresh);
      return (
        <>
          <button type="button" onClick={() => void actions.act(props.view, "keep")}>
            Tap
          </button>
          <p role="status">{actions.problem?.text}</p>
        </>
      );
    }
    await using screen = await render(
      <AppAtomRegistryProvider>
        <Taps view={seen("a".repeat(24), "12")} />
      </AppAtomRegistryProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Tap" }));
    await expect
      .element(screen.getByText("This bill changed since you saw it: look at it again."))
      .toBeVisible();
    expect(refresh).toHaveBeenCalledOnce();
    // The same row again is the same request; the bill as it is now is another.
    await userEvent.click(screen.getByRole("button", { name: "Tap" }));
    await screen.rerender(
      <AppAtomRegistryProvider>
        <Taps view={seen("b".repeat(24), "13")} />
      </AppAtomRegistryProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Tap" }));
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(3));
    expect(sent.map((one) => [one.clientRequestId, one.expect])).toEqual([
      ["request-0", "a".repeat(24)],
      ["request-0", "a".repeat(24)],
      ["request-2", "b".repeat(24)],
    ]);
  });

  it("fixes a bill not read cleanly in place, every figure read filled in, and keeps it", async () => {
    const host = setup();
    state.rows = [
      bill(5, {
        state: "unreadable",
        problem: "Couldn't read: date",
        read: {
          vendor: "Harbor Cafe",
          amount: "1200",
          currency: "USD",
          tax: "60",
          number: "HC-12",
        },
      }),
    ];
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonBillsPage {...target} batchId="b-1" onOpenRecord={() => {}} onOpenBatch={() => {}} />
      </AppAtomRegistryProvider>,
    );
    await expect.element(screen.getByText("Needs its date")).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "Fix and keep: Harbor Cafe, $1,200.00" }),
    );
    const dialog = page.getByRole("dialog", { name: "Fix and keep" });
    // The form opens on the one figure the person still has to read off it.
    await expect.element(dialog.getByLabelText(/^Date ?Needed$/)).toHaveFocus();
    await expect.element(dialog.getByText("Still needed: date.")).toBeVisible();
    // The bill itself is on the form, and opens whole without leaving it.
    await userEvent.click(dialog.getByRole("button", { name: "Open bill-5.jpg" }));
    await userEvent.click(page.getByRole("button", { name: "Close image preview" }));
    await expect.element(dialog.getByLabelText("Who was paid")).toHaveValue("Harbor Cafe");
    await expect.element(dialog.getByLabelText("Amount")).toHaveValue("1200");
    await expect.element(dialog.getByLabelText("Tax")).toHaveValue("60");
    await expect.element(dialog.getByLabelText("Bill number")).toHaveValue("HC-12");
    // In the currency read off the bill, not the company's.
    await expect.element(dialog.getByText(/USD/)).toBeVisible();
    // The one figure missing is marked as needed, and keeping waits for it.
    await expect.element(dialog.getByLabelText(/^Date ?Needed$/)).toHaveValue("");
    await userEvent.click(dialog.getByRole("button", { name: "Keep" }));
    await expect.element(dialog.getByText("Enter the date.")).toBeVisible();
    // Beside the date it is about, not at the top of the form.
    const dateField = dialog
      .getByLabelText(/^Date ?Needed$/)
      .element()
      .closest("div");
    expect(dateField?.textContent).toContain("Enter the date.");
    expect(dateField?.textContent).not.toContain("Who was paid");
    expect(host.fix).not.toHaveBeenCalled();
    await userEvent.fill(dialog.getByLabelText(/^Date ?Needed$/), "2026-11-06");
    await userEvent.click(dialog.getByRole("button", { name: "Keep" }));
    await userEvent.click(dialog.getByRole("combobox", { name: "Payment status" }));
    await userEvent.click(page.getByRole("option", { name: "Unpaid" }));
    await userEvent.click(dialog.getByRole("button", { name: "Keep" }));
    expect(host.fix).toHaveBeenCalledWith(SHA(5), {
      paymentStatus: "unpaid",
      vendor: "Harbor Cafe",
      date: "2026-11-06",
      amount: "1200.00",
      currency: "USD",
      tax: "60.00",
      number: "HC-12",
    });
    await expect
      .element(page.getByRole("dialog", { name: "Fix and keep" }))
      .not.toBeInTheDocument();
  });

  it("heads a row Reading… only while it is read, and counts only bills whose read landed", async () => {
    setup();
    const reading = bill(6, { state: "reading", read: { vendor: "Inkspot Cloud", amount: "49" } });
    state.rows = [
      reading,
      bill(7, { state: "unreadable", problem: "Finance: The photo is blurred." }),
    ];
    state.batch = {
      ...(state.batch as AvalonBillBatchSummary),
      bills: 2,
      states: { reading: 1, read: 0, kept: 0, dropped: 0, duplicate: 0, unreadable: 1 },
    };
    const page_ = () => (
      <AppAtomRegistryProvider>
        <AvalonBillsPage {...target} batchId="b-1" onOpenRecord={() => {}} onOpenBatch={() => {}} />
      </AppAtomRegistryProvider>
    );
    await using screen = await render(page_());
    await expect.element(screen.getByText("Reading…")).toBeVisible();
    await expect
      .element(screen.getByText("1 bill so far: 1 couldn't be read. 1 more being read."))
      .toBeVisible();
    // Its read lands: the row says what it is at once, and the count only grows.
    state.rows = [
      { ...reading, state: "unreadable", problem: "Couldn't read: date" },
      state.rows[1]!,
    ];
    state.batch = {
      ...(state.batch as AvalonBillBatchSummary),
      states: { reading: 0, read: 0, kept: 0, dropped: 0, duplicate: 0, unreadable: 2 },
    };
    await screen.rerender(page_());
    await expect.element(screen.getByText("Reading…")).not.toBeInTheDocument();
    await expect.element(screen.getByText("2 bills: 2 couldn't be read.")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Read the 2 unread again" }))
      .toBeVisible();
  });
});
