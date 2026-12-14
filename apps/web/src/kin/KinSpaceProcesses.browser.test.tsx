import type { KinSpaceProcess } from "@t3tools/client-runtime/kin/kinSpaceProcesses";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { KinSpaceProcesses, useKinSpaceProcessRequests } from "./KinSpaceProcesses";
import type { Send } from "./space/kit";

const SUMMARY =
  "Every Monday morning, look for leads nobody has spoken to in two weeks, make a follow-up task for each one's owner, and send you a short note with the list.";

const FOLLOW_UP: KinSpaceProcess = {
  id: "follow-up",
  name: "Follow up quiet leads",
  rev: 3,
  status: "active",
  summary: SUMMARY,
  manual: true,
  latest: "Monday: 4 follow-up tasks made",
  figures: [
    { label: "Runs", value: "12" },
    { label: "Tasks made", value: "37" },
  ],
  review: { run: "run-9", question: "Make follow-up tasks for these 4 leads?" },
};

type Shape = Send["shape"];
const done: Awaited<ReturnType<Shape>> = {
  ok: true,
  value: { ok: true, rev: 4, receipt: "" },
};
const notSent: Awaited<ReturnType<Shape>> = {
  ok: false,
  problem: "Not sent: you're offline.",
  changed: false,
  retry: true,
};

function Processes(props: {
  readonly processes: ReadonlyArray<KinSpaceProcess>;
  readonly shape: Shape;
  readonly canAct?: boolean;
}) {
  const requests = useKinSpaceProcessRequests();
  return (
    <KinSpaceProcesses
      processes={props.processes}
      send={{ shape: props.shape } as unknown as Send}
      canAct={props.canAct ?? true}
      requests={requests}
    />
  );
}

const sent = (shape: ReturnType<typeof vi.fn>, call: number) =>
  (shape.mock.calls[call]![0] as Parameters<Shape>[0]).processAction;

describe("KinSpaceProcesses", () => {
  it("answers a review only after showing its question, naming the run", async () => {
    const shape = vi.fn<Shape>(async () => done);
    await using screen = await render(<Processes processes={[FOLLOW_UP]} shape={shape} />);
    await expect.element(screen.getByText("Waiting for your review")).toBeVisible();
    await expect.element(screen.getByText("Last time:")).toBeVisible();
    await expect.element(screen.getByText("37")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    const ask = page.getByRole("alertdialog");
    await expect.element(ask.getByText("Make follow-up tasks for these 4 leads?")).toBeVisible();
    expect(shape).not.toHaveBeenCalled();
    await userEvent.click(ask.getByRole("button", { name: "Approve" }));

    await vi.waitFor(() => expect(shape).toHaveBeenCalledTimes(1));
    expect(sent(shape, 0)).toMatchObject({
      id: "follow-up",
      rev: 3,
      action: "approve",
      run: "run-9",
    });
  });

  it("shows the whole summary before turning a draft on, and cancelling sends nothing", async () => {
    const shape = vi.fn<Shape>(async () => done);
    const draft: KinSpaceProcess = { ...FOLLOW_UP, status: "draft", review: undefined };
    await using screen = await render(<Processes processes={[draft]} shape={shape} />);
    await expect.element(screen.getByText("Not on yet")).toBeVisible();
    expect(screen.container.querySelector("button")?.textContent).toBe("Turn on");

    await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
    const ask = page.getByRole("alertdialog");
    await expect.element(ask.getByText(SUMMARY)).toBeVisible();
    await userEvent.click(ask.getByRole("button", { name: "Cancel" }));
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
    expect(shape).not.toHaveBeenCalled();
  });

  it("retries a send that may not have arrived with the same request", async () => {
    const shape = vi.fn<Shape>().mockResolvedValueOnce(notSent).mockResolvedValue(done);
    const active: KinSpaceProcess = { ...FOLLOW_UP, review: undefined };
    await using screen = await render(<Processes processes={[active]} shape={shape} />);

    await userEvent.click(screen.getByRole("button", { name: "Run now" }));
    await expect.element(screen.getByRole("alert")).toHaveTextContent("Not sent: you're offline.");
    await userEvent.click(screen.getByRole("button", { name: "Run now" }));
    await vi.waitFor(() => expect(shape).toHaveBeenCalledTimes(2));
    await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
    expect(sent(shape, 1)?.requestId).toBe(sent(shape, 0)?.requestId);

    // Once the host has answered, the next press is a new request.
    await userEvent.click(screen.getByRole("button", { name: "Run now" }));
    await vi.waitFor(() => expect(shape).toHaveBeenCalledTimes(3));
    expect(sent(shape, 2)?.requestId).not.toBe(sent(shape, 1)?.requestId);
    expect(sent(shape, 2)?.action).toBe("run");
  });

  it("shows processes without their buttons where this device may not change them", async () => {
    await using screen = await render(
      <Processes processes={[FOLLOW_UP]} shape={vi.fn<Shape>()} canAct={false} />,
    );
    await expect.element(screen.getByText("Follow up quiet leads")).toBeVisible();
    expect(screen.container.querySelector("button")).toBeNull();
  });
});

it("shows another maker and Pause only until a former maker's workflow can be removed", async () => {
  const shape = vi.fn<Shape>(async () => done);
  for (const active of [true, false]) {
    const flow: KinSpaceProcess = {
      id: "rota",
      name: "Check the new rota",
      status: active ? "active" : "paused",
      rev: 2,
      manual: false,
      summary: "",
      otherMaker: "Meera",
      ...(!active ? { canRemoveOther: true as const } : {}),
    };
    await using screen = await render(<Processes processes={[flow]} shape={shape} />);
    await expect.element(screen.getByText("Created by: Meera")).toBeVisible();
    await expect.element(screen.getByText("Workflow steps")).not.toBeInTheDocument();
    expect(
      Array.from(screen.container.querySelectorAll("button"), (button) => button.textContent),
    ).toEqual([active ? "Pause" : "Remove"]);
    if (!active) {
      await userEvent.click(screen.getByRole("button", { name: "Remove" }));
      const ask = page.getByRole("alertdialog");
      await expect.element(ask.getByText(/pending runs will stop/i)).toBeVisible();
      await userEvent.click(ask.getByRole("button", { name: "Remove" }));
      await vi.waitFor(() =>
        expect(sent(shape, 0)).toMatchObject({ id: "rota", action: "remove" }),
      );
    }
  }
});
