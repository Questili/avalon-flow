// oxlint-disable effecttsgo/global-console -- writes the CLI result and usage to the terminal.
import * as NodeUtil from "node:util";
import { SIZES } from "../../../kin-lookbook/manifest.ts";
import { instanceOf, mintPairing, readState } from "../../../kin-verify/instance.ts";
import * as Web from "../../../kin-verify/web.ts";
import { measure } from "./measure.ts";

const usage =
  "node scripts/kin-sim/kit/web/cli.ts <url> --width 390|1440 --theme light|dark --out <dir> [--instance kitweb] [--expect <visible text>]";

export async function runWebKitCli(args: ReadonlyArray<string>) {
  const { values, positionals } = NodeUtil.parseArgs({
    args: [...args],
    options: {
      width: { type: "string" },
      theme: { type: "string" },
      out: { type: "string" },
      instance: { type: "string", default: "kitweb" },
      expect: { type: "string" },
      help: { type: "boolean" },
    },
    allowPositionals: true,
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  const size = SIZES.find((s) => String(s.width) === values.width);
  if (
    positionals.length !== 1 ||
    size === undefined ||
    values.out === undefined ||
    (values.theme !== "light" && values.theme !== "dark")
  )
    throw new Error(usage);
  const instance = instanceOf(values.instance);
  const state = readState(instance);
  if (state?.web === undefined)
    throw new Error(
      "Start an isolated instance with node scripts/kin-verify.ts up --instance " + instance.name,
    );
  const url = new URL(positionals[0]!);
  if (
    url.origin !== new URL(state.web).origin ||
    url.username ||
    url.password ||
    !/^\/kin(?:\/|$)/.test(url.pathname) ||
    /^\/kin\/(?:invite|login|signin)(?:\/|$)/.test(url.pathname)
  )
    throw new Error("Use a signed-in Kin route on the selected isolated verify-kin web address");
  process.env.KIN_VERIFY_HEADLESS = "1";
  const session = await Web.openWeb(instance, "owner", {
    pairingUrl: () => state.web + "/pair#token=" + mintPairing(instance, "kin-sim web kit").token,
    inviteSecret: async () => {
      throw new Error("The web kit signs in as the seeded owner");
    },
  });
  const { page } = session;
  await page.setViewportSize({ width: size.width, height: size.height });
  await page.emulateMedia({ colorScheme: values.theme, reducedMotion: "reduce" });
  await page.addInitScript(
    ({ origin, theme }) => {
      if (location.origin === origin) localStorage.setItem("t3code:theme-appearance-mode", theme);
    },
    { origin: url.origin, theme: values.theme },
  );
  const touch = await page.context().newCDPSession(page);
  await touch.send("Emulation.setTouchEmulationEnabled", { enabled: size.width === 390 });
  await Web.open(session, url.href);
  if (values.expect !== undefined) {
    await page
      .getByText(values.expect, { exact: true })
      .filter({ visible: true })
      .first()
      .waitFor({ timeout: 30_000 });
  }
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      [...document.images]
        .filter((img) => img.loading !== "lazy")
        .map((img) => img.decode().catch(() => undefined)),
    );
  });
  const kit = await measure(page, values.out);
  console.log(
    url.pathname +
      " · " +
      size.width +
      "×" +
      size.height +
      " · " +
      values.theme +
      " · " +
      kit.findings.length +
      " findings · " +
      kit.focus.order.length +
      " focus stops · " +
      values.out,
  );
}

if (import.meta.main) {
  try {
    await runWebKitCli(process.argv.slice(2));
    process.exit(0);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
