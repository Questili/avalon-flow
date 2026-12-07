// The live traffic log: a ring of recent events drawn as a virtual list, so only the rows on
// screen exist in the page however fast events arrive.
import { EVENT_KINDS, eventMatches, formatBytes, formatClock, shortKind } from "./logic.js";
import { h } from "./dom.js";

const KEEP = 5000;
const ROW = 22;

export function createTraffic({ onPick }) {
  const log = document.getElementById("log");
  const spacer = document.getElementById("log-spacer");
  const rows = document.getElementById("log-rows");
  const empty = document.getElementById("log-empty");
  const meta = document.getElementById("traffic-meta");
  const filterInput = document.getElementById("traffic-filter");
  const followButton = document.getElementById("follow");
  const kindBar = document.getElementById("traffic-kinds");

  let events = [];
  let shown = [];
  let total = 0;
  let dropped = 0;
  let follow = true;
  let picked = null;
  const hidden = new Set();
  const requests = new Map();
  const ruleHits = new Map();
  const arrivals = [];

  for (const { kind, label } of EVENT_KINDS) {
    const button = h(
      "button",
      { type: "button", "aria-pressed": "true", dataset: { kind } },
      label,
    );
    button.addEventListener("click", () => {
      if (hidden.has(kind)) hidden.delete(kind);
      else hidden.add(kind);
      button.setAttribute("aria-pressed", String(!hidden.has(kind)));
      refilter();
    });
    kindBar.append(button);
  }

  const setFollow = (next) => {
    follow = next;
    followButton.setAttribute("aria-pressed", String(follow));
    followButton.textContent = follow ? "Following" : "Paused";
    if (follow) log.scrollTop = log.scrollHeight;
  };

  followButton.addEventListener("click", () => setFollow(!follow));
  filterInput.addEventListener("input", () => refilter());
  log.addEventListener("scroll", () => {
    const atBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - ROW * 2;
    if (follow && !atBottom && log.dataset.programmatic !== "1") setFollow(false);
    log.dataset.programmatic = "";
    draw();
  });
  log.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const index = picked === null ? shown.length - 1 : shown.indexOf(picked);
    const next =
      shown[Math.max(0, Math.min(shown.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))];
    if (next) pick(next, true);
  });

  function refilter() {
    const filter = filterInput.value;
    shown = events.filter((event) => eventMatches(event, filter, hidden));
    layout();
  }

  function layout() {
    spacer.style.height = `${shown.length * ROW}px`;
    empty.hidden = events.length > 0;
    if (events.length > 0 && shown.length === 0) {
      empty.hidden = false;
      empty.textContent = "No traffic matches this filter.";
    } else if (events.length === 0) {
      empty.textContent =
        "Waiting for traffic. Open the app beside this panel and it shows up here.";
    }
    if (follow) {
      log.dataset.programmatic = "1";
      log.scrollTop = log.scrollHeight;
    }
    draw();
  }

  function draw() {
    const first = Math.max(0, Math.floor(log.scrollTop / ROW) - 5);
    const count = Math.ceil(log.clientHeight / ROW) + 10;
    const slice = shown.slice(first, first + count);
    rows.style.transform = `translateY(${first * ROW}px)`;
    rows.replaceChildren(...slice.map(row));
  }

  function row(event) {
    const failed = event.kind === "exit" && event.ok === false;
    const label =
      event.kind === "rule"
        ? `${event.rule ?? ""} ${event.note ?? ""} ${event.method ?? ""}`.trim()
        : event.kind === "connection" || event.kind === "clock" || event.kind === "tape"
          ? `${event.note ?? ""} ${event.conn ?? ""}`.trim()
          : (event.method ?? "");
    const line = h(
      "div",
      { class: `line${event === picked ? " picked-line" : ""}`, title: label },
      h("span", { class: "t" }, formatClock(event.at)),
      h(
        "span",
        { class: `k-${event.kind}${failed ? " failed" : ""}` },
        failed ? "fail" : shortKind(event.kind),
      ),
      h("span", { class: "p" }, event.person?.split(" ")[0] ?? ""),
      h("span", { class: "m" }, label),
      h("span", { class: "n" }, event.ms === undefined ? "" : `${event.ms} ms`),
      h("span", { class: "n s" }, formatBytes(event.size)),
    );
    line.addEventListener("click", () => pick(event, false));
    return line;
  }

  function pick(event, scroll) {
    picked = event;
    if (scroll) {
      const index = shown.indexOf(event);
      const top = index * ROW;
      if (top < log.scrollTop) log.scrollTop = top;
      else if (top + ROW > log.scrollTop + log.clientHeight)
        log.scrollTop = top + ROW - log.clientHeight;
      setFollow(false);
    }
    draw();
    const request = event.id === undefined ? undefined : requests.get(`${event.conn}:${event.id}`);
    onPick(event, request);
  }

  function rate() {
    const now = performance.now();
    while (arrivals.length > 0 && arrivals[0].at < now - 1000) arrivals.shift();
    return arrivals.reduce((sum, one) => sum + one.n, 0);
  }

  function updateMeta() {
    const parts = [`${total.toLocaleString()} events`, `${rate()} a second`];
    if (dropped > 0) parts.push(`oldest ${dropped.toLocaleString()} not kept`);
    if (shown.length !== events.length) parts.push(`${shown.length.toLocaleString()} shown`);
    meta.textContent = parts.join(" · ");
  }

  let lastMeta = 0;
  const tickMeta = (now) => {
    if (now - lastMeta >= 500) {
      lastMeta = now;
      updateMeta();
    }
    requestAnimationFrame(tickMeta);
  };
  requestAnimationFrame(tickMeta);

  return {
    push(batch) {
      if (batch.length === 0) return;
      total += batch.length;
      arrivals.push({ at: performance.now(), n: batch.length });
      for (const event of batch) {
        if (event.kind === "request" && event.id !== undefined)
          requests.set(`${event.conn}:${event.id}`, event);
        if (event.kind === "rule" && event.rule)
          ruleHits.set(event.rule, (ruleHits.get(event.rule) ?? 0) + 1);
      }
      events = events.concat(batch);
      if (events.length > KEEP) {
        const cut = events.length - KEEP;
        for (const gone of events.slice(0, cut))
          if (gone.kind === "request") requests.delete(`${gone.conn}:${gone.id}`);
        dropped += cut;
        events = events.slice(cut);
      }
      const filter = filterInput.value;
      if (events.length === KEEP)
        shown = events.filter((event) => eventMatches(event, filter, hidden));
      else shown = shown.concat(batch.filter((event) => eventMatches(event, filter, hidden)));
      if (follow || events.length === KEEP) layout();
      else {
        spacer.style.height = `${shown.length * ROW}px`;
        empty.hidden = true;
      }
    },
    clear() {
      events = [];
      shown = [];
      requests.clear();
      picked = null;
      layout();
      updateMeta();
    },
    hitsByRule: () => ruleHits,
    focusFilter() {
      filterInput.focus();
      filterInput.select();
    },
    setFollow,
    resize: draw,
  };
}
