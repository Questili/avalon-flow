import type { SimScenario } from "../../types.ts";
import { as, at, button, defect, hang, replace, scenario, tap } from "./fixtures.ts";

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
  return [
    replace("kin.pulse.read", read, match),
    replace("kin.pulse.subscribe", { _tag: "snapshot", read, hash: "studio-pulse-proof" }, match),
  ];
};
const change = "kin.pulse.handle";
const pulse = {
  urgent: scenario("pulse-project", "A late task needs attention on its project", [], open, {
    rules: pulseRead([fact]),
    expect: consequence,
  }),
  pending: scenario(
    "pulse-handle-pending",
    "The project fact waits for I've got it to save",
    [],
    open,
    {
      rules: [...pulseRead([fact]), hang(change)],
      steps: [tap(button("I've got it"))],
      expect: 'css=button:disabled:text-is("I\'ve got it")',
    },
  ),
  failed: scenario(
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
  many: scenario("pulse-project-many", "The project has several urgent Pulse facts", [], open, {
    rules: pulseRead(
      Array.from({ length: 20 }, (_, index) => ({
        ...fact,
        key: `task_late:W-1:studio-proof-${index + 1}`,
        subject: { ...fact.subject, title: `Paper swatch check ${index + 1}` },
      })),
    ),
    expect: "Paper swatch check 1",
  }),
};

export const pulseAs = (name: keyof typeof pulse, person: SimScenario["as"]) =>
  as(pulse[name], person);
