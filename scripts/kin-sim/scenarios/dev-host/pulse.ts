import type { SimScenario } from "../../types.ts";
import { as, at, button, css, defect, hang, replace, scenario, tap } from "./fixtures.ts";

const project = "P-1";
const open = {
  web: `/kin/:environmentId/:orgId/clients?project=${project}`,
  phone: `kin/:environmentId/:orgId/projects/${project}`,
};
const match = { scope: { project } };
const consequence = "The paper swatch check is three days past its due date.";
const fact = {
  sense: "task_late",
  family: "work",
  key: "task_late:W-1:studio-proof",
  subject: { kind: "record", key: "W-1", title: "Check the paper swatches" },
  scope: { projectKey: project },
  since: at,
  consequence,
  actor: { _tag: "owner" },
  sensitive: false,
  wake: "sweep",
  handled: null,
};
const pulseRead = (facts: ReadonlyArray<typeof fact>) => {
  const read = { asOf: at, total: facts.length, facts };
  const openRead = {
    asOf: at,
    counts: { needsYou: facts.length, waiting: 0, tasks: 0 },
    rows: facts.map((fact) => ({
      id: `fact:${fact.key}`,
      late: true,
      item: { _tag: "fact", fact },
    })),
  };
  return [
    replace("kin.pulse.read", read, match),
    replace("kin.pulse.subscribe", { _tag: "snapshot", read, hash: "studio-pulse-proof" }, match),
    replace("kin.open.read", openRead),
    replace("kin.open.subscribe", { _tag: "snapshot", read: openRead, hash: "studio-pulse-open" }),
  ];
};
const change = "kin.pulse.handle";
const pulseScenario = (
  name: string,
  title: string,
  covers: ReadonlyArray<string>,
  route: SimScenario["open"],
  options: NonNullable<Parameters<typeof scenario>[4]>,
) =>
  scenario(name, title, covers, route, {
    ...options,
    expectedRules: (options.rules ?? [])
      .filter((rule) => rule.match.method.endsWith(".subscribe") || rule.match.method === change)
      .map(({ id }) => id),
  });
const pulse = {
  urgent: pulseScenario("pulse-project", "A late task needs attention on its project", [], open, {
    rules: pulseRead([fact]),
    expect: "Check the paper swatches",
  }),
  pending: pulseScenario(
    "pulse-handle-pending",
    "The answered fact leaves while I've got it is pending",
    [],
    open,
    {
      rules: [
        ...pulseRead([
          fact,
          {
            ...fact,
            key: "task_late:W-2:studio-proof",
            subject: { ...fact.subject, key: "W-2", title: "Review the studio swatch index" },
          },
        ]),
        hang(change),
      ],
      steps: [
        tap(
          css(
            `li:has(button[aria-label^="Check the paper swatches,"]) button:text-is("I've got it")`,
          ),
        ),
      ],
      expect: css(
        'main:not(:has(button[aria-label^="Check the paper swatches,"])) :text-is("Review the studio swatch index")',
      ),
    },
  ),
  failed: pulseScenario(
    "pulse-handle-failed",
    "The project fact could not be marked handled",
    [],
    open,
    {
      rules: [...pulseRead([fact]), defect(change)],
      steps: [tap(button("I've got it"))],
      expect: "Couldn't save that. Check your connection to the server and try again.",
    },
  ),
  many: pulseScenario(
    "pulse-project-many",
    "The project has several urgent Pulse facts",
    [],
    open,
    {
      rules: pulseRead(
        Array.from({ length: 20 }, (_, index) => ({
          ...fact,
          key: `task_late:W-1:studio-proof-${index + 1}`,
          subject: { ...fact.subject, title: `Paper swatch check ${index + 1}` },
        })),
      ),
      expect: "Paper swatch check 1",
    },
  ),
};

export const pulseAs = (name: keyof typeof pulse, person: SimScenario["as"]) =>
  as(pulse[name], person);
