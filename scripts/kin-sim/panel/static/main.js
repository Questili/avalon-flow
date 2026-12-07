import { createApi, subscribeEvents } from "./api.js";
import { h, marked } from "./dom.js";
import {
  CLOCK_STOPS,
  SWITCH_RULES,
  actionChips,
  allKinds,
  buildRule,
  controlAddress,
  coverage,
  describeAction,
  formatScale,
  groupScenarios,
  nearestStop,
  rankMethods,
  ruleDraftFromEvent,
  since,
} from "./logic.js";
import { createTimeline } from "./tape.js";
import { createTraffic } from "./traffic.js";

const $ = (id) => document.getElementById(id);
const UNTIL_I_SAY = 24 * 60 * 60 * 1000;
const STORE = "kin-sim-panel";
const saved = JSON.parse(localStorage.getItem(STORE) ?? "{}");
const remember = (patch) => {
  Object.assign(saved, patch);
  localStorage.setItem(STORE, JSON.stringify(saved));
};

const fileControl = document.querySelector('meta[name="sim-control"]')?.content;
const fileKey = document.querySelector('meta[name="sim-file-key"]')?.content;
let api = createApi(fileControl ?? controlAddress(location, saved.control ?? null), fileKey);
let state = null;
let methods = [];
let scenarios = [];
let applied = [];
let catalogue = [];
let reachable = null;
let stopEvents = null;
let draft = null;
let selectedMethod = -1;
let scenarioKind = "";
const people = new Set();

/* Feedback */

let toastSeq = 0;
function toast(message, isError = false) {
  const element = $("toast");
  element.textContent = message;
  element.classList.toggle("error", isError);
  element.classList.add("show");
  const seq = ++toastSeq;
  AbortSignal.timeout(isError ? 5000 : 1800).addEventListener(
    "abort",
    () => {
      if (seq === toastSeq) element.classList.remove("show");
    },
    { once: true },
  );
}

async function act(promise, message) {
  try {
    const next = await promise;
    if (next && typeof next === "object" && "rules" in next) setState(next);
    if (message) toast(message);
    return next;
  } catch (error) {
    if (error.unreachable) setReachable(false);
    else toast(error.message, true);
    return undefined;
  }
}

/* Tabs */

function showTab(name) {
  for (const tab of document.querySelectorAll("[role=tab]"))
    tab.setAttribute("aria-selected", String(tab.dataset.tab === name));
  for (const pane of document.querySelectorAll(".pane"))
    pane.classList.toggle("active", pane.dataset.pane === name);
  remember({ tab: name });
  traffic.resize();
  timeline.redraw();
}
for (const tab of document.querySelectorAll("[role=tab]"))
  tab.addEventListener("click", () => showTab(tab.dataset.tab));
const wide = () => matchMedia("(min-width: 1100px)").matches;

/* Status */

function renderStatus() {
  const mode = $("mode");
  if (reachable === false) {
    mode.dataset.mode = "unreachable";
    mode.textContent = "Not connected";
  } else if (state === null) {
    mode.dataset.mode = "connecting";
    mode.textContent = "Connecting";
  } else {
    const offline = state.offlineUntil != null;
    mode.dataset.mode = offline ? "offline" : state.mode;
    mode.textContent = offline ? "Offline" : state.mode[0].toUpperCase() + state.mode.slice(1);
  }
  $("instance").textContent = state?.instance ?? api.base.replace(/^https?:\/\//, "");
  $("instance").title = `Instance ${state?.instance ?? "unknown"} at ${api.base}`;
  const facts = $("facts");
  if (state === null) {
    facts.replaceChildren();
  } else {
    const ruleCount = state.rules.length;
    const parts = [
      h("span", null, "Clock ", h("b", null, formatScale(state.clock.scale))),
      h("span", null, h("b", null, state.connections.length), " connected"),
      h("span", null, h("b", null, ruleCount), ruleCount === 1 ? " rule" : " rules"),
    ];
    if (state.tape.recording) parts.push(h("span", { class: "k-exit failed" }, "Recording"));
    facts.replaceChildren(...parts);
  }
  $("clear-rules").disabled = !state || state.rules.length === 0;
  $("clear-rules").hidden = reachable === false;
  renderBanner();
}

let eventsStatus = "open";
function renderBanner() {
  const banner = $("banner");
  const parts = [];
  if (state?.offlineUntil != null) {
    const left = state.offlineUntil - Date.now();
    parts.push(
      h(
        "span",
        { class: "grow" },
        left > UNTIL_I_SAY / 2
          ? "Offline until you bring it back. Clients can't connect."
          : `Offline for ${Math.max(0, Math.ceil(left / 1000))} s more. Clients can't connect.`,
      ),
      h(
        "button",
        { type: "button", onclick: () => act(api.online(), "Back online") },
        "Back online ",
        h("kbd", null, "0"),
      ),
    );
  } else if (reachable && eventsStatus !== "open") {
    parts.push(
      h("span", { class: "grow" }, "Live traffic stopped. Reconnecting to the event stream…"),
    );
  }
  banner.hidden = parts.length === 0;
  banner.replaceChildren(...parts);
}

$("clear-rules").addEventListener("click", () => act(api.setRules([]), "All rules cleared"));

/* Whole-app switches */

const hasRule = (id) => state?.rules.some((rule) => rule.id === id) ?? false;

function toggleSwitchRule(name) {
  const rule = SWITCH_RULES[name];
  const others = (state?.rules ?? []).filter((one) => one.id !== rule.id);
  if (hasRule(rule.id))
    return act(api.setRules(others), `${SWITCHES.find((s) => s.rule === name).label} off`);
  const kept = others.filter((one) =>
    name === "empty"
      ? one.id !== SWITCH_RULES.huge.id
      : name === "huge"
        ? one.id !== SWITCH_RULES.empty.id
        : true,
  );
  return act(api.setRules([rule, ...kept]), `${SWITCHES.find((s) => s.rule === name).label} on`);
}

const SWITCHES = [
  { key: "1", label: "Offline 5 s", run: () => act(api.offline(5000), "Offline for 5 s") },
  { key: "2", label: "Offline 30 s", run: () => act(api.offline(30000), "Offline for 30 s") },
  {
    key: "3",
    label: "Offline until I say",
    pressed: () => state?.offlineUntil != null,
    run: () =>
      state?.offlineUntil != null
        ? act(api.online(), "Back online")
        : act(api.offline(UNTIL_I_SAY), "Offline until you press 0"),
  },
  { key: "4", label: "Drop connections", run: () => act(api.drop(), "Dropped every connection") },
  {
    key: "5",
    label: "Everything slow",
    rule: "slow",
    pressed: () => hasRule(SWITCH_RULES.slow.id),
    run: () => toggleSwitchRule("slow"),
  },
  {
    key: "6",
    label: "Slow motion",
    pressed: () => state?.clock.scale === 0.1,
    run: () => act(api.clock(state?.clock.scale === 0.1 ? 1 : 0.1)),
  },
  {
    key: "7",
    label: "Everything empty",
    rule: "empty",
    pressed: () => hasRule(SWITCH_RULES.empty.id),
    run: () => toggleSwitchRule("empty"),
  },
  {
    key: "8",
    label: "Everything huge",
    rule: "huge",
    pressed: () => hasRule(SWITCH_RULES.huge.id),
    run: () => toggleSwitchRule("huge"),
  },
];

const switchButtons = SWITCHES.map((one) => {
  const button = h(
    "button",
    { type: "button", ...(one.pressed ? { "aria-pressed": "false" } : {}), onclick: one.run },
    h("span", null, one.label),
    h("kbd", null, one.key),
  );
  $("switches").append(button);
  return button;
});

function renderSwitches() {
  SWITCHES.forEach((one, index) => {
    if (one.pressed) switchButtons[index].setAttribute("aria-pressed", String(one.pressed()));
    switchButtons[index].disabled = state === null;
  });
}

/* Clock */

const clockInput = $("clock");
clockInput.max = String(CLOCK_STOPS.length - 1);
$("clock-stops").append(...CLOCK_STOPS.map((_, index) => h("option", { value: index })));
$("stop-labels").append(
  ...CLOCK_STOPS.map((stop, index) =>
    h("span", { style: `--at:${index / (CLOCK_STOPS.length - 1)}` }, `${stop}×`),
  ),
);
clockInput.addEventListener("input", () => {
  $("clock-out").textContent = formatScale(CLOCK_STOPS[Number(clockInput.value)]);
});
clockInput.addEventListener("change", () => act(api.clock(CLOCK_STOPS[Number(clockInput.value)])));
$("step").addEventListener("click", () => act(api.step(), "Stepped one item"));

function renderClock() {
  if (state === null) return;
  if (document.activeElement !== clockInput)
    clockInput.value = String(nearestStop(state.clock.scale));
  $("clock-out").textContent = formatScale(state.clock.scale);
  $("step").disabled = state.clock.scale !== 0;
}

/* Rule builder */

const methodInput = $("method");
const methodList = $("method-list");
let ranked = [];

function renderMethodList() {
  const query = methodInput.value;
  if (query.trim() === "" || (draft && draft.method === query)) {
    methodList.hidden = true;
    methodInput.setAttribute("aria-expanded", "false");
    return;
  }
  ranked = rankMethods(methods, query);
  selectedMethod = ranked.length > 0 ? 0 : -1;
  methodList.replaceChildren(
    ...(ranked.length === 0
      ? [h("li", { class: "tag" }, "No method matches. Use * for a glob, like kin.chat.*")]
      : ranked.map((one, index) =>
          h(
            "li",
            {
              role: "option",
              id: `m-${index}`,
              "aria-selected": String(index === selectedMethod),
              onmousedown: (event) => {
                event.preventDefault();
                pickMethod(one);
              },
            },
            h(
              "span",
              { class: "name", title: one.method },
              ...(one.glob ? [one.method] : marked(one.method, one.marks)),
            ),
            one.glob
              ? h("span", { class: "tag" }, `${one.count} methods`)
              : h(
                  "span",
                  { class: "tag" },
                  [
                    one.stream ? "stream" : "",
                    one.errors.length ? `${one.errors.length} errors` : "",
                  ]
                    .filter(Boolean)
                    .join(" · "),
                ),
          ),
        )),
  );
  methodList.hidden = false;
  methodInput.setAttribute("aria-expanded", "true");
  methodInput.setAttribute(
    "aria-activedescendant",
    selectedMethod >= 0 ? `m-${selectedMethod}` : "",
  );
}

function moveMethod(by) {
  if (ranked.length === 0) return;
  selectedMethod = (selectedMethod + by + ranked.length) % ranked.length;
  for (const [index, li] of [...methodList.children].entries())
    li.setAttribute("aria-selected", String(index === selectedMethod));
  methodList.children[selectedMethod]?.scrollIntoView({ block: "nearest" });
  methodInput.setAttribute("aria-activedescendant", `m-${selectedMethod}`);
}

function pickMethod(one, extra = {}) {
  draft = {
    method: one.method,
    info: one,
    person: extra.person ?? draft?.person ?? "",
    times: draft?.times ?? null,
    payloadContains: extra.payloadContains,
    usePayload: false,
  };
  methodInput.value = one.method;
  methodList.hidden = true;
  methodInput.setAttribute("aria-expanded", "false");
  renderBuilder();
  $("builder").querySelector(".chips button")?.focus();
}

methodInput.addEventListener("input", () => {
  if (draft && methodInput.value !== draft.method) {
    draft = null;
    renderBuilder();
  }
  renderMethodList();
});
methodInput.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown") {
    event.preventDefault();
    moveMethod(1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    moveMethod(-1);
  } else if (event.key === "Enter" && !methodList.hidden && ranked[selectedMethod]) {
    event.preventDefault();
    pickMethod(ranked[selectedMethod]);
  }
});
methodInput.addEventListener("blur", () => {
  methodList.hidden = true;
  methodInput.setAttribute("aria-expanded", "false");
});

const personOptions = () =>
  [
    ...new Set([...people, ...(state?.connections ?? []).map((one) => one.person).filter(Boolean)]),
  ].sort();

function renderBuilder() {
  const builder = $("builder");
  if (draft === null) {
    builder.hidden = true;
    builder.replaceChildren();
    return;
  }
  const info = draft.info ??
    methods.find((one) => one.method === draft.method) ?? {
      method: draft.method,
      stream: false,
      errors: [],
    };
  const groups = new Map();
  for (const chip of actionChips(info)) {
    if (!groups.has(chip.group)) groups.set(chip.group, []);
    groups.get(chip.group).push(chip);
  }
  const person = h(
    "select",
    { id: "rule-person", onchange: (event) => (draft.person = event.target.value) },
    h("option", { value: "" }, "Anyone"),
    ...personOptions().map((name) =>
      h("option", { value: name, selected: name === draft.person }, name),
    ),
  );
  const times = h(
    "select",
    {
      id: "rule-times",
      onchange: (event) =>
        (draft.times = event.target.value === "" ? null : Number(event.target.value)),
    },
    ...[
      ["", "Every time"],
      ["1", "Once"],
      ["3", "3 times"],
    ].map(([value, label]) =>
      h("option", { value, selected: String(draft.times ?? "") === value }, label),
    ),
  );
  builder.replaceChildren(
    h(
      "div",
      { class: "picked" },
      h("span", { class: "name" }, draft.method),
      h(
        "span",
        { class: "tag" },
        info.glob ? `${info.count} methods` : info.stream ? "stream" : "call",
      ),
    ),
    h(
      "div",
      { class: "options" },
      h("label", null, "Who", person),
      h("label", null, "How often", times),
      draft.payloadContains === undefined
        ? null
        : h(
            "label",
            { title: JSON.stringify(draft.payloadContains) },
            h("input", {
              type: "checkbox",
              checked: draft.usePayload,
              onchange: (event) => (draft.usePayload = event.target.checked),
            }),
            "Only this payload",
          ),
    ),
    ...[...groups.entries()].map(([group, chips]) =>
      h(
        "div",
        { class: "chip-group" },
        h("span", null, group),
        h(
          "div",
          { class: "chips" },
          ...chips.map((chip) =>
            h(
              "button",
              {
                type: "button",
                class:
                  chip.action.kind === "fail" && chip.label !== "Undeclared defect"
                    ? "error"
                    : undefined,
                title: chip.label,
                onclick: () => addRule(chip.action),
              },
              chip.label,
            ),
          ),
        ),
      ),
    ),
  );
  builder.hidden = false;
}

function addRule(action) {
  const rule = buildRule({
    method: draft.method,
    action,
    person: draft.person || undefined,
    times: draft.times,
    payloadContains: draft.usePayload ? draft.payloadContains : undefined,
  });
  return act(api.addRule(rule), `Added: ${draft.method} · ${describeAction(action)}`);
}

/* Active rules */

function renderRules() {
  const list = $("rules");
  const rules = state?.rules ?? [];
  $("rule-count").textContent = rules.length ? String(rules.length) : "";
  if (rules.length === 0) {
    list.replaceChildren(
      h(
        "li",
        { class: "empty", style: "border:0;background:none;padding:0" },
        "No rules. Every call reaches the real host.",
      ),
    );
    return;
  }
  const local = traffic.hitsByRule();
  list.replaceChildren(
    ...rules.map((rule) => {
      const hits = rule.hits ?? local.get(rule.id) ?? 0;
      const kind = rule.action.kind;
      return h(
        "li",
        { title: JSON.stringify(rule) },
        h(
          "span",
          { class: "what" },
          h(
            "span",
            { class: "name" },
            SWITCHES.find((one) => one.rule && SWITCH_RULES[one.rule].id === rule.id)?.label ??
              rule.match.method,
          ),
          h(
            "span",
            {
              class: `act${kind === "fail" || kind === "defect" || kind === "hang" ? " fail" : ""}`,
            },
            describeAction(rule.action),
          ),
          rule.match.person ? h("span", { class: "tag" }, `for ${rule.match.person}`) : null,
          rule.match.payloadContains !== undefined
            ? h("span", { class: "tag" }, "this payload")
            : null,
          rule.times !== undefined ? h("span", { class: "tag" }, `${rule.times}×`) : null,
          h("span", { class: "hits" }, hits === 1 ? "1 hit" : `${hits} hits`),
        ),
        h(
          "button",
          {
            type: "button",
            "aria-label": `Remove rule ${rule.id}`,
            onclick: () => act(api.removeRule(rule.id)),
          },
          "Remove",
        ),
      );
    }),
  );
}

/* Connections */

function renderConnections() {
  const list = $("connections");
  const connections = state?.connections ?? [];
  if (connections.length === 0) {
    list.replaceChildren(
      h("li", { class: "empty" }, "Nobody is connected. Sign in to the app as a seeded person."),
    );
    return;
  }
  list.replaceChildren(
    ...connections.map((one) =>
      h(
        "li",
        null,
        h("span", { class: "who" }, one.person ?? "Signing in…"),
        h(
          "span",
          { class: "tag" },
          [one.surface, `for ${since(one.since)}`].filter(Boolean).join(" · "),
        ),
        h(
          "button",
          {
            type: "button",
            class: "quiet",
            onclick: () => act(api.drop(one.conn), `Dropped ${one.person ?? one.conn}`),
          },
          "Drop",
        ),
      ),
    ),
  );
}

/* Keys */

const KEYS = [
  ["/", "Find a method to add a rule"],
  ["s", "Find a scenario"],
  ["f", "Filter traffic"],
  ["esc", "Clear the field, close the payload"],
  ["1–8", "Whole-app switches, in order"],
  ["0", "Back online"],
  ["p", "Pause or resume the clock"],
  [".", "Step one item while paused"],
  ["x", "Clear all rules"],
];
$("keys").append(
  ...KEYS.flatMap(([key, what]) => [h("dt", null, h("kbd", null, key)), h("dd", null, what)]),
);

/* Scenarios and coverage */

const scenarioSearch = $("scenario-search");
scenarioSearch.addEventListener("input", renderScenarios);
scenarioSearch.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  const first = $("scenario-list").querySelector(".scenario");
  first?.click();
});

function renderKinds() {
  const kinds = allKinds(scenarios, catalogue);
  $("scenario-kinds").replaceChildren(
    ...["", ...kinds].map((kind) =>
      h(
        "button",
        {
          type: "button",
          "aria-pressed": String(scenarioKind === kind),
          onclick: () => {
            scenarioKind = scenarioKind === kind ? "" : kind;
            renderKinds();
            renderScenarios();
          },
        },
        kind || "All",
      ),
    ),
  );
}

function renderScenarios() {
  const list = $("scenario-list");
  if (scenarios.length === 0) {
    list.replaceChildren(
      h(
        "p",
        { class: "empty" },
        "No scenarios yet. They live in scripts/kin-sim/scenarios/<area>/.",
      ),
    );
    return;
  }
  const groups = groupScenarios(scenarios, catalogue, scenarioSearch.value, scenarioKind);
  if (groups.length === 0) {
    list.replaceChildren(
      h("p", { class: "empty" }, "No scenario matches. Clear the search or pick All."),
    );
    return;
  }
  const appliedSet = new Set(applied);
  list.replaceChildren(
    ...groups.flatMap(({ area, items }) => [
      h("h4", null, `${area} · ${items.length}`),
      ...items.map((scenario) =>
        h(
          "button",
          {
            type: "button",
            class: `scenario${appliedSet.has(scenario.id) ? " applied" : ""}`,
            title: `Apply ${scenario.id}`,
            onclick: () => applyScenario(scenario),
          },
          h("span", { class: "title" }, scenario.title),
          h("span", { class: "as" }, `as ${scenario.as}`),
          h("span", { class: "covers" }, `${scenario.id} → ${scenario.covers.join(", ")}`),
        ),
      ),
    ]),
  );
}

async function applyScenario(scenario) {
  const result = await act(api.applyScenario(scenario.id), `Applied: ${scenario.title}`);
  if (result === undefined) return;
  await loadScenarios();
}

function renderCoverage() {
  const block = $("coverage");
  if (catalogue.length === 0) {
    block.replaceChildren(
      h("h3", null, "Coverage"),
      h("p", { class: "empty" }, "No catalogue loaded, so coverage can't be counted."),
    );
    return;
  }
  const numbers = coverage(catalogue, scenarios, applied);
  const pct = (n) => `${Math.round((n / numbers.total) * 100)}%`;
  block.replaceChildren(
    h("h3", null, "Coverage"),
    h(
      "div",
      { class: "numbers" },
      h("span", null, h("b", null, numbers.total), " states"),
      h("span", null, h("b", null, numbers.covered), ` have a scenario (${pct(numbers.covered)})`),
      h("span", null, h("b", null, numbers.seen), " seen this session"),
    ),
    h(
      "div",
      {
        class: "bar",
        role: "img",
        "aria-label": `${numbers.seen} seen, ${numbers.covered} covered of ${numbers.total}`,
      },
      h("span", { style: `width:${(numbers.seen / numbers.total) * 100}%` }),
      h("span", { style: `width:${((numbers.covered - numbers.seen) / numbers.total) * 100}%` }),
    ),
    numbers.uncovered.length === 0
      ? null
      : h(
          "details",
          {
            ontoggle: (event) => {
              const details = event.currentTarget;
              if (details.open && !details.querySelector("ul"))
                details.append(
                  h(
                    "ul",
                    null,
                    ...numbers.uncovered.map((entry) => h("li", { title: entry.cause }, entry.id)),
                  ),
                );
            },
          },
          h("summary", null, `${numbers.uncovered.length} states have no scenario`),
        ),
  );
}

async function loadScenarios() {
  const [scenarioResult, catalogueResult] = await Promise.all([api.scenarios(), api.catalogue()]);
  scenarios = scenarioResult.scenarios ?? [];
  applied = scenarioResult.applied ?? [];
  catalogue = catalogueResult ?? [];
  renderKinds();
  renderScenarios();
  renderCoverage();
}

/* Traffic */

const traffic = createTraffic({ onPick: showDetail });
$("traffic-clear").addEventListener("click", () => {
  traffic.clear();
  $("detail").hidden = true;
});

function showDetail(event, request) {
  const detail = $("detail");
  const payload =
    event.payload === undefined
      ? "No payload on this line."
      : JSON.stringify(event.payload, null, 2);
  const canRule =
    event.method !== undefined &&
    (event.kind === "request" ||
      event.kind === "exit" ||
      event.kind === "item" ||
      event.kind === "rule");
  const canInject = methods.some((method) => method.stream && method.method === event.method);
  const injection = canInject
    ? h("textarea", {
        rows: 4,
        "aria-label": "Stream item JSON",
        placeholder: "Stream item JSON",
        value: event.kind === "item" ? payload : "",
      })
    : null;
  const injectForm =
    injection === null
      ? null
      : h(
          "form",
          {
            onsubmit: async (submit) => {
              submit.preventDefault();
              try {
                const item = JSON.parse(injection.value);
                const result = await act(api.inject(event.method, item, request?.payload));
                if (result) toast(`Injected into ${result.injected} matching streams`);
              } catch {
                toast("Enter a valid JSON item before injecting", true);
              }
            },
          },
          injection,
          h("button", { type: "submit" }, "Inject item"),
        );
  detail.replaceChildren(
    h(
      "header",
      null,
      h("span", { class: "name" }, `${event.kind} ${event.method ?? event.note ?? ""}`),
      canRule
        ? h(
            "button",
            {
              type: "button",
              class: "primary",
              onclick: () => {
                const seed = ruleDraftFromEvent(event, (request ?? event).payload);
                const info = methods.find((one) => one.method === seed.method) ?? {
                  method: seed.method,
                  stream: false,
                  errors: [],
                };
                if (!wide()) showTab("control");
                pickMethod(
                  { ...info, marks: [] },
                  { person: seed.person, payloadContains: seed.payloadContains },
                );
              },
            },
            "Make a rule from this",
          )
        : null,
      h(
        "button",
        {
          type: "button",
          onclick: () =>
            navigator.clipboard?.writeText(payload).then(() => toast("Payload copied")),
        },
        "Copy",
      ),
      h(
        "button",
        {
          type: "button",
          class: "quiet",
          "aria-label": "Close payload",
          onclick: () => (detail.hidden = true),
        },
        "Close",
      ),
    ),
    injectForm,
    h(
      "pre",
      null,
      payload.length > 200_000
        ? `${payload.slice(0, 200_000)}\n… ${payload.length - 200_000} more characters`
        : payload,
    ),
  );
  detail.hidden = false;
}

/* Tape */

const timeline = createTimeline({ onSeek: (t) => act(api.playTape("seek", t)) });
$("record-path").value = saved.recordPath ?? "";
$("load-path").value = saved.loadPath ?? "";
let tapeLoadedPath = null;

$("record").addEventListener("click", () => {
  if (state?.tape.recording) return act(api.record("stop"), "Recording saved");
  const path = $("record-path").value.trim();
  remember({ recordPath: path });
  return act(api.record("start", path || undefined), "Recording");
});
$("load").addEventListener("click", async () => {
  const path = $("load-path").value.trim();
  if (path === "") {
    toast("Type the path of a tape to load", true);
    $("load-path").focus();
    return;
  }
  remember({ loadPath: path });
  const result = await act(api.loadTape(path), `Loaded ${path}`);
  if (result !== undefined) await refreshTape();
});
$("load-path").addEventListener("keydown", (event) => {
  if (event.key === "Enter") $("load").click();
});
$("unload").addEventListener("click", async () => {
  await act(api.unloadTape(), "Tape unloaded");
  await refreshTape();
});
$("play").addEventListener("click", () =>
  act(api.playTape(state?.tape.playing ? "pause" : "play")),
);
$("tape-step").addEventListener("click", () => act(api.playTape("step")));

async function refreshTape() {
  const tape = await api.tape().catch(() => ({ loaded: false }));
  tapeLoadedPath = tape.loaded ? tape.path : null;
  $("timeline-wrap").hidden = !tape.loaded;
  $("timeline-empty").hidden = tape.loaded;
  timeline.set(tape.loaded ? (tape.entries ?? []) : [], tape.at ?? 0);
  renderTape();
}

function renderTape() {
  const tape = state?.tape ?? { loaded: false, recording: false };
  const record = $("record");
  record.textContent = tape.recording ? "Stop and save" : "Record";
  record.classList.toggle("recording", Boolean(tape.recording));
  $("unload").disabled = !tape.loaded;
  $("play").disabled = !tape.loaded;
  $("tape-step").disabled = !tape.loaded;
  $("play").textContent = tape.playing ? "Pause" : "Play";
  if (tape.loaded && tape.path !== tapeLoadedPath) refreshTape();
  if (!tape.loaded && tapeLoadedPath !== null) refreshTape();
  if (tape.loaded && typeof tape.at === "number") timeline.setAt(tape.at);
  $("tape-meta").textContent = tape.loaded
    ? (tape.path ?? "")
    : tape.recording
      ? `recording to ${tape.path ?? "a new tape"}`
      : "no tape loaded";
  $("tape-time").textContent = tape.loaded ? timeline.label() : "";
}

/* State */

function setState(next) {
  state = next;
  for (const one of next.connections) if (one.person) people.add(one.person);
  renderStatus();
  renderSwitches();
  renderClock();
  renderRules();
  renderConnections();
  renderTape();
  if (draft) {
    const select = $("rule-person");
    if (select && select.options.length - 1 !== personOptions().length) renderBuilder();
  }
}

function setReachable(next) {
  if (reachable === next) return;
  reachable = next;
  $("main").hidden = !next;
  document.querySelector(".tabs").hidden = !next;
  $("unreachable").hidden = next;
  if (!next) {
    $("unreachable-address").textContent = api.base;
    $("address").value = api.base;
    stopEvents?.();
    stopEvents = null;
    state = null;
  }
  renderStatus();
}

let retryAt = 0;
async function connect() {
  try {
    const [nextState, nextMethods] = await Promise.all([api.state(), api.methods()]);
    methods = nextMethods;
    setReachable(true);
    setState(nextState);
    remember({ control: api.base });
    await loadScenarios();
    await refreshTape();
    stopEvents = subscribeEvents(
      api.base,
      (batch) => {
        for (const event of batch) if (event.person) people.add(event.person);
        traffic.push(batch);
      },
      (status) => {
        eventsStatus = status;
        renderBanner();
      },
      api.base === fileControl ? fileKey : undefined,
    );
  } catch {
    setReachable(false);
    retryAt = Date.now() + 3000;
  }
}

$("address-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const value = $("address").value.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//.test(value)) {
    toast("The address starts with http://", true);
    return;
  }
  api = createApi(value);
  remember({ control: value });
  reachable = null;
  connect();
});

void (async () => {
  for (let tick = 0; tick < 86_400; tick++) {
    await new Promise((resolve) =>
      AbortSignal.timeout(1000).addEventListener("abort", resolve, { once: true }),
    );
    if (reachable === false) {
      const left = Math.ceil((retryAt - Date.now()) / 1000);
      $("retry-in").textContent = left > 0 ? `Trying again in ${left} s.` : "Trying now…";
      if (left <= 0) {
        retryAt = Date.now() + 3000;
        await connect();
      }
      continue;
    }
    if (reachable !== true) continue;
    try {
      setState(await api.state());
    } catch (error) {
      if (error.unreachable) {
        setReachable(false);
        retryAt = Date.now() + 3000;
      }
    }
  }
})();

/* Keyboard */

const typing = (target) =>
  target instanceof HTMLInputElement ||
  target instanceof HTMLTextAreaElement ||
  target instanceof HTMLSelectElement;

document.addEventListener("keydown", (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === "Escape") {
    if (typing(event.target) && event.target.value) {
      event.target.value = "";
      event.target.dispatchEvent(new Event("input"));
    } else if (!$("detail").hidden) $("detail").hidden = true;
    else if (draft) {
      draft = null;
      methodInput.value = "";
      renderBuilder();
    } else if (typing(event.target)) event.target.blur();
    return;
  }
  if (typing(event.target) || reachable !== true) return;
  const focusIn = (tab, element) => {
    event.preventDefault();
    if (!wide()) showTab(tab);
    element.focus();
    element.select?.();
  };
  if (event.key === "/") return focusIn("control", methodInput);
  if (event.key === "s") return focusIn("scenarios", scenarioSearch);
  if (event.key === "f") {
    event.preventDefault();
    if (!wide()) showTab("traffic");
    return traffic.focusFilter();
  }
  if (event.key === "x") return act(api.setRules([]), "All rules cleared");
  if (event.key === "0") return act(api.online(), "Back online");
  if (event.key === "p") return act(api.clock(state?.clock.scale === 0 ? 1 : 0));
  if (event.key === ".") return act(api.step(), "Stepped one item");
  const index = Number(event.key) - 1;
  if (Number.isInteger(index) && SWITCHES[index]) {
    event.preventDefault();
    SWITCHES[index].run();
  }
});

addEventListener("resize", () => {
  traffic.resize();
  timeline.redraw();
});

showTab(saved.tab ?? "control");
renderStatus();
renderRules();
renderConnections();
renderTape();
connect();
