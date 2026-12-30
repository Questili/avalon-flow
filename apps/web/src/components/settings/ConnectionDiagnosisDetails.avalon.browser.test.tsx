import "~/index.css";

import type { ConnectionDiagnosis } from "@t3tools/client-runtime/connection";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ConnectionDiagnosisPanel } from "./ConnectionDiagnosisDetails";
import { EnvironmentRow } from "./EnvironmentRow";

const HOST = "Ambermill Studio render workstation upstairs";
const ERROR = "Relay answered with status 503 Service Unavailable while opening the session";
const RETRY = "2026-12-07T10:15:30.000Z";

const diagnosis: ConnectionDiagnosis = {
  headline: `${HOST}'s tunnel is offline`,
  hops: [
    { hop: "device", label: "This device", result: "ok" },
    { hop: "relay", label: "T3 Connect", result: "ok" },
    { hop: "tunnel", label: "Tunnel", result: "failed" },
    { hop: "server", label: "Host", result: "unchecked" },
  ],
  steps: ["Check that the host is awake and online."],
  facts: [
    ["Cause", "tunnel_offline"],
    ["HTTP status", "503"],
    ["Next retry", RETRY],
    ["Error", ERROR],
  ],
  moreInfoUrl: null,
  retryAttempt: null,
};

/** The characters that start a new line inside `element`'s text. */
function lineStarts(element: Element) {
  const text = element.firstChild;
  if (!(text instanceof Text)) throw new Error("expected plain text");
  const range = document.createRange();
  const starts: number[] = [];
  let top: number | null = null;
  for (let index = 0; index < text.length; index += 1) {
    range.setStart(text, index);
    range.setEnd(text, index + 1);
    const rect = range.getClientRects()[0];
    if (!rect || rect.width === 0) continue;
    if (top !== null && rect.top > top + 2) starts.push(index);
    top = rect.top;
  }
  return starts;
}

it("at phone width, a failed connection's details break only between words and keep the host name whole", async () => {
  await page.viewport(390, 844);
  await using screen = await render(
    <div className="px-4 py-4">
      <div className="rounded-2xl border">
        <EnvironmentRow
          kind="server"
          label={HOST}
          subtitle="T3 Connect"
          detail={
            <ConnectionDiagnosisPanel
              hostLabel={HOST}
              diagnosis={diagnosis}
              onRetry={() => {}}
              reloadsToRetry={false}
              onAddRoute={null}
            />
          }
        />
      </div>
    </div>,
  );

  const name = screen.getByText(HOST, { exact: true }).element() as HTMLElement;
  expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth);
  expect(getComputedStyle(name).textOverflow).not.toBe("ellipsis");

  for (const value of [ERROR, RETRY]) {
    const element = screen.getByText(value, { exact: true }).element();
    for (const start of lineStarts(element)) {
      expect(value[start - 1], `"${value}" broke before "${value.slice(start)}"`).toBe(" ");
    }
    expect(element.getBoundingClientRect().right).toBeLessThanOrEqual(390);
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
});
