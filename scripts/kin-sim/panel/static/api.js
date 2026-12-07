// The control API, as functions. Every call resolves to parsed JSON or throws an Error whose
// message is the server's own `error` text.

const withPanelKey = (address, key) => {
  if (!key) return address;
  const url = new URL(address);
  url.searchParams.set("panel-key", key);
  return url.href;
};

export function createApi(base, key) {
  const call = async (method, path, body) => {
    let response;
    try {
      response = await fetch(withPanelKey(`${base}${path}`, key), {
        method,
        headers: body === undefined ? {} : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      const error = new Error(`Can't reach the simulator at ${base}`);
      error.unreachable = true;
      throw error;
    }
    const text = await response.text();
    let data = null;
    try {
      data = text === "" ? null : JSON.parse(text);
    } catch {
      data = null;
    }
    if (!response.ok)
      throw new Error(data?.error ?? `${method} ${path} answered ${response.status}`);
    return data;
  };

  const optional = (path, fallback) =>
    call("GET", path).catch((error) => {
      if (error.unreachable) throw error;
      return fallback;
    });

  return {
    base,
    state: () => call("GET", "/sim/state"),
    methods: () => call("GET", "/sim/methods"),
    scenarios: () => optional("/sim/scenarios", { scenarios: [], applied: [] }),
    catalogue: () => optional("/sim/catalogue", []),
    applyScenario: (id) => call("POST", "/sim/scenarios/apply", { id }),
    setRules: (rules) => call("PUT", "/sim/rules", rules),
    addRule: (rule) => call("POST", "/sim/rules", rule),
    removeRule: (id) => call("DELETE", `/sim/rules/${encodeURIComponent(id)}`),
    record: (action, path) =>
      call("POST", "/sim/tape/record", path ? { action, path } : { action }),
    loadTape: (path) => call("POST", "/sim/tape/load", { path }),
    unloadTape: () => call("POST", "/sim/tape/unload"),
    tape: () => optional("/sim/tape", { loaded: false }),
    playTape: (action, t) =>
      call("POST", "/sim/tape/play", t === undefined ? { action } : { action, t }),
    clock: (scale) => call("POST", "/sim/clock", { scale }),
    step: () => call("POST", "/sim/clock", { step: 1 }),
    drop: (conn) =>
      call("POST", "/sim/connection", conn ? { action: "drop", conn } : { action: "drop" }),
    offline: (ms) => call("POST", "/sim/connection", { action: "offline", ms }),
    online: () => call("POST", "/sim/connection", { action: "online" }),
    inject: (method, item, payloadContains) =>
      call(
        "POST",
        "/sim/inject",
        payloadContains === undefined ? { method, item } : { method, item, payloadContains },
      ),
  };
}

/** `GET /sim/events`, batched about ten times a second so 500 events a second stay cheap to draw. */
export function subscribeEvents(base, onBatch, onStatus, key) {
  let pending = [];
  let frame = 0;
  const flush = () => {
    frame = 0;
    const batch = pending;
    pending = [];
    onBatch(batch);
  };
  const source = new EventSource(withPanelKey(`${base}/sim/events`, key));
  source.onopen = () => onStatus("open");
  source.onerror = () =>
    onStatus(source.readyState === EventSource.CLOSED ? "closed" : "reconnecting");
  source.onmessage = (message) => {
    try {
      pending.push(JSON.parse(message.data));
    } catch {
      return;
    }
    if (frame === 0) frame = requestAnimationFrame(flush);
  };
  return () => {
    source.close();
    if (frame !== 0) cancelAnimationFrame(frame);
  };
}
