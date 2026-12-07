export const motionBrowser = `(() => {
  if (window !== top || globalThis.kinSimMotion) return;
  const epoch = performance.timeOrigin;
  const lifetime = new Set();
  const observations = { inputs: [], shifts: [], longTasks: [], scroll: [], geometry: [], animated: [] };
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
  const ids = new WeakMap();
  let nextId = 0;
  const tracked = new Map();
  for (const type of ["pointerdown", "pointerup", "pointercancel", "input", "wheel", "touchend", "touchcancel"]) {
    addEventListener(type, (event) => {
      const started = performance.now();
      const step = globalThis.kinSimMotion.step;
      if (!step || !event.isTrusted || !(event.target instanceof Element)) return;
      const target = event.target.closest("button, a, input, textarea, [role]") || event.target;
      const first = !observations.inputs.some(item => item.index === step.index);
      const at = epoch + event.timeStamp;
      const item = {
        ...step, at, observedAt: epoch + started, type, label: first ? label(target) : "",
        ...(type.startsWith("pointer") ? { pointerType: event.pointerType } : {}),
        ...(type.startsWith("pointer") || type === "wheel" ? { x: event.clientX, y: event.clientY } : {}),
        ...(type === "wheel" ? { dx: event.deltaX, dy: event.deltaY, deltaMode: event.deltaMode } : {}),
        ...(type === "pointerdown" ? { box: box(target) } : {}),
      };
      observations.inputs.push(item);
      if (first) {
        tracked.clear();
        const scroll = step.action === "scroll" ? scrollRoot(event.target, 0, 1) : null;
        globalThis.kinSimMotion.lastInput = step.index;
        const end = started + 2000;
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
          if (!scroll) {
            for (const animation of document.getAnimations()) {
              const element = animation.effect?.target;
              const timing = animation.effect?.getComputedTiming();
              if (lifetime.has(animation) || !(element instanceof Element) || timing?.endTime === Infinity ||
                  timing?.localTime == null || timing.localTime > timing.endTime + 100) continue;
              if (!ids.has(element)) ids.set(element, nextId++);
              const id = ids.get(element);
              if (!tracked.has(id) && tracked.size < 12)
                tracked.set(id, { element, label: element.getAttribute("data-slot") || label(element) });
            }
            for (const [id, { element, label }] of tracked) {
              if (!element.isConnected) continue;
              const style = getComputedStyle(element);
              observations.animated.push({
                index: step.index, id, at: epoch + time, label, box: box(element),
                opacity: Number(style.opacity), transform: style.transform,
              });
            }
          }
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      }
      item.probeMs = performance.now() - started;
    }, { capture: true, passive: true });
  }
  globalThis.kinSimMotion = {
    observations,
    arm() {
      lifetime.clear();
      for (const animation of document.getAnimations()) {
        if (animation.playState === "running") lifetime.add(animation);
      }
    },
  };
})();
`;
