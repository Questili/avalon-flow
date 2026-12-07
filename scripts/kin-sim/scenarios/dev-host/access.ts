import type { SimScenario } from "../../types.ts";
import { as, button, css, developerShortcut, hostRoute, older, scenario } from "./fixtures.ts";

const noHost = scenario(
  "connect-no-host",
  "No connected server runs Avalon Flow",
  [
    "web.connect-a-server-no-kin-host.empty-copy-title",
    "web.connect-a-server-no-kin-host.variant-full",
    "web.connect-a-server-no-kin-host.variant-full-2",
  ],
  { web: "/kin" },
  {
    rules: [older("kin.orgs.list")],
    expect: button("Connect a server"),
  },
);

const noDeveloper = scenario(
  "developer-switch-hidden",
  "A teammate cannot turn on Developer mode",
  ["web.avalon-flow-s-computer-developer-switch.variant-permitted"],
  { web: hostRoute },
  {
    webProof: { preparePage: developerShortcut },
    expect: css(
      'body:not(:has([aria-label="Developer mode"], [data-kin-developer-panel])) [role="dialog"]:has-text("Settings")',
    ),
  },
);

const componentCatalog = scenario(
  "component-catalog",
  "The developer build's UI component catalogue opens",
  ["phone.component-catalog.ready"],
  { phone: "dev/components" },
);

export const accessAs = (
  name: "noHost" | "noDeveloper" | "componentCatalog",
  person: SimScenario["as"],
) => as({ noHost, noDeveloper, componentCatalog }[name], person);
