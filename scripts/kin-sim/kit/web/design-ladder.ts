// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- isolated Chromium capture command.
import * as FS from "node:fs/promises";
import * as Path from "node:path";
import { parseArgs } from "node:util";
import { hostAudit, requireFreeDisk } from "../../capture/host-audit.ts";
import { ensureOutsideProtected } from "../../capture/manifest.ts";
import { personFor, readHost } from "../../capture/host.ts";
import * as Web from "../../../kin-verify/web.ts";
import { textSizeLadder } from "./design.ts";
import { measure } from "./measure.ts";

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { instance: { type: "string" }, out: { type: "string" }, expect: { type: "string" } },
  });
  const route = positionals[0];
  if (
    !route ||
    positionals.length !== 1 ||
    !values.instance ||
    !values.out ||
    !values.expect ||
    !/^[a-z][a-z0-9-]*$/.test(route)
  )
    throw new Error(
      "design-ladder.ts <seeded page alias> --instance <name> --out <new directory> --expect <exact visible text>",
    );
  const out = await ensureOutsideProtected(values.out);
  await requireFreeDisk(10);
  const audit = await hostAudit();
  const host = await readHost(values.instance, process.env, true);
  const person = personFor("owner");
  process.env.KIN_VERIFY_HEADLESS = "1";
  const session = await Web.openWeb(host.instance, person, await host.signIn(person));
  const { page } = session;
  try {
    const width = 390;
    await page.setViewportSize({ width, height: 844 });
    const emulation = await page.context().newCDPSession(page);
    await emulation.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await page.addInitScript(
      ({ origin }) => {
        if (location.origin === origin)
          localStorage.setItem("t3code:theme-appearance-mode", "light");
      },
      { origin: new URL(session.web).origin },
    );
    await Web.open(session, route);
    await page
      .getByText(values.expect, { exact: true })
      .filter({ visible: true })
      .first()
      .waitFor({ timeout: 30000 });
    const poses: Record<string, string> = {};
    for (const step of textSizeLadder.web) {
      await page.evaluate(async (scale) => {
        document.documentElement.style.setProperty("font-size", scale, "important");
        await document.fonts.ready;
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      }, step + "%");
      const shot = await page.screenshot({ scale: "css", caret: "hide" });
      await audit(shot);
      const directory = "web-size-" + step;
      const kit = await measure(page, Path.join(out, directory), { shot });
      if (!kit.coarsePointer) throw new Error("Narrow ladder is not running with a coarse pointer");
      poses[step] = directory;
    }
    await FS.writeFile(
      Path.join(out, "ladder-plan.json"),
      JSON.stringify(
        {
          ladders: [{ id: route, surface: "web", poses }],
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
  } finally {
    await page.close();
  }
}
