import type { SimScenario } from "../../types.ts";
import { as, button, css, fail, hang, replace, role, scenario, tap, type } from "./fixtures.ts";

const list = "kin.visuals.hosts.list";
const allow = "kin.visuals.hosts.allow";
const remove = "kin.visuals.hosts.remove";
const label = "Websites charts can load from";
const sample = "maps.example";
const openCharts = tap(label);
const open = { web: "/kin?settings=connections", phone: "kin/:environmentId/:orgId/connections" };
const hosts = (entries: ReadonlyArray<string>) =>
  replace(list, { orgId: "kin-default", hosts: entries });
const chart = (
  name: string,
  title: string,
  covers: string[],
  options: Parameters<typeof scenario>[4],
) => scenario(`charts-${name}`, title, covers, open, options);

export const charts = {
  empty: chart(
    "empty",
    "No websites are allowed to load in charts",
    ["web.chart-hosts.empty-hosts-null-hosts-length-0", "phone.visual-hosts.empty"],
    {
      rules: [hosts([])],
      steps: [openCharts],
      expect: "None added.",
    },
  ),
  one: chart(
    "one",
    "A single map website is allowed in charts",
    ["web.chart-hosts.empty-hosts-null-hosts-length-0.one"],
    {
      rules: [hosts([sample])],
      steps: [openCharts],
      expect: button(`Remove ${sample}`),
    },
  ),
  huge: chart(
    "huge",
    "A long chart-host list scrolls",
    ["web.chart-hosts.empty-hosts-null-hosts-length-0.huge", "phone.visual-hosts.many"],
    {
      rules: [
        hosts(
          Array.from(
            { length: 150 },
            (_, index) => `studio-chart-${index + 1}.paper-sample.office.example`,
          ),
        ),
      ],
      steps: [openCharts],
      expect: button("Remove studio-chart-1.paper-sample.office.example"),
    },
  ),
  addPending: chart(
    "add-pending",
    "Adding a chart website is pending",
    ["web.chart-hosts.pending-2"],
    {
      rules: [hosts([]), hang(allow)],
      steps: [openCharts, type(role("textbox", "Website to add"), sample), tap(button("Add"))],
      expect: css('button[type="submit"]:disabled'),
      webProof: {
        witness: [
          { target: css('button[type="submit"]:disabled') },
          { target: css(`input[aria-label="Website to add"][value="${sample}"]`) },
        ],
      },
    },
  ),
  removePending: chart(
    "remove-pending",
    "Removing an allowed website is pending",
    ["web.chart-hosts.pending"],
    {
      rules: [hosts([sample]), hang(remove)],
      steps: [openCharts, tap(button(`Remove ${sample}`))],
      expect: css(`button[aria-label="Remove ${sample}"]:disabled`),
    },
  ),
  failed: chart("failed", "The chart website could not be added", ["phone.visual-hosts.problem"], {
    rules: [
      hosts([]),
      fail(
        allow,
        "invalid_state",
        "Enter a host name such as tiles.example.com: no address, port or path.",
      ),
    ],
    steps: [openCharts, type(role("textbox", "Website to add"), sample), tap(button("Add"))],
    expect: "Enter a host name such as tiles.example.com: no address, port or path.",
  }),
} satisfies Record<string, SimScenario>;

export const chartAs = (name: keyof typeof charts, person: SimScenario["as"]) =>
  as(charts[name], person);
