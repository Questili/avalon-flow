// Pure helpers for the panel: no DOM, so Node tests import them as they are.

export const CLOCK_STOPS = [0, 0.1, 0.25, 0.5, 1, 2];

export const SYNTH_PROFILES = [
  { profile: "empty", label: "Empty" },
  { profile: "one", label: "One" },
  { profile: "typical", label: "Typical" },
  { profile: "many", label: "Many" },
  { profile: "huge", label: "Huge" },
  { profile: "long-text", label: "Long text" },
  { profile: "rtl", label: "Right-to-left" },
  { profile: "bidi", label: "Bidirectional text" },
  { profile: "cjk", label: "CJK text" },
  { profile: "zero-width", label: "Zero-width text" },
  { profile: "past-due", label: "Past due" },
  { profile: "far-future", label: "Far future" },
  { profile: "midnight", label: "Midnight" },
  { profile: "dst-gap", label: "DST gap" },
  { profile: "dst-fold", label: "DST fold" },
  { profile: "money-zero", label: "Zero amounts" },
  { profile: "money-negative", label: "Negative amounts" },
  { profile: "money-large", label: "Large amounts" },
  { profile: "all-optional-missing", label: "Missing optionals" },
  { profile: "emoji", label: "Emoji" },
  { profile: "all-optional-present", label: "All optionals" },
  { profile: "boundaries", label: "Boundaries" },
  { profile: "each-error", label: "Each error" },
];

export const SWITCH_RULES = {
  slow: { id: "switch:slow", match: { method: "*" }, action: { kind: "delay", ms: 3000 } },
  empty: {
    id: "switch:empty",
    match: { method: "*" },
    action: { kind: "synth", profile: "empty" },
  },
  huge: { id: "switch:huge", match: { method: "*" }, action: { kind: "synth", profile: "huge" } },
};

/** Subsequence match, preferring runs and segment starts; null when the query does not fit. */
export function fuzzy(query, text) {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (q === "") return { score: 0, marks: [] };
  const direct = t.indexOf(q);
  if (direct !== -1) {
    const marks = Array.from({ length: q.length }, (_, i) => direct + i);
    const boundary = direct === 0 || /[.\-_/]/.test(t[direct - 1] ?? "");
    return { score: 1000 - direct - t.length / 100 + (boundary ? 200 : 0), marks };
  }
  const marks = [];
  let score = 0;
  let from = 0;
  let previous = -2;
  for (const char of q) {
    const at = t.indexOf(char, from);
    if (at === -1) return null;
    const boundary = at === 0 || /[.\-_/]/.test(t[at - 1] ?? "") || text[at] !== t[at];
    score += (at === previous + 1 ? 8 : 0) + (boundary ? 6 : 0) - Math.min(at - from, 10) * 0.5;
    marks.push(at);
    previous = at;
    from = at + 1;
  }
  return { score: score - t.length / 100, marks };
}

export function globToRegExp(glob) {
  const body = glob
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}$`);
}

/** Methods ranked for the finder. A query with `*` also offers the glob itself first. */
export function rankMethods(methods, query, limit = 40) {
  const trimmed = query.trim();
  if (trimmed.includes("*")) {
    const pattern = globToRegExp(trimmed);
    const matching = methods.filter((one) => pattern.test(one.method));
    return [
      { method: trimmed, glob: true, count: matching.length, stream: false, errors: [], marks: [] },
      ...matching.slice(0, limit - 1).map((one) => ({ ...one, marks: [] })),
    ];
  }
  return methods
    .map((one) => ({ one, hit: fuzzy(trimmed, one.method) }))
    .filter((entry) => entry.hit !== null)
    .sort((a, b) => b.hit.score - a.hit.score || a.one.method.localeCompare(b.one.method))
    .slice(0, limit)
    .map((entry) => ({ ...entry.one, marks: entry.hit.marks }));
}

const seconds = (ms) => `${ms / 1000} s`;

/** The action chips offered for a picked method, grouped as the builder shows them. */
export function actionChips(method) {
  const chips = [
    { group: "Wait", label: "1 s", action: { kind: "delay", ms: 1000 } },
    { group: "Wait", label: "3 s", action: { kind: "delay", ms: 3000 } },
    { group: "Wait", label: "10 s", action: { kind: "delay", ms: 10000 } },
    { group: "Wait", label: "Never answer", action: { kind: "hang" } },
  ];
  for (const error of method.errors ?? []) {
    const example = method.errorExamples?.[error];
    if (example !== undefined)
      chips.push({ group: "Fail", label: error, action: { kind: "fail", error: example } });
  }
  chips.push({
    group: "Fail",
    label: "Undeclared defect",
    action: { kind: "defect", message: "Simulated defect from the panel" },
  });
  if (method.stream || method.glob) {
    chips.push(
      { group: "Stream", label: "Slow 0.5 s", action: { kind: "pace", itemMs: 500 } },
      { group: "Stream", label: "Slow 2 s", action: { kind: "pace", itemMs: 2000 } },
      { group: "Stream", label: "Cut after 1", action: { kind: "cut", afterItems: 1 } },
      { group: "Stream", label: "Cut after 5", action: { kind: "cut", afterItems: 5 } },
      { group: "Stream", label: "Drop after 1", action: { kind: "drop", afterItems: 1 } },
    );
  }
  for (const { profile, label } of SYNTH_PROFILES)
    chips.push({ group: "Synthetic", label, action: { kind: "synth", profile } });
  chips.push({ group: "Synthetic", label: "From tape", action: { kind: "tape" } });
  return chips;
}

export function describeAction(action) {
  switch (action.kind) {
    case "delay":
      return `wait ${seconds(action.ms)}${action.jitterMs ? ` ±${seconds(action.jitterMs)}` : ""}`;
    case "fail":
      return `fail ${action.error && typeof action.error === "object" && "_tag" in action.error ? action.error._tag : "error"}`;
    case "drop":
      return `drop socket after ${action.afterItems}`;
    case "defect":
      return "defect";
    case "hang":
      return "never answer";
    case "pace":
      return `slow ${seconds(action.itemMs)}/item`;
    case "cut":
      return `cut after ${action.afterItems}`;
    case "replace":
      return "replace answer";
    case "synth":
      return `synthetic ${SYNTH_PROFILES.find((one) => one.profile === action.profile)?.label.toLowerCase() ?? action.profile}`;
    case "tape":
      return "from tape";
    default:
      return String(action.kind);
  }
}

let ruleCounter = 0;
export function newRuleId(now = Date.now()) {
  ruleCounter += 1;
  return `p-${now.toString(36)}-${ruleCounter}`;
}

export function buildRule({ method, action, person, times, payloadContains, id }) {
  const match = { method };
  if (person) match.person = person;
  if (payloadContains !== undefined) match.payloadContains = payloadContains;
  const rule = { id: id ?? newRuleId(), match, action };
  if (times !== undefined && times !== null) rule.times = times;
  return rule;
}

/** The first catalogue state word: "failed:network" → "failed". */
export const stateKind = (state) => String(state).split(":")[0];

export function areaOf(scenario) {
  const dot = scenario.id.indexOf(".");
  return dot === -1 ? "other" : scenario.id.slice(0, dot);
}

export function scenarioKinds(scenario, byId) {
  const kinds = new Set();
  for (const id of scenario.covers) {
    const entry = byId.get(id);
    if (entry) kinds.add(stateKind(entry.state));
  }
  return [...kinds];
}

/** Scenarios filtered by text and state kind, grouped by area in a stable order. */
export function groupScenarios(scenarios, catalogue, query, kind) {
  const byId = new Map(catalogue.map((entry) => [entry.id, entry]));
  const groups = new Map();
  for (const scenario of scenarios) {
    const kinds = scenarioKinds(scenario, byId);
    if (kind && !kinds.includes(kind)) continue;
    if (query) {
      const haystack = `${scenario.title} ${scenario.id} ${scenario.as} ${scenario.covers.join(" ")}`;
      if (fuzzy(query, haystack) === null) continue;
    }
    const area = areaOf(scenario);
    if (!groups.has(area)) groups.set(area, []);
    groups.get(area).push({ ...scenario, kinds });
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([area, items]) => ({ area, items }));
}

export function allKinds(scenarios, catalogue) {
  const byId = new Map(catalogue.map((entry) => [entry.id, entry]));
  return [...new Set(scenarios.flatMap((scenario) => scenarioKinds(scenario, byId)))].sort();
}

/** Totals for the coverage line: every entry, those a scenario covers, those applied this session. */
export function coverage(catalogue, scenarios, applied) {
  const covered = new Set(scenarios.flatMap((scenario) => scenario.covers));
  for (const entry of catalogue) if (entry.scenario) covered.add(entry.id);
  const appliedSet = new Set(applied);
  const seen = new Set(
    scenarios.filter((scenario) => appliedSet.has(scenario.id)).flatMap((one) => one.covers),
  );
  const ids = new Set(catalogue.map((entry) => entry.id));
  const uncovered = catalogue.filter((entry) => !covered.has(entry.id));
  return {
    total: ids.size,
    covered: [...covered].filter((id) => ids.has(id)).length,
    seen: [...seen].filter((id) => ids.has(id)).length,
    uncovered,
  };
}

export function formatBytes(size) {
  if (size === undefined || size === null) return "";
  if (size < 1000) return `${size} B`;
  if (size < 1_000_000) return `${(size / 1000).toFixed(1)} kB`;
  return `${(size / 1_000_000).toFixed(1)} MB`;
}

export function formatClock(at) {
  const date = new Date(at);
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

export function formatSpan(ms) {
  const total = Math.max(0, Math.round(ms));
  const minutes = Math.floor(total / 60000);
  const secs = Math.floor((total % 60000) / 1000);
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(total % 1000).padStart(3, "0")}`;
}

export function formatScale(scale) {
  return scale === 0 ? "Paused" : `${scale}×`;
}

export function since(at, now = Date.now()) {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  return `${Math.floor(s / 3600)} h`;
}

export const EVENT_KINDS = [
  { kind: "request", label: "Requests", short: "req" },
  { kind: "exit", label: "Answers", short: "ans" },
  { kind: "item", label: "Items", short: "item" },
  { kind: "rule", label: "Rule hits", short: "rule" },
  { kind: "connection", label: "Connections", short: "conn" },
];

export function shortKind(kind) {
  return EVENT_KINDS.find((one) => one.kind === kind)?.short ?? kind;
}

/** Text filter over method, person, kind, rule and note; `-word` excludes. */
export function eventMatches(event, filter, hiddenKinds) {
  const kind = event.kind === "clock" || event.kind === "tape" ? "connection" : event.kind;
  if (hiddenKinds.has(kind)) return false;
  const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack =
    `${event.method ?? ""} ${event.person ?? ""} ${event.kind} ${event.rule ?? ""} ${event.note ?? ""} ${event.conn ?? ""}`.toLowerCase();
  return words.every((word) =>
    word.startsWith("-") && word.length > 1
      ? !haystack.includes(word.slice(1))
      : haystack.includes(word),
  );
}

/** A rule pre-filled from a traffic line: its method, its person, and its request payload. */
export function ruleDraftFromEvent(event, requestPayload) {
  return {
    method: event.method ?? "",
    person: event.person ?? "",
    payloadContains:
      requestPayload && typeof requestPayload === "object" && !Array.isArray(requestPayload)
        ? requestPayload
        : undefined,
  };
}

/** Where the control API lives: `?control=`, the page's own origin, or the last one used. */
export function controlAddress(location, stored) {
  const params = new URLSearchParams(location.search);
  const given = params.get("control");
  if (given) return given.replace(/\/+$/, "");
  if (location.protocol === "http:" || location.protocol === "https:") return location.origin;
  return stored ? stored.replace(/\/+$/, "") : "http://127.0.0.1:4870";
}

export function nearestStop(scale) {
  let best = 0;
  CLOCK_STOPS.forEach((stop, index) => {
    if (Math.abs(stop - scale) < Math.abs(CLOCK_STOPS[best] - scale)) best = index;
  });
  return best;
}
