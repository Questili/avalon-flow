export const motionBrowser = `(() => {
  if (window !== top || globalThis.kinSimMotion) return;
  const epoch = performance.timeOrigin;
  const observations = { inputs: [], shifts: [], longTasks: [], scroll: [], geometry: [] };
  const observe = (type, destination) => {
    if (!PerformanceObserver.supportedEntryTypes.includes(type)) return;
    new PerformanceObserver((list) => {
      for (const item of list.getEntries()) {
        destination.push({
          at: epoch + item.startTime,
          duration: item.duration,
          ...(type === "layout-shift"
            ? { value: item.value, hadRecentInput: item.hadRecentInput }
            : {}),
        });
      }
    }).observe({ type, buffered: true });
  };
  observe("layout-shift", observations.shifts);
  observe("longtask", observations.longTasks);
  const box = (target) => {
    const r = target.getBoundingClientRect();
    return [r.x, r.y, r.width, r.height];
  };
  const label = (target) => (target.getAttribute("aria-label") || target.innerText ||
    target.getAttribute("placeholder") || target.tagName).trim().replace(/\\s+/g, " ").slice(0, 100);
  const scrollRoot = (target, dx, dy) => {
    for (let el = target; el instanceof HTMLElement; el = el.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(el);
      if ((dy && el.scrollHeight > el.clientHeight && /auto|scroll/.test(overflowY)) ||
          (dx && el.scrollWidth > el.clientWidth && /auto|scroll/.test(overflowX))) return el;
    }
    return document.scrollingElement;
  };
  for (const type of ["pointerdown", "pointerup", "pointercancel", "input", "wheel"]) {
    addEventListener(type, (event) => {
      const started = performance.now();
      const step = globalThis.kinSimMotion.step;
      if (!step || !event.isTrusted || !(event.target instanceof Element)) return;
      const target = event.target.closest("button, a, input, textarea, [role]") || event.target;
      const at = epoch + event.timeStamp;
      const item = {
        ...step, at, observedAt: epoch + started, type, label: label(target),
        ...(type.startsWith("pointer") || type === "wheel" ? { x: event.clientX, y: event.clientY } : {}),
        ...(type === "wheel" ? { dx: event.deltaX, dy: event.deltaY, deltaMode: event.deltaMode } : {}),
        ...(type === "pointerdown" ? { box: box(target) } : {}),
      };
      observations.inputs.push(item);
      if (type === "wheel" || type === "pointerdown") {
        const scroll = type === "wheel" ? scrollRoot(event.target, event.deltaX, event.deltaY) : null;
        globalThis.kinSimMotion.lastInput = step.index;
        const end = started + 1500;
        const rtl = scroll && getComputedStyle(scroll).direction === "rtl";
        const scrollPosition = (time) => {
          if (!scroll?.isConnected) return;
          const maxX = scroll.scrollWidth - scroll.clientWidth;
          observations.scroll.push({
            index: step.index, at: epoch + time, x: scroll.scrollLeft, y: scroll.scrollTop,
            minX: rtl ? -maxX : 0, maxX: rtl ? 0 : maxX,
            maxY: scroll.scrollHeight - scroll.clientHeight,
          });
        };
        scrollPosition(started);
        const sample = (time) => {
          if (time > end || globalThis.kinSimMotion.lastInput !== step.index) return;
          scrollPosition(time);
          if (!scroll) observations.geometry.push({
            index: step.index, at: epoch + time, box: target.isConnected ? box(target) : null,
          });
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      }
      item.probeMs = performance.now() - started;
    }, { capture: true, passive: true });
  }
  globalThis.kinSimMotion = { observations };
})();
`;
