import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// The host: Work's dated rows, and calendar reads that fail until asked again.
const host = vi.hoisted(() => ({
  calendarAsked: [] as Array<Record<string, unknown>>,
  calendarFails: true,
}));

vi.mock(import("./kinClient"), async (importOriginal) => {
  const real = await importOriginal();
  const Effect = await import("effect/Effect");
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  const freshKeys = new Set<string>();
  const calendarKey = (input: Record<string, unknown>) =>
    JSON.stringify([input.orgId, input.from, input.to, input.viewer]);
  const workDatesAtomFamily = Atom.family(() =>
    Atom.make(() =>
      Effect.succeed({
        rows: [
          {
            record: {
              recordId: "rec-1",
              orgId: "org-tidewater",
              key: "W-1",
              title: "Book the Tidewater Freight trucks",
              state: "open",
              waitingOn: null,
              owner: { _tag: "person", personId: "person-rhea" },
              category: null,
              side: "ours",
              dueAt: "2026-11-27T00:00:00.000Z",
              dueAllDay: true,
              late: false,
              confirmed: true,
              sensitive: false,
              working: false,
              pullRequest: null,
              rev: 1,
              createdAt: "2026-11-10T08:00:00.000Z",
              updatedAt: "2026-11-10T08:00:00.000Z",
              closedAt: null,
            },
            listName: "Work",
            stateLabel: "Not started",
            kind: "due",
            label: "Due",
            at: "2026-11-27T00:00:00.000Z",
            allDay: true,
          },
        ],
        more: false,
      }),
    ),
  );
  const myCalendarAtomFamily = Atom.family((serialized: string) => {
    const input = JSON.parse(serialized) as Record<string, unknown>;
    return Atom.make(() => {
      const fresh = freshKeys.delete(calendarKey(input));
      const { viewer: _viewer, ...rpcInput } = input;
      host.calendarAsked.push({ ...rpcInput, ...(fresh ? { fresh: true } : {}) });
      return host.calendarFails
        ? Effect.die(new Error("socket closed"))
        : Effect.succeed({
            sources: [
              {
                connectionId: "conn-google-rhea",
                service: "google",
                account: "rhea@tidewater.example",
                company: false,
                status: "ok",
              },
            ],
            events: [
              {
                connectionId: "conn-google-rhea",
                id: "evt-1",
                title: "Tidewater Freight review",
                start: "2026-11-27",
                end: "2026-11-28",
                allDay: true,
                zone: null,
                link: "https://calendar.google.com/calendar/event?eid=abc123",
                repeats: false,
              },
            ],
            more: false,
          });
    });
  });
  return {
    ...real,
    kinClient: {
      ...real.kinClient,
      workDates: { ...real.kinClient.workDates, permissionAtom: () => allowed },
      workDatesQuery: ({ input }: { readonly input: Record<string, unknown> }) =>
        workDatesAtomFamily(JSON.stringify(input)),
      myCalendarQuery: ({ input }: { readonly input: Record<string, unknown> }) =>
        myCalendarAtomFamily(JSON.stringify(input)),
      markMyCalendarFresh: ({ input }: { readonly input: Record<string, unknown> }) => {
        freshKeys.add(calendarKey(input));
      },
    } as never,
  };
});

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinWorkDates } from "./KinWorkDates";

function setup() {
  host.calendarAsked = [];
  host.calendarFails = true;
}

const names = {
  people: new Map(),
  agents: new Map(),
  me: "person-rhea",
  zone: "UTC",
};

describe("Dates beside the calendar", () => {
  it("keeps Work dates when the calendar can't be read, says so once, and Try again recovers", async () => {
    setup();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinWorkDates
          environmentId={"env-1" as never}
          orgId={"org-tidewater" as never}
          live={{ seq: 1 } as never}
          stale={false}
          directory={{ names } as never}
          onOpenKey={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByText("Book the Tidewater Freight trucks")).toBeVisible();
    await expect
      .element(page.getByText("Couldn't load your calendar. Your Work dates are all here."))
      .toBeVisible();
    host.calendarFails = false;
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    await expect
      .element(page.getByRole("link", { name: /^Tidewater Freight review\./ }))
      .toHaveAttribute("href", "https://calendar.google.com/calendar/event?eid=abc123");
    await expect.element(page.getByText("Book the Tidewater Freight trucks")).toBeVisible();
    await expect
      .element(page.getByText("Couldn't load your calendar. Your Work dates are all here."))
      .not.toBeInTheDocument();
    // Try again skips the host's short-lived copy.
    expect(host.calendarAsked.map((input) => input.fresh)).toEqual([undefined, true]);
  });
});
