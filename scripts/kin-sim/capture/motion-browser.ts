export const motionBrowser = `(() => {
  const epoch = performance.timeOrigin;
  const observations = { inputs: [], shifts: [], longTasks: [] };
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
  for (const type of ["pointerdown", "input", "wheel"]) {
    addEventListener(
      type,
      (event) => {
        if (globalThis.kinSimMotion.step === undefined || !event.isTrusted) return;
        observations.inputs.push({
          index: globalThis.kinSimMotion.step.index,
          action: globalThis.kinSimMotion.step.action,
          at: epoch + event.timeStamp,
          ...(type === "pointerdown" ? { x: event.clientX, y: event.clientY } : {}),
        });
      },
      { capture: true, passive: true },
    );
  }
  globalThis.kinSimMotion = { observations };
})();
`;
