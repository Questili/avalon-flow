// @effect-diagnostics nodeBuiltinImport:off - a dev entry that reads its own environment.
// The kin-verify rig's server: the normal CLI, with fake vendors in front of Kin's connections.
// The shipped server never loads this file, so nothing in a release can turn the fakes on.
//   KIN_VERIFY_FAKE_MAIL=google:a@x.example,microsoft:b@x.example   fake mail accounts
//   KIN_VERIFY_FAKE_TOOLS=1                                          the fake tool vendor
import { installKinDevFakes } from "../src/kin/connections/DevFakes.ts";
import { kinDevFakes } from "../src/kin/connections/DevFakeVendors.ts";

installKinDevFakes(
  kinDevFakes({
    mail: process.env.KIN_VERIFY_FAKE_MAIL,
    tools: process.env.KIN_VERIFY_FAKE_TOOLS === "1",
  }),
);

// As `src/bin.ts`: a closed output pipe drops the line instead of crashing the process.
process.stdout.on("error", () => {});
process.stderr.on("error", () => {});
const { runCliCommand } = await import("../src/binMain.ts");
await runCliCommand();
