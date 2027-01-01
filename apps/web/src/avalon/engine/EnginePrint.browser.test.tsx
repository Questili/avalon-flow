import { AvalonChatId, AvalonOrgId, AvalonWidgetId } from "@t3tools/contracts/avalonChat";
import type { AvalonEnginePrintResult } from "@t3tools/contracts/avalonEnginePrints";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { Dialog, DialogPopup } from "../../components/ui/dialog";
import { EnginePrintBody } from "./EnginePrint";

/** A one-page PDF that says this. */
const pdfSaying = (text: string) => {
  const stream = `BT /F1 24 Tf 40 100 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let source = "%PDF-1.4\n";
  const at = objects.map((object, index) => {
    const offset = source.length;
    source += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  return `${source}xref\n0 6\n0000000000 65535 f \n${at.join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${source.length}\n%%EOF`;
};

/** A host whose record says `says`, answering once `wait` lets it. */
const makeHost = () => {
  const host = {
    says: "Balance 1000",
    prints: 0,
    wait: Promise.resolve(),
    isShut: false,
    print: async () => {
      host.prints += 1;
      await host.wait;
      if (host.isShut)
        return {
          ok: false as const,
          problem: "You can't open this.",
          changed: false,
          retry: false,
        };
      const source = pdfSaying(host.says);
      const value: AvalonEnginePrintResult = {
        name: "INV-001.pdf",
        title: "Invoice",
        mimeType: "application/pdf",
        bytes: source.length,
        pages: 1,
        sha256: host.says,
        pdfBase64: btoa(source),
        mail: { to: "old@alpha.example", subject: "Invoice", body: "", canSend: true },
      };
      return { ok: true as const, value };
    },
  };
  return host;
};

const downloadUrl = () =>
  page.getByRole("link", { name: "Download" }).query()?.getAttribute("href") ?? null;
/** What Download saves, or null while it can't be pressed. */
const saves = async () => {
  const url = downloadUrl();
  return url === null ? null : /\((.*)\) Tj/.exec(await (await fetch(url)).text())?.[1];
};

describe("EnginePrintBody", () => {
  it("follows the record, and never saves what it said before", async () => {
    const host = makeHost();
    const body = (readAt: number, online = true) => (
      <Dialog open>
        <DialogPopup>
          <EnginePrintBody
            target={{ environmentId: "env" as EnvironmentId, orgId: AvalonOrgId.make("org") }}
            option={{ id: "invoice", label: "Invoice" }}
            online={online}
            readAt={readAt}
            print={host.print}
            mail={async () => ({
              ok: true,
              value: {
                chatId: AvalonChatId.make("chat"),
                widgetId: AvalonWidgetId.make("widget"),
                fileName: "INV-001.pdf",
                service: "Gmail",
                from: null,
              },
            })}
            onMailed={() => undefined}
            onClose={() => undefined}
          />
        </DialogPopup>
      </Dialog>
    );
    await using screen = await render(body(1));
    await expect.element(page.getByText("Balance 1000")).toBeVisible();
    await expect.poll(saves).toBe("Balance 1000");

    // Somebody records a payment while it is open.
    let answer = () => undefined as void;
    host.wait = new Promise((resolve) => (answer = resolve));
    host.says = "Balance 600";
    await screen.rerender(body(2));
    await expect.element(page.getByText("Preparing PDF…")).toBeVisible();
    await expect.element(page.getByText("Balance 1000")).toBeVisible();
    expect(await saves()).toBeNull();
    answer();
    await expect.element(page.getByText("Balance 600")).toBeVisible();
    await expect.poll(saves).toBe("Balance 600");

    // Read again with nothing changed, the page on screen doesn't start over.
    const before = downloadUrl();
    const { prints } = host;
    await screen.rerender(body(3));
    await expect.poll(() => host.prints).toBe(prints + 1);
    await expect.poll(downloadUrl).toBe(before);

    await screen.rerender(body(3, false));
    await expect.element(page.getByText(/This is how it was at/)).toBeVisible();
    await expect.element(page.getByText("Balance 600")).toBeVisible();
    expect(await saves()).toBeNull();
    await expect.element(page.getByRole("button", { name: "Email" })).toBeDisabled();
    host.says = "Balance 200";
    await screen.rerender(body(3));
    await expect.element(page.getByText("Balance 200")).toBeVisible();
    await expect.poll(saves).toBe("Balance 200");

    // Once they may not open it, going offline doesn't bring it back.
    host.isShut = true;
    await screen.rerender(body(4));
    await expect.element(page.getByText("You can't open this.")).toBeVisible();
    await screen.rerender(body(4, false));
    await expect.element(page.getByText(/^You're offline/)).toBeVisible();
    expect(page.getByText("Balance 200").elements()).toHaveLength(0);
  });
});
