import { fixture, phoneOrg, rule, type Fixture, type Marker } from "../read-states.ts";

const list = "kin.tasksKeys.list";
const issue = "kin.tasksKeys.issue";
const show = { do: "tap", target: "role:button:Show" } as const;
const make = { do: "tap", target: "role:button:Make a key" } as const;
const create = { do: "tap", target: "role:button:Make key" } as const;
const problem = "This role can't make a coding agent key.";
const title = "Make a coding agent key";
const guide = "How to set it up";
const label = "Clinic desk fixture key";
const sample = {
  sessionId: "fixture-key-metadata-only",
  personId: "kin-default-owner",
  label,
  createdAt: "2026-12-06T09:00:00.000Z",
  expiresAt: "2027-01-05T09:00:00.000Z",
  lastUsedAt: null,
  canRevoke: true,
  reach: "tasks",
};

export function keys(
  state: "folded" | "loading" | "failed" | "listed" | "make" | "pending" | "refused" | "guide",
) {
  const signing = state === "pending" || state === "refused";
  const steps: NonNullable<Fixture["steps"]>[number][] = [];
  if (state === "folded" || state === "listed") {
    steps.push({
      do: "scroll",
      target: state === "folded" ? "Use Avalon Flow from your coding agent" : label,
    });
  } else {
    steps.push(show);
    if (state === "guide") steps.push({ do: "tap", target: guide });
    else if (state === "loading")
      steps.push({ do: "scroll", target: 'css:[role="status"][aria-busy="true"]' });
    else if (state === "failed")
      steps.push({ do: "scroll", target: "Couldn't load coding agent keys." });
    else steps.push(make);
  }
  if (signing)
    steps.push({ do: "type", target: "role:textbox:What is it for?", value: label }, create);
  const marks = {
    folded: { button: "Show" },
    loading: { status: "Loading…" },
    failed: { text: "Couldn't load coding agent keys.", retry: true },
    listed: { button: `Remove ${label}` },
    make: { text: title, inDialog: true },
    pending: { button: "Make key", disabled: true, inDialog: true },
    refused: { text: problem, inDialog: true },
    guide: { text: "Set up your coding agent", inDialog: true },
  } as const satisfies Record<typeof state, Marker>;
  return fixture({
    id: `work.coding-keys.${state}`,
    title: `Coding agent keys: ${state}`,
    as: "owner",
    open: {
      web: "tasks?settings=profile",
      phone: `${phoneOrg} (Settings → Profile → Coding agent keys)`,
    },
    steps,
    covers: {
      folded: ["web.coding-agent-keys.variant-folded"],
      loading: ["web.coding-agent-keys.loading-rows-null"],
      failed: ["web.coding-agent-keys.failed-asyncresult-isfailure-result"],
      listed: ["web.coding-agent-keys.variant-canremove-row-canremove"],
      make: [
        "web.coding-agent-keys.variant-making",
        "web.coding-agent-keys.dialog",
        "web.coding-agent-keys.loading-made-null",
        "web.coding-agent-keys.dialog-kin-tasks-keys-copy-maketitle",
      ],
      pending: [
        "web.coding-agent-keys.pending",
        "web.coding-agent-keys.pending-kin-tasks-keys-copy-create",
        "web.coding-agent-keys.pending-kin-tasks-keys-copy-create-2",
      ],
      refused: ["web.coding-agent-keys.banner-error"],
      guide: [
        "web.coding-agent-keys.variant-guiding-guide-undefined",
        "web.coding-agent-keys.dialog-kin-tasks-keys-copy-setuptitle",
      ],
    }[state],
    rules: [
      rule(
        list,
        state === "loading"
          ? { kind: "hang" }
          : state === "failed"
            ? { kind: "defect", message: "The fixture key list did not answer." }
            : { kind: "replace", value: { keys: state === "listed" ? [sample] : [] } },
      ),
      ...(signing
        ? [
            rule(
              issue,
              state === "pending"
                ? { kind: "hang" }
                : {
                    kind: "fail",
                    error: { _tag: "KinChatError", reason: "not_allowed", message: problem },
                  },
              { label },
            ),
          ]
        : []),
    ],
    marker: marks[state],
  });
}
