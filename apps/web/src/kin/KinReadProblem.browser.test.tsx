import { useAtomValue } from "@effect/atom-react";
import type { KinReadState } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinWorkReadState } from "@t3tools/client-runtime/kin/kinWorkForms";
import { EnvironmentId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const host = vi.hoisted(() => ({ connected: true, reads: 0, answer: "rows" }));
vi.mock(import("./useKinHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinHostAt: () =>
    ({ _tag: "host", environmentId: "env-ambermill", connected: host.connected }) as never,
}));

import "~/index.css";
import { act, fakeTimers, render } from "../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { KinReadProblem } from "./KinReadProblem";

// Each read gives the current answer: "fail", "hang" or "rows". Invented data.
const read = Atom.make((): AsyncResult.AsyncResult<string, unknown> => {
  const answer = host.answer;
  host.reads += 1;
  if (answer === "fail") return AsyncResult.failure(Cause.fail(new Error("socket closed")));
  if (answer === "hang") return AsyncResult.initial();
  if (answer === "empty") return AsyncResult.success("");
  return AsyncResult.success("Orbit Dental care retainer");
}).pipe(Atom.keepAlive);

function Screen(props: { readonly state?: KinReadState }) {
  const state = kinWorkReadState(useAtomValue(read));
  const shown = props.state ?? state;
  return (
    <>
      <KinReadProblem
        environmentId={EnvironmentId.make("env-ambermill")}
        state={shown}
        words={{ what: "Couldn't load your briefs.", loading: "Loading your briefs…" }}
        onRetry={() => appAtomRegistry.refresh(read)}
      >
        {state._tag === "ready" && state.value !== "" ? <p>{state.value}</p> : undefined}
      </KinReadProblem>
    </>
  );
}

const setup = (answer: string, connected = true) => {
  host.answer = answer;
  host.reads = 0;
  host.connected = connected;
  appAtomRegistry.refresh(read);
};

const screen = (state?: KinReadState) => (
  <AppAtomRegistryProvider>
    <Screen {...(state === undefined ? {} : { state })} />
  </AppAtomRegistryProvider>
);

describe("KinReadProblem", () => {
  it("says what failed, and its Try again reads the same thing again", async () => {
    setup("fail");
    await using _screen = await render(screen());
    await expect
      .element(
        page.getByText(
          "Couldn't load your briefs. Check your connection to the server and try again.",
        ),
      )
      .toBeVisible();
    // One live sentence; Try again isn't inside it, so it isn't announced twice.
    const alerts = page.getByRole("alert").elements();
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.querySelector("button")).toBeNull();
    const reads = host.reads;
    host.answer = "rows";
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    await expect.element(page.getByText("Orbit Dental care retainer")).toBeVisible();
    expect(host.reads).toBe(reads + 1);
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
    // Focus stays on the frame that now holds what was read, not back at the page.
    expect(document.activeElement?.textContent).toBe("Orbit Dental care retainer");
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
  });

  it("keeps focus in place when Try again finds nothing to show", async () => {
    setup("fail");
    await using _screen = await render(screen());
    await expect.element(page.getByRole("alert")).toBeVisible();
    host.answer = "empty";
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
  });

  it("says a refusal plainly with who can change it, and nothing to press", async () => {
    setup("rows");
    await using _screen = await render(screen({ _tag: "refused" }));
    await expect.element(page.getByText("You don't have access to this.")).toBeVisible();
    await expect
      .element(page.getByText("The owner or a co-owner can change what you see."))
      .toBeVisible();
    await expect.element(page.getByRole("button")).not.toBeInTheDocument();
  });

  it("says a device's sign-in can't see it, with no advice about a person's access", async () => {
    setup("rows");
    await using _screen = await render(screen({ _tag: "refused", device: true }));
    await expect.element(page.getByText("This device isn't allowed to see this.")).toBeVisible();
    await expect
      .element(page.getByText("The owner or a co-owner can change what you see."))
      .not.toBeInTheDocument();
    await expect.element(page.getByRole("button")).not.toBeInTheDocument();
  });

  it("says offline while this device has no connection, not that it failed", async () => {
    setup("fail", false);
    await using _screen = await render(screen());
    await expect.element(page.getByText("You're offline")).toBeVisible();
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
    await expect.element(page.getByRole("button")).not.toBeInTheDocument();
  });

  it("holds placeholders, then says it is loading, then slow with Try again that reads again", async () => {
    setup("rows");
    await using rendered = await render(screen());
    await expect.element(page.getByText("Orbit Dental care retainer")).toBeVisible();
    using _timers = fakeTimers();
    host.answer = "hang";
    act(() => appAtomRegistry.refresh(read));
    await rendered.rerender(screen());
    // Screen readers hear it at once; the words show only once it takes a moment.
    await expect.element(page.getByRole("status")).toBeInTheDocument();
    expect(document.querySelector("[role=status] .sr-only")?.textContent).toBe(
      "Loading your briefs…",
    );
    await act(() => vi.advanceTimersByTime(1_500));
    await expect.element(page.getByText("Loading your briefs…")).toBeVisible();
    await act(() => vi.advanceTimersByTime(8_500));
    await expect.element(page.getByText("This is taking longer than usual.")).toBeVisible();
    // A hung read stops pulsing placeholders once it says so.
    expect(document.querySelector("[data-slot=skeleton]")).toBeNull();
    const reads = host.reads;
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    expect(host.reads).toBe(reads + 1);
    await expect
      .element(page.getByText("This is taking longer than usual."))
      .not.toBeInTheDocument();
    expect(document.activeElement).not.toBe(document.body);
  });
});
