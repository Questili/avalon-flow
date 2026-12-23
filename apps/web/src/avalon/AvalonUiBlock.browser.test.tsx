import "~/index.css";
import {
  EnvironmentId,
  AvalonChatId,
  AvalonOrgId,
  AvalonMessageId,
  type AvalonUiRef,
  type AvalonUiSnapshot,
  type AvalonUiProposal,
} from "@t3tools/contracts";
import type { AvalonUiReady } from "@t3tools/client-runtime/avalon/avalonUiRuntime";
import { PrimaryConnectionTarget } from "@t3tools/client-runtime/connection";
import { htmlRenderFileName } from "@t3tools/shared/htmlRender";
import {
  avalonVisualContentSecurityPolicy,
  avalonVisualOuterDocument,
  avalonVisualPageDocument,
} from "@t3tools/shared/avalonVisual";
import * as Option from "effect/Option";
import * as Effect from "effect/Effect";
import { Atom, AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { commands, page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { AvalonUiBlock } from "./AvalonUiBlock";
import { AvalonMessagePage } from "./AvalonMessagePage";
import { avalonClient } from "./avalonClient";
import { assetEnvironment } from "../state/assets";
import { environmentSession } from "../state/session";

const environmentId = EnvironmentId.make("test-env");
const figure: AvalonUiRef = {
  _tag: "ui",
  v: 1,
  figureId: "f_abcdefghij",
  title: "Studio capacity",
  fallback: "Estimate weekly reviews.",
};
const input = {
  orgId: AvalonOrgId.make("studio"),
  chatId: AvalonChatId.make("planning"),
  messageId: AvalonMessageId.make("plan"),
  figureId: figure.figureId,
};
const ready: AvalonUiReady = {
  _tag: "ready",
  figureId: figure.figureId,
  title: figure.title,
  fallback: figure.fallback,
  revision: "v1",
  root: "plan",
  state: [
    { id: "staff", type: "number", min: 1, max: 10, initial: 4 },
    { id: "query", type: "text", initial: "", maxLength: 80 },
  ],
  nodes: [
    { kind: "stack", id: "plan", children: ["capacity", "search", "schedule", "draft"] },
    { kind: "calculator", id: "capacity", children: ["slider", "metrics"] },
    { kind: "slider", id: "slider", bind: "staff", label: "Designers", step: 1 },
    { kind: "grid", id: "metrics", columns: 2, children: ["result", "pending"] },
    {
      kind: "metric",
      id: "result",
      label: "Weekly capacity",
      value: {
        op: "mul",
        args: [
          { op: "ref", ref: "$state.staff" },
          { op: "literal", value: 3 },
        ],
      },
    },
    {
      kind: "metric",
      id: "pending",
      label: "Reviews requested",
      value: { op: "sum", data: "jobs", field: "reviews" },
    },
    {
      kind: "filterBar",
      id: "search",
      data: "jobs",
      filters: [{ field: "name", bind: "query", label: "Filter by client" }],
    },
    {
      kind: "table",
      id: "schedule",
      data: "jobs",
      sortable: true,
      columns: [
        { field: "name", label: "Client" },
        { field: "reviews", label: "Reviews" },
      ],
    },
    {
      kind: "form",
      id: "draft",
      fields: [{ bind: "staff", label: "Designers on the team" }],
      submit: { label: "Draft reply", action: { kind: "reply", fields: ["staff"] } },
    },
  ],
  data: [
    {
      _tag: "rows",
      id: "jobs",
      columns: ["name", "reviews"],
      rows: [{ cells: ["Orbit Dental Care", 10] }, { cells: ["Lumen Grove Clinics", 3] }],
    },
  ],
};
const edit: AvalonUiReady = {
  ...ready,
  title: "Open tasks",
  state: [
    { id: "picked", type: "text", maxLength: 80, initial: "" },
    { id: "name", type: "text", maxLength: 80, initial: "" },
  ],
  nodes: [
    { kind: "stack", id: "plan", children: ["list", "rename"] },
    { kind: "spaceView", id: "list", data: "tasks", layout: "table" },
    {
      kind: "form",
      id: "rename",
      fields: [{ bind: "name", label: "New title" }],
      submit: {
        label: "Rename",
        action: {
          kind: "spaceEdit",
          data: "tasks",
          selection: "$state.picked",
          fields: [{ field: "title", bind: "name" }],
        },
      },
    },
  ],
  data: [
    {
      _tag: "rows",
      id: "tasks",
      columns: ["title"],
      rows: [{ key: "t-1", rev: 7, editable: true, cells: ["Proof brochure"] }],
    },
  ],
};
const proposal: AvalonUiProposal = {
  opId: "op-1",
  payloadHash: "host-sealed",
  record: "Orbit Dental brochure",
  changes: [{ field: "title", before: "Proof brochure", after: "Check final proofs" }],
  payload: {
    v: 1,
    figureId: input.figureId,
    actionId: "rename",
    personId: "reader",
    messageId: input.messageId,
    chatId: input.chatId,
    clientRequestId: "request",
    key: "t-1",
    rev: 7,
    values: [{ field: "title", value: "Check final proofs" }],
  },
};
function setup(snapshot: AvalonUiSnapshot, reply = true) {
  const source = Atom.make<AvalonUiSnapshot | null | undefined>(snapshot);
  const permission = Atom.make(true);
  const starts = vi.fn();
  const live = Atom.make((get) => {
    starts();
    return get(source);
  });
  const subscribe = vi.spyOn(avalonClient, "uiSubscribe").mockReturnValue(live);
  vi.spyOn(avalonClient.uiPropose, "permissionAtom").mockReturnValue(permission);
  const propose = vi.spyOn(avalonClient.uiPropose, "run").mockReturnValue(Effect.succeed(proposal));
  const confirm = vi
    .spyOn(avalonClient.uiConfirm, "run")
    .mockReturnValue(Effect.succeed({ _tag: "done", opId: proposal.opId, key: "t-1", rev: 8 }));
  const cancel = vi.spyOn(avalonClient.uiCancel, "run").mockReturnValue(Effect.void);
  const send = vi.spyOn(avalonClient.send, "run");
  const draft = vi.fn();
  const block = (
    <AppAtomRegistryProvider>
      <div className="mx-auto max-w-3xl p-4">
        <AvalonUiBlock
          figure={snapshot._tag === "ready" ? { ...figure, title: snapshot.title } : figure}
          environmentId={environmentId}
          input={input}
          {...(reply ? { onReply: draft } : {})}
        />
      </div>
    </AppAtomRegistryProvider>
  );
  return {
    source,
    subscribe,
    starts,
    propose,
    confirm,
    cancel,
    send,
    draft,
    block,
    [Symbol.dispose]: () => vi.restoreAllMocks(),
  };
}
const shots = import.meta.env.VITE_AVALON_SHOTS as string | undefined;
it("calculates, filters, sorts and drafts without a post or another stream", async () => {
  using host = setup(ready);
  await using screen = await render(host.block);
  const width = window.innerWidth,
    height = window.innerHeight;
  await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(width, height) };
  for (const size of [390, 1100]) {
    await page.viewport(size, 820);
    await expect.element(page.getByText("Weekly capacity")).toBeVisible();
    expect(screen.container.scrollWidth).toBeLessThanOrEqual(size);
    if (shots)
      await page.screenshot({
        path: shots + "/capacity-" + size + ".png",
        element: screen.container,
      });
  }
  const range = page.getByRole("slider", { name: "Designers" });
  await expect.element(page.getByText("12", { exact: true })).toBeVisible();
  const streams = host.starts.mock.calls.length;
  await range.click();
  await userEvent.keyboard("{End}");
  await expect.element(page.getByText("30", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reviews" }).click();
  expect(screen.container.querySelector("tbody tr")?.textContent).toContain("Lumen");
  await page.getByRole("textbox", { name: "Filter by client" }).fill("orbit");
  await expect.element(page.getByText("Lumen Grove Clinics")).not.toBeInTheDocument();
  expect(screen.container.querySelectorAll("tbody tr")).toHaveLength(1);
  await page.getByLabelText("Designers on the team").fill("7");
  await expect.element(page.getByText("21", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Draft reply" }).click();
  expect(host.draft).toHaveBeenCalledWith("Designers on the team: 7");
  expect(host.starts).toHaveBeenCalledTimes(streams);
  for (const rpc of [host.propose, host.cancel, host.confirm, host.send])
    expect(rpc).not.toHaveBeenCalled();
});

it("keeps the sandboxed visual beside its native interactive figure in one message", async () => {
  using host = setup(ready);
  const relativeUrl = "/api/assets/visual-asset/delivery.html";
  const url = location.origin + relativeUrl;
  await commands.routeAnswers([
    {
      url,
      headers: {
        "content-type": "text/html",
        "content-security-policy": avalonVisualContentSecurityPolicy("outer"),
      },
      body: avalonVisualOuterDocument(false),
    },
    {
      url: url + "?frame=1",
      headers: {
        "content-type": "text/html",
        "content-security-policy": avalonVisualContentSecurityPolicy("page", []),
      },
      body: avalonVisualPageDocument("<h1>Studio delivery</h1>", []),
    },
  ]);
  const target = new PrimaryConnectionTarget({
    environmentId,
    label: "Studio",
    httpBaseUrl: location.origin,
    wsBaseUrl: "ws://localhost",
  });
  appAtomRegistry
    .ensureNode(environmentSession.preparedConnectionValueAtom(environmentId))
    .setInitialValue(
      Option.some({
        environmentId,
        label: "Studio",
        httpBaseUrl: location.origin,
        socketUrl: "ws://localhost",
        httpAuthorization: null,
        target,
      }),
    );
  const asset = assetEnvironment.createUrl({
    environmentId,
    input: {
      resource: {
        _tag: "attachment",
        attachmentId: "visual-asset",
        fileName: htmlRenderFileName("Studio delivery"),
        mimeType: "text/html",
        disposition: "inline",
      },
    },
  });
  appAtomRegistry
    .ensureNode(asset.initialValueTarget ?? asset)
    .setInitialValue(AsyncResult.success({ relativeUrl, expiresAt: Number.MAX_SAFE_INTEGER }));
  await using screen = await render(
    <AppAtomRegistryProvider>
      <AvalonMessagePage
        environmentId={environmentId}
        orgId={input.orgId}
        label="Studio plan"
        head={null}
        links={undefined}
        body={[
          "```avalon_visual Studio delivery",
          "f_1234567890",
          "```",
          "",
          "```avalon_ui Studio capacity",
          figure.figureId,
          "```",
        ].join("\n")}
        embeds={[
          { _tag: "visual", attachmentId: "visual-asset", title: "Studio delivery", height: 240 },
        ]}
        ui={[figure]}
        uiTarget={{ chatId: input.chatId, messageId: input.messageId }}
      />
    </AppAtomRegistryProvider>,
  );
  await expect.element(page.getByRole("slider")).toBeVisible();
  await vi.waitFor(() => expect(screen.container.querySelectorAll("iframe")).toHaveLength(1));
  const frame = screen.container.querySelector("iframe");
  expect(frame?.getAttribute("sandbox")).toBe("allow-scripts");
  expect(screen.container.querySelector("[data-avalon-ui] iframe")).toBeNull();
  expect(host.subscribe).toHaveBeenCalledWith({ environmentId, input });
  await commands.frameLoaded(url + "?frame=1");
  await page.getByRole("slider").click();
  expect(screen.container.querySelector("iframe")).toBe(frame);
});

it("reviews the host record, cancels, and confirms only the sealed change", async () => {
  using host = setup(edit);
  await using screen = await render(host.block);
  await page.getByRole("button", { name: "Select" }).click();
  await page.getByRole("textbox", { name: "New title" }).fill("Check final proofs");
  await page.getByRole("button", { name: "Rename" }).click();
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText("Orbit Dental brochure")).toBeVisible();
  await expect.element(dialog.getByText("Proof brochure")).toBeVisible();
  await expect.element(dialog.getByText("Check final proofs")).toBeVisible();
  expect(host.propose.mock.calls[0]?.[1].input).toMatchObject({
    ...input,
    actionId: "rename",
    selection: "t-1",
    revision: 7,
    values: proposal.payload.values,
  });
  expect(host.confirm).not.toHaveBeenCalled();
  if (shots) await page.screenshot({ path: shots + "/review.png" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(host.cancel.mock.calls[0]?.[1].input).toEqual({ ...input, opId: proposal.opId });
  expect(host.confirm).not.toHaveBeenCalled();
  await page.getByRole("button", { name: "Rename" }).click();
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect.element(page.getByText("Saved", { exact: true })).toBeVisible();
  expect(host.confirm.mock.calls[0]?.[1].input).toEqual({
    ...input,
    opId: proposal.opId,
    expectedPayloadHash: proposal.payloadHash,
    payload: proposal.payload,
  });
  expect(screen.container.querySelector("iframe")).toBeNull();
});

it("drops an open review and all rows when access goes away", async () => {
  using host = setup(edit);
  await using screen = await render(host.block);
  await page.getByRole("button", { name: "Select" }).click();
  await page.getByRole("textbox", { name: "New title" }).fill("Check final proofs");
  await page.getByRole("button", { name: "Rename" }).click();
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await act(() =>
    appAtomRegistry.set(host.source, { _tag: "unavailable", figureId: figure.figureId }),
  );
  await expect.element(page.getByText("Unavailable", { exact: true })).toBeVisible();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(document.body.textContent).not.toContain("Proof brochure");
  expect(screen.container.querySelector("button")).toBeNull();
  expect(host.confirm).not.toHaveBeenCalled();
});

it("reviews a creation in an empty register without a selection or reply handler", async () => {
  using host = setup(
    {
      ...edit,
      root: "create",
      title: "Commission a print",
      nodes: [
        {
          kind: "form",
          id: "create",
          fields: [{ bind: "name", label: "Print title" }],
          submit: {
            label: "Add print",
            action: {
              kind: "spaceCreate",
              data: "prints",
              fields: [{ field: "title", bind: "name" }],
            },
          },
        },
      ],
      data: [{ _tag: "rows", id: "prints", columns: ["title"], rows: [] }],
    },
    false,
  );
  const payload = {
    ...proposal.payload,
    actionId: "create",
    key: "new",
    rev: 0,
    values: [{ field: "title", value: "Blue evening" }],
  };
  host.propose.mockReturnValue(
    Effect.succeed({
      ...proposal,
      payload,
      record: "Create in Studio prints",
      changes: [{ field: "title", before: null, after: "Blue evening" }],
    }),
  );
  await using screen = await render(host.block);
  await page.getByRole("textbox", { name: "Print title" }).fill("Blue evening");
  await page.getByRole("button", { name: "Add print" }).click();
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText("Create in Studio prints")).toBeVisible();
  await expect.element(dialog.getByText("Blue evening")).toBeVisible();
  await expect.element(dialog.getByText("Before")).not.toBeInTheDocument();
  expect(host.propose.mock.calls[0]?.[1].input).toMatchObject({
    ...input,
    actionId: "create",
    selection: "new",
    revision: 0,
    values: payload.values,
  });
  expect(host.confirm).not.toHaveBeenCalled();
  if (shots) await page.screenshot({ path: shots + "/create.png" });
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect.element(screen.getByText("Saved")).toBeVisible();
  expect(host.confirm.mock.calls[0]?.[1].input).toEqual({
    ...input,
    opId: proposal.opId,
    expectedPayloadHash: proposal.payloadHash,
    payload,
  });
});

it("edits the selected revision of a custom register, not a task or the first row", async () => {
  using host = setup(
    {
      ...edit,
      nodes: [
        { kind: "stack", id: "plan", children: ["prints", "ship"] },
        { kind: "spaceView", id: "prints", data: "orders", layout: "table" },
        {
          kind: "actionButton",
          id: "ship",
          label: "Ship",
          action: {
            kind: "spaceEdit",
            data: "orders",
            selection: "$state.picked",
            fields: [{ field: "tracking", bind: "name" }],
          },
        },
      ],
      data: [
        {
          _tag: "rows",
          id: "orders",
          columns: ["title"],
          rows: [
            { key: "PR-1", rev: 2, cells: ["Draft"] },
            { key: "PR-8", rev: 9, editable: true, cells: ["Blue evening"] },
          ],
        },
      ],
    },
    false,
  );
  const payload = {
    ...proposal.payload,
    actionId: "ship",
    key: "PR-8",
    rev: 9,
    values: [{ field: "tracking", value: "" }],
  };
  host.propose.mockReturnValue(
    Effect.succeed({
      ...proposal,
      payload,
      record: "Studio prints: Blue evening",
      changes: [{ field: "tracking", before: "Pending", after: "" }],
    }),
  );
  await using screen = await render(host.block);
  const ship = screen.getByRole("button", { name: "Ship" });
  await expect.element(ship).toBeDisabled();
  await screen.getByRole("button", { name: "Select" }).click();
  await ship.click();
  await expect.element(page.getByText("Studio prints: Blue evening")).toBeVisible();
  expect(host.propose.mock.calls[0]?.[1].input).toMatchObject({
    selection: "PR-8",
    revision: 9,
    values: payload.values,
  });
  await page.getByRole("button", { name: "Confirm" }).click();
  expect(host.confirm.mock.calls[0]?.[1].input.payload).toEqual(payload);
});
